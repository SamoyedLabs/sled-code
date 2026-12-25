import * as Schema from "effect/Schema";
import {
  MachineSyncMemberRequest,
  MachineSyncPullRequest,
  MachineSyncPushRequest,
  type MachineSyncPullResponse,
} from "@t3tools/contracts/machineSync";
import { RelayError } from "./config.ts";
import type { PersonalRelay } from "./relay.ts";

const decodePull = Schema.decodeUnknownSync(MachineSyncPullRequest);
const decodePush = Schema.decodeUnknownSync(MachineSyncPushRequest);
const decodeMember = Schema.decodeUnknownSync(MachineSyncMemberRequest);

/** D1 rows hold 2 MB, so an item is stored in parts. */
const PART_CHARS = 1_500_000;
const MAX_ITEM_CHARS = 8_000_000;
const MAX_PULL_CHARS = 8_000_000;
const MAX_PULL_ITEMS = 100;

interface MachineRow {
  id: string;
  label: string;
  public_key: string | null;
  sealed_key: string | null;
}

/**
 * Keeps what the owner's machines share, and which of them may read it. Everything is encrypted
 * before it gets here; the key is only ever stored sealed to one machine.
 */
export class RelaySync {
  readonly relay: PersonalRelay;
  readonly db: D1Database;
  constructor(relay: PersonalRelay) {
    this.relay = relay;
    this.db = relay.store.db;
  }

  async handle(request: Request, id: string, action: string): Promise<unknown> {
    await this.relay.environmentAuthorization(request, id);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_ITEM_CHARS + 10_000)
      throw new RelayError(413, "sync_item_too_large");
    const body: unknown = await request.json();
    if (action === "pull") return this.pull(id, decodePull(body));
    if (action === "push") return this.push(id, decodePush(body).item);
    return this.setMember(id, decodeMember(body));
  }

  private async pull(
    id: string,
    { publicKey, since }: MachineSyncPullRequest,
  ): Promise<typeof MachineSyncPullResponse.Encoded> {
    // A machine that lost its private key cannot open what was sealed to the old one.
    await this.db
      .prepare(
        "INSERT INTO sync_machines(environment_id,public_key) VALUES (?,?) ON CONFLICT(environment_id) DO UPDATE SET public_key=excluded.public_key,sealed_key=NULL WHERE public_key<>excluded.public_key",
      )
      .bind(id, publicKey)
      .run();
    const { results: rows } = await this.db
      .prepare(
        "SELECT environments.id,label,sync_machines.public_key,sealed_key FROM environments LEFT JOIN sync_machines ON environment_id=environments.id WHERE user_id=? AND revoked=0 ORDER BY linked_at",
      )
      .bind(this.relay.env.OWNER_USER_ID)
      .all<MachineRow>();
    const machines = rows.map((row) => ({
      environmentId: row.id,
      label: row.label,
      publicKey: row.public_key,
      synced: row.sealed_key !== null,
    }));
    const sealedKey = rows.find((row) => row.id === id)?.sealed_key ?? null;
    if (sealedKey === null) return { machines, sealedKey, items: [], revision: since, more: false };
    const { results: found } = await this.db
      .prepare("SELECT id,revision,size FROM sync_items WHERE revision>? ORDER BY revision LIMIT ?")
      .bind(since, MAX_PULL_ITEMS + 1)
      .all<{ id: string; revision: number; size: number }>();
    const items: Array<{ id: string; data: string | null }> = [];
    let revision = since;
    let total = 0;
    for (const item of found.slice(0, MAX_PULL_ITEMS)) {
      total += item.size;
      if (items.length > 0 && total > MAX_PULL_CHARS) break;
      const { results: parts } = await this.db
        .prepare("SELECT data FROM sync_parts WHERE item_id=? ORDER BY part")
        .bind(item.id)
        .all<{ data: string }>();
      items.push({
        id: item.id,
        data: parts.length === 0 ? null : parts.map((part) => part.data).join(""),
      });
      revision = item.revision;
    }
    return { machines, sealedKey, items, revision, more: items.length < found.length };
  }

  private async requireMember(id: string) {
    const row = await this.db
      .prepare("SELECT sealed_key FROM sync_machines WHERE environment_id=?")
      .bind(id)
      .first<{ sealed_key: string | null }>();
    if (row?.sealed_key == null) throw new RelayError(403, "machine_not_synced");
  }

  private async push(id: string, item: MachineSyncPushRequest["item"]) {
    await this.requireMember(id);
    const data = item.data ?? "";
    if (data.length > MAX_ITEM_CHARS) throw new RelayError(413, "sync_item_too_large");
    const parts: Array<string> = [];
    for (let start = 0; start < data.length; start += PART_CHARS)
      parts.push(data.slice(start, start + PART_CHARS));
    await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO sync_items(id,revision,size) VALUES (?,(SELECT COALESCE(MAX(revision),0)+1 FROM sync_items),?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,size=excluded.size",
        )
        .bind(item.id, data.length),
      this.db.prepare("DELETE FROM sync_parts WHERE item_id=?").bind(item.id),
      ...parts.map((part, index) =>
        this.db
          .prepare("INSERT INTO sync_parts(item_id,part,data) VALUES (?,?,?)")
          .bind(item.id, index, part),
      ),
    ]);
    return { ok: true };
  }

  private async setMember(
    id: string,
    { environmentId, sealedKey, publicKey }: MachineSyncMemberRequest,
  ) {
    if (sealedKey === null) {
      if (environmentId !== id) await this.requireMember(id);
      await this.db
        .prepare("UPDATE sync_machines SET sealed_key=NULL WHERE environment_id=?")
        .bind(environmentId)
        .run();
      return { ok: true };
    }
    await this.relay.store.environment(environmentId, this.relay.env.OWNER_USER_ID);
    // The first machine makes the key. Whatever an earlier key encrypted is unreadable to it.
    const unused =
      "NOT EXISTS (SELECT 1 FROM sync_machines JOIN environments ON id=environment_id WHERE sealed_key IS NOT NULL AND revoked=0)";
    const [, , added] = await this.db.batch([
      this.db.prepare(`DELETE FROM sync_parts WHERE ${unused}`),
      this.db.prepare(`DELETE FROM sync_items WHERE ${unused}`),
      this.db
        .prepare(
          `UPDATE sync_machines SET sealed_key=? WHERE environment_id=? AND public_key=? AND ((environment_id=? AND ${unused}) OR EXISTS (SELECT 1 FROM sync_machines WHERE environment_id=? AND sealed_key IS NOT NULL))`,
        )
        .bind(sealedKey, environmentId, publicKey, id, id),
    ]);
    if (added?.meta.changes !== 1) throw new RelayError(409, "sync_membership_changed");
    return { ok: true };
  }
}
