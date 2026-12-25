// Wraps NodeWarden: HTTPS only, one account that only setup can create, and a daily backup that
// survives a lost database. Setup copies this into NodeWarden's `src`, where the imports resolve.
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import nodewarden, { BackupTransferRunner, NotificationsHub } from "./index";
import { buildBackupArchive } from "./services/backup-archive";
import { getBlobObject } from "./services/blob-store";

const PREFIX = "daily/";
const KEEP_DAYS = 30;
// Above this the archive would not fit NodeWarden's restore limit or Worker memory.
const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;

async function backUpOncePerDay(env, now) {
  const key = `${PREFIX}${now.toISOString().slice(0, 10)}.zip`;
  if (await env.SLED_BACKUPS.head(key)) return;

  const archive = await buildBackupArchive(env, now, { includeAttachments: true });
  if (archive.manifest.blobSummary.totalBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error("Vault files are too large for the daily backup");
  }
  const files = unzipSync(archive.bytes);
  const { manifest } = archive;
  const lost = new Set();
  for (const blob of manifest.attachmentBlobs ?? []) {
    const stored = await getBlobObject(env, blob.blobName);
    if (stored) {
      files[`attachments/${blob.cipherId}/${blob.attachmentId}.bin`] = new Uint8Array(
        await new Response(stored.body).arrayBuffer(),
      );
    } else {
      lost.add(blob.attachmentId);
    }
  }
  if (lost.size > 0) {
    // An interrupted upload leaves a row with no file, and restore rejects an archive that has one.
    console.error(`Vault backup skipped ${lost.size} file(s) that never finished uploading`);
    const db = JSON.parse(strFromU8(files["db.json"]));
    db.attachments = db.attachments.filter((row) => !lost.has(row.id));
    manifest.attachmentBlobs = manifest.attachmentBlobs?.filter(
      (blob) => !lost.has(blob.attachmentId),
    );
    manifest.tableCounts.attachments = db.attachments.length;
    manifest.blobSummary.attachmentFiles = db.attachments.length;
    files["db.json"] = strToU8(JSON.stringify(db));
    files["manifest.json"] = strToU8(JSON.stringify(manifest));
  }
  await env.SLED_BACKUPS.put(key, zipSync(files), {
    httpMetadata: { contentType: "application/zip" },
  });

  const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { objects } = await env.SLED_BACKUPS.list({ prefix: PREFIX });
  const expired = objects.map((object) => object.key).filter((k) => k < `${PREFIX}${oldest}`);
  if (expired.length > 0) await env.SLED_BACKUPS.delete(expired);
  console.log(`Vault backup saved: ${key}`);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.protocol === "http:") return new Response("HTTPS required", { status: 403 });
    // NodeWarden makes the first account to register its admin, so a stranger could get there first.
    if (
      /\/accounts\/register/iu.test(decodeURIComponent(url.pathname)) &&
      request.headers.get("x-sled-setup-key") !== env.SLED_SETUP_KEY
    ) {
      return Response.json({ message: "This vault takes no new accounts." }, { status: 403 });
    }
    const response = await nodewarden.fetch(request, env, ctx);
    if (response.status === 101) return response;
    const secured = new Response(response.body, response);
    secured.headers.set("Strict-Transport-Security", "max-age=31536000");
    return secured;
  },

  async scheduled(controller, env, ctx) {
    await nodewarden.scheduled(controller, env, ctx);
    await backUpOncePerDay(env, new Date(controller.scheduledTime));
  },
};

export { BackupTransferRunner, NotificationsHub };
