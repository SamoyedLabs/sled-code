// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Standalone operator CLI, before the app runtime exists.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import { createAccount, restoreBackup } from "./account.ts";

// Audited commit. Read the changes between the two before moving it.
const NODEWARDEN = {
  repository: "https://github.com/shuaiplus/nodewarden",
  commit: "b5931f9c61889127d3e0e24bcf9f1727500688db",
};
const WRANGLER = "wrangler@4.156.0";
const root = NodePath.resolve(import.meta.dirname, "..");

interface Deployment {
  account: string;
  setupKey: string;
  jwtSecret: string;
  /** Undefined until known: a workers.dev address comes from the first deploy. */
  url?: string;
  customDomain: boolean;
  databaseId?: string;
  filesBucket?: true;
  backupsBucket?: true;
  deployed?: true;
  folder?: string;
  registered?: true;
}

function run(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv } = {},
) {
  const child = NodeChildProcess.spawnSync(command, args, {
    ...options,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(" ")} failed.`);
  return child.stdout;
}

const terminal = NodeReadlinePromises.createInterface({
  input: process.stdin,
  output: process.stdout,
});
const ask = async (name: string, label: string) =>
  (process.env[name] ?? (await terminal.question(label))).trim();
const say = (text: string) => process.stdout.write(`${text}\n`);

const { values: options } = NodeUtil.parseArgs({ options: { restore: { type: "string" } } });
const checkout = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sled-vault-"));
try {
  const archive =
    options.restore === undefined
      ? undefined
      : new Uint8Array(NodeFS.readFileSync(options.restore));
  if (NodeChildProcess.spawnSync("bw", ["--version"]).status !== 0) {
    throw new Error("Install the Bitwarden CLI first: npm install -g @bitwarden/cli");
  }

  const name = process.env.SLED_VAULT_NAME ?? "agent-vault";
  if (!/^[a-z0-9][a-z0-9-]{1,40}[a-z0-9]$/u.test(name)) throw new Error("Check the vault name.");
  const statePath = NodePath.join(root, ".generated", `${name}.json`);
  NodeFS.mkdirSync(NodePath.dirname(statePath), { recursive: true, mode: 0o700 });
  let state: Deployment;
  if (NodeFS.existsSync(statePath)) {
    state = JSON.parse(NodeFS.readFileSync(statePath, "utf8")) as Deployment;
  } else {
    const account = await ask("CLOUDFLARE_ACCOUNT_ID", "Cloudflare account ID: ");
    const host = await ask(
      "SLED_VAULT_HOST",
      "Vault address on your domain, like vault.example.com (leave blank to use workers.dev): ",
    );
    if (!/^[a-f0-9]{32}$/u.test(account)) throw new Error("Check the Cloudflare account ID.");
    if (host !== "") {
      if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/u.test(host)) {
        throw new Error("Check the vault address: a hostname without https://.");
      }
      // Wrangler would take the address away from whatever uses it now.
      const used = await NodeDnsPromises.lookup(host).then(
        () => true,
        () => false,
      );
      if (used) throw new Error(`${host} is already in use. Pick an address nothing uses yet.`);
    }
    state = {
      account,
      setupKey: NodeCrypto.randomBytes(32).toString("hex"),
      jwtSecret: NodeCrypto.randomBytes(48).toString("hex"),
      customDomain: host !== "",
      ...(host === "" ? {} : { url: `https://${host}` }),
    };
  }
  // Saved after each step, so a rerun carries on instead of creating things twice.
  const save = (change: Partial<Deployment>) => {
    state = { ...state, ...change };
    NodeFS.writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
  };
  save({});
  if (archive !== undefined && state.registered) {
    throw new Error("Restore into a new vault: set SLED_VAULT_NAME to a name you have not used.");
  }

  // CI stops Wrangler asking questions.
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: state.account, CI: "1" };
  const wrangler = (...args: ReadonlyArray<string>) =>
    run("npx", ["--yes", WRANGLER, ...args], { cwd: checkout, env });

  say("Downloading and building NodeWarden…");
  run("git", ["init", "-q", checkout]);
  run("git", ["fetch", "-q", "--depth", "1", NODEWARDEN.repository, NODEWARDEN.commit], {
    cwd: checkout,
  });
  run("git", ["checkout", "-q", "FETCH_HEAD"], { cwd: checkout });
  run("npm", ["ci", "--silent", "--no-audit", "--no-fund"], { cwd: checkout });
  NodeFS.rmSync(NodePath.join(checkout, "wrangler.toml"));
  NodeFS.copyFileSync(
    NodePath.join(root, "worker/sled.js"),
    NodePath.join(checkout, "src/sled.js"),
  );

  // R2 first: it is the one that needs switching on for the account.
  if (!state.backupsBucket) {
    wrangler("r2", "bucket", "create", `${name}-backups`);
    save({ backupsBucket: true });
  }
  if (!state.filesBucket) {
    wrangler("r2", "bucket", "create", `${name}-files`);
    save({ filesBucket: true });
  }
  if (state.databaseId === undefined) {
    const created = wrangler("d1", "create", name);
    const databaseId = /"?database_id"?\s*[:=]\s*"([a-f0-9-]+)"/u.exec(created)?.[1];
    if (databaseId === undefined) throw new Error("Could not read the new D1 database ID.");
    save({ databaseId });
  }

  const configPath = NodePath.join(checkout, "wrangler.json");
  NodeFS.writeFileSync(
    configPath,
    JSON.stringify({
      name,
      main: "src/sled.js",
      compatibility_date: "2024-01-01",
      account_id: state.account,
      workers_dev: !state.customDomain,
      preview_urls: false,
      ...(state.customDomain && state.url !== undefined
        ? { routes: [{ pattern: new URL(state.url).hostname, custom_domain: true }] }
        : {}),
      build: { command: "npm run build" },
      assets: {
        binding: "ASSETS",
        directory: "./dist",
        html_handling: "none",
        not_found_handling: "single-page-application",
        run_worker_first: true,
      },
      triggers: { crons: ["*/5 * * * *"] },
      d1_databases: [{ binding: "DB", database_name: name, database_id: state.databaseId }],
      r2_buckets: [
        { binding: "ATTACHMENTS", bucket_name: `${name}-files` },
        { binding: "SLED_BACKUPS", bucket_name: `${name}-backups` },
      ],
      durable_objects: {
        bindings: [
          { name: "NOTIFICATIONS_HUB", class_name: "NotificationsHub" },
          { name: "BACKUP_TRANSFER_RUNNER", class_name: "BackupTransferRunner" },
        ],
      },
      migrations: [
        { tag: "v1-notifications-hub", new_sqlite_classes: ["NotificationsHub"] },
        { tag: "v2-backup-transfer-runner", new_sqlite_classes: ["BackupTransferRunner"] },
      ],
    }),
  );
  const secretsPath = NodePath.join(checkout, "secrets.json");
  NodeFS.writeFileSync(
    secretsPath,
    JSON.stringify({ JWT_SECRET: state.jwtSecret, SLED_SETUP_KEY: state.setupKey }),
    { mode: 0o600 },
  );
  say("Deploying to your Cloudflare account…");
  const deployed = wrangler("deploy", "--config", configPath, "--secrets-file", secretsPath);
  const url = state.url ?? /https:\/\/[a-z0-9.-]+\.workers\.dev/u.exec(deployed)?.[0];
  if (url === undefined) throw new Error("Could not read the vault's address from Wrangler.");
  save({ url, deployed: true });

  say(`Waiting for ${url}…`);
  for (let attempt = 0; ; attempt += 1) {
    const ready = await fetch(`${url}/api/config`, { signal: AbortSignal.timeout(10_000) }).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) break;
    if (attempt === 60) throw new Error(`${url} did not answer. Rerun setup in a few minutes.`);
    await NodeTimersPromises.setTimeout(5_000);
  }

  if (archive !== undefined) {
    const throwaway = {
      email: "restore@example.com",
      password: NodeCrypto.randomBytes(32).toString("hex"),
    };
    await createAccount({ url, setupKey: state.setupKey, ...throwaway });
    save({ registered: true });
    await restoreBackup({ url, ...throwaway, archive });
    say(`\nRestored into ${url}. Log in with the email and password the backup was made with.`);
  } else {
    const email = `agents@${new URL(url).hostname}`;
    const folder = state.folder ?? NodePath.join(NodeOS.homedir(), ".config", name);
    const passwordFile = NodePath.join(folder, "password");
    if (state.folder === undefined) {
      if (NodeFS.existsSync(folder)) {
        throw new Error(`${folder} already exists. Move it away, then rerun setup.`);
      }
      NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
      NodeFS.writeFileSync(passwordFile, NodeCrypto.randomBytes(24).toString("base64url"), {
        mode: 0o600,
        flag: "wx",
      });
      save({ folder });
    }
    if (!state.registered) {
      const password = NodeFS.readFileSync(passwordFile, "utf8").trim();
      await createAccount({ url, setupKey: state.setupKey, email, password });
      save({ registered: true });
    }
    const bwEnv = { ...process.env, BITWARDENCLI_APPDATA_DIR: folder, BW_NOINTERACTION: "true" };
    const status = JSON.parse(run("bw", ["status"], { env: bwEnv })) as { status?: string };
    if (status.status === "unauthenticated") {
      run("bw", ["config", "server", url], { env: bwEnv });
      run("bw", ["login", email, "--passwordfile", passwordFile, "--raw"], { env: bwEnv });
    }
    say(
      [
        "",
        `Your agents' vault is ready: ${url}`,
        `  Email:    ${email}`,
        `  Password: in ${passwordFile}`,
        "",
        "In Sled Code, open Settings → Secrets → Add provider, choose Bitwarden and enter:",
        `  ${folder}`,
      ].join("\n"),
    );
  }
} catch (error) {
  process.stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  terminal.close();
  NodeFS.rmSync(checkout, { recursive: true, force: true });
}
