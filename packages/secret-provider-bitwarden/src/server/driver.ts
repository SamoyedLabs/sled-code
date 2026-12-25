import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import {
  defineSecretProviderDriver,
  type StoredLogin,
  type StoredPasskey,
} from "@t3tools/secret-provider-core/server/driver";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ChildProcess } from "effect/process";
import * as NodeOS from "node:os";

import { definition, parseBitwardenReference, type BitwardenFolder } from "../shared/definition.ts";

const BITWARDEN_BINARY = "bw";
const READ_TIMEOUT = Duration.seconds(45);
const MAX_VAULT_BYTES = 32 * 1024 * 1024;

const Passkey = Schema.Struct({
  credentialId: Schema.String,
  keyAlgorithm: Schema.String,
  keyCurve: Schema.String,
  keyValue: Schema.String,
  rpId: Schema.String,
  userHandle: Schema.NullOr(Schema.String),
  userName: Schema.NullOr(Schema.String),
  counter: Schema.String,
  discoverable: Schema.String,
});
const Item = Schema.Struct({
  login: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        username: Schema.optional(Schema.NullOr(Schema.String)),
        password: Schema.optional(Schema.NullOr(Schema.String)),
        totp: Schema.optional(Schema.NullOr(Schema.String)),
        uris: Schema.optional(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                match: Schema.optional(Schema.NullOr(Schema.Number)),
                uri: Schema.NullOr(Schema.String),
              }),
            ),
          ),
        ),
        fido2Credentials: Schema.optional(Schema.NullOr(Schema.Array(Passkey))),
      }),
    ),
  ),
  fields: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          name: Schema.NullOr(Schema.String),
          value: Schema.NullOr(Schema.String),
        }),
      ),
    ),
  ),
  sshKey: Schema.optional(Schema.NullOr(Schema.Struct({ privateKey: Schema.String }))),
});
const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(Item));
const decodeItems = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Item)));

/** Undefined when `bw` refused; its own message can quote what was asked, so only the code is logged. */
const runBitwarden = Effect.fn("BitwardenDriver.runBitwarden")(function* (
  folder: BitwardenFolder,
  args: ReadonlyArray<string>,
  session?: string,
) {
  const spawnCommand = yield* resolveSpawnCommand(BITWARDEN_BINARY, args);
  const result = yield* spawnAndCollect(
    BITWARDEN_BINARY,
    ChildProcess.make(spawnCommand.command, spawnCommand.args, {
      shell: spawnCommand.shell,
      extendEnv: true,
      env: {
        BITWARDENCLI_APPDATA_DIR: folder,
        BW_NOINTERACTION: "true",
        // The environment, unlike an argument, is not visible to other users.
        ...(session === undefined ? {} : { BW_SESSION: session }),
      },
    }),
    { maxStdoutBytes: MAX_VAULT_BYTES },
  );
  if (result.code === 0) return result.stdout;
  yield* Effect.logWarning("Could not read from Bitwarden", {
    stage: args[0],
    exitCode: result.code,
  });
  return undefined;
});

// Every `bw unlock` ends the session before it, so two reads at once would lock each other out.
const vaultLock = Semaphore.makeUnsafe(1);

const withVault = Effect.fn("BitwardenDriver.withVault")(
  function* <A, E, R>(
    configured: BitwardenFolder,
    use: (folder: BitwardenFolder, session: string) => Effect.Effect<A, E, R>,
  ) {
    const path = yield* Path.Path;
    const folder = (
      configured.startsWith("~/") ? path.join(NodeOS.homedir(), configured.slice(2)) : configured
    ) as BitwardenFolder;
    const session = yield* runBitwarden(folder, [
      "unlock",
      "--raw",
      "--passwordfile",
      path.join(folder, "password"),
    ]);
    if (session === undefined || session.trim() === "") return undefined;
    // A failed sync still leaves the last synced copy readable.
    yield* runBitwarden(folder, ["sync"], session.trim());
    return yield* use(folder, session.trim());
  },
  Effect.provide(Path.layer),
  vaultLock.withPermits(1),
);

const recover = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A | undefined, E, R>,
) =>
  effect.pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not run Bitwarden", { error: error._tag }).pipe(
        Effect.as(undefined),
      ),
    ),
    Effect.timeoutOption(READ_TIMEOUT),
    Effect.map(Option.getOrUndefined),
  );

function fieldValue(item: typeof Item.Type, field: string) {
  const value =
    field === "password"
      ? item.login?.password
      : field === "username"
        ? item.login?.username
        : field === "private key"
          ? item.sshKey?.privateKey
          : undefined;
  return value ?? item.fields?.find((candidate) => candidate.name === field)?.value ?? undefined;
}

const fromBase64Url = (value: string) => Buffer.from(value, "base64url").toString("base64");
const fromCredentialId = (value: string) =>
  value.startsWith("b64.")
    ? fromBase64Url(value.slice(4))
    : Buffer.from(value.replaceAll("-", ""), "hex").toString("base64");

function storedPasskeys(items: ReadonlyArray<typeof Item.Type>): ReadonlyArray<StoredPasskey> {
  return items.flatMap((item) =>
    (item.login?.fido2Credentials ?? [])
      .filter((key) => key.keyAlgorithm === "ECDSA" && key.keyCurve === "P-256")
      .map((key) => ({
        rpId: key.rpId,
        account: key.userName || item.login?.username || key.rpId,
        credentialId: fromCredentialId(key.credentialId),
        privateKey: fromBase64Url(key.keyValue),
        userHandle: key.userHandle === null ? undefined : fromBase64Url(key.userHandle),
        discoverable: key.discoverable === "true",
        counter: Number(key.counter) || 0,
      })),
  );
}

/** Bitwarden's `match` values: the default and "base domain" cover subdomains. */
const MATCH_BASE_DOMAIN = 0;
const MATCH_REGULAR_EXPRESSION = 4;
const MATCH_NEVER = 5;

function savedSite(uri: string, match: number | null | undefined) {
  if (match === MATCH_REGULAR_EXPRESSION || match === MATCH_NEVER) return undefined;
  const address = uri.includes("://") ? uri : `https://${uri}`;
  if (!/^https?:/i.test(address) || !URL.canParse(address)) return undefined;
  const exact = (match ?? MATCH_BASE_DOMAIN) !== MATCH_BASE_DOMAIN;
  const { hostname } = new URL(address);
  return { host: exact ? hostname : hostname.replace(/^www\./, ""), exact };
}

function storedLogins(items: ReadonlyArray<typeof Item.Type>): ReadonlyArray<StoredLogin> {
  return items.flatMap(({ login }) => {
    if (login === null || login === undefined) return [];
    const sites = (login.uris ?? []).flatMap(({ uri, match }) => {
      const site = uri === null ? undefined : savedSite(uri, match);
      return site === undefined ? [] : [site];
    });
    const username = login.username || undefined;
    const password = login.password || undefined;
    const totp = login.totp || undefined;
    if (sites.length === 0 || (password === undefined && totp === undefined)) return [];
    return [{ sites, account: username ?? sites[0]!.host, username, password, totp }];
  });
}

/** Every item in the vault, through `select`. */
const listVault = Effect.fn("BitwardenDriver.listVault")(function* <A>(
  folder: BitwardenFolder,
  select: (items: ReadonlyArray<typeof Item.Type>) => A,
) {
  return yield* recover(
    withVault(folder, (dataFolder, session) =>
      runBitwarden(dataFolder, ["list", "items"], session).pipe(
        Effect.map((stdout) => Option.getOrUndefined(Option.map(decodeItems(stdout), select))),
      ),
    ),
  );
});

export const driver = defineSecretProviderDriver({
  kind: definition.kind,
  definition,
  read: Effect.fn("BitwardenDriver.read")(function* ({ folder }, references) {
    const values = yield* recover(
      withVault(folder, (dataFolder, session) =>
        Effect.forEach(references, (reference) => {
          const parsed = parseBitwardenReference(reference);
          if (parsed === undefined) return Effect.undefined;
          return runBitwarden(dataFolder, ["get", "item", parsed.item], session).pipe(
            Effect.map((stdout) =>
              Option.getOrUndefined(
                Option.map(decodeItem(stdout), (item) => fieldValue(item, parsed.field)),
              ),
            ),
          );
        }),
      ),
    );
    return values ?? references.map(() => undefined);
  }),
  passkeys: ({ folder }) => listVault(folder, storedPasskeys),
  logins: ({ folder }) => listVault(folder, storedLogins),
});
