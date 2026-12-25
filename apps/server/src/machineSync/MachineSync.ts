// oxlint-disable effecttsgo/node-builtin-import -- gzip has no Effect equivalent, and skill paths are native
// Keeps saved keys, MCP servers and personal skills the same on the machines the user picked,
// through their own Sled Connect relay. The relay's copy wins over a local edit made at the same
// time; whatever only one machine has is added to the rest.
import {
  canonicalizeJson,
  MachineSyncError,
  MachineSyncPullResponse,
  McpServerConfig,
  McpServerName,
  SavedKeyName,
  type McpServerTransport,
  type MachineSyncMemberRequest,
  type MachineSyncPullRequest,
  type MachineSyncPushRequest,
  type MachineSyncSetMachineInput,
  type MachineSyncStatus,
  type MachineSyncUnavailableReason,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isLoopbackHost } from "@t3tools/shared/preview";
import type * as Aead from "effect/crypto/Aead";
import * as Digest from "effect/crypto/Digest";
import type * as Kdf from "effect/crypto/Kdf";
import type * as KeyAgreement from "effect/crypto/KeyAgreement";
import type * as Mac from "effect/crypto/Mac";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { readRelayConnection } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SavedKeys from "./SavedKeys.ts";
import * as Sealing from "./sealing.ts";
import * as SkillFolders from "./skillFolders.ts";

const KEY_PAIR_STORE = "machine-sync-key-pair";
const STATE_STORE = "machine-sync-state";
/** Raise when a new kind of entry syncs, so items an older version skipped are read again. */
const STATE_VERSION = 1;
const SYNC_INTERVAL = "2 minutes";
/** Until linked, only stored files are read. Others cannot add this machine before its first sync. */
const UNLINKED_INTERVAL = "10 seconds";
/** Opening Settings syncs again unless it just did. */
const STATUS_MAX_AGE_MS = 5_000;
/** A slow sync carries on while Settings shows what is known so far. */
const STATUS_WAIT = "5 seconds";
const REQUEST_TIMEOUT = "60 seconds";
/** The relay takes 8 million characters of base64. */
const MAX_COMPRESSED_BYTES = 5_900_000;
/** A revision no relay reaches: lists the machines without downloading any item. */
const NOTHING_NEW = Number.MAX_SAFE_INTEGER;
/** Marks an item this machine could not apply, so its absence here is not taken for a deletion. */
const NOT_APPLIED = "not-applied";

const KeyPair = Schema.fromJsonString(
  Schema.Struct({ privateKey: Schema.String, publicKey: Schema.String }),
);
const State = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(STATE_VERSION),
    /** The key these ids belong to. */
    keyId: Schema.String,
    revision: Schema.Int,
    /** By item id: the entry, and the content last seen on both sides. */
    known: Schema.Record(Schema.String, Schema.Struct({ key: Schema.String, hash: Schema.String })),
  }),
);
type State = typeof State.Type;
const NO_STATE: State = { version: STATE_VERSION, keyId: "", revision: 0, known: {} };

const Entry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("key"), name: SavedKeyName, value: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("mcp"), name: McpServerName, value: McpServerConfig }),
  Schema.Struct({
    kind: Schema.Literal("skill"),
    name: Schema.String,
    value: SkillFolders.SkillPayload,
  }),
]);
type Entry = typeof Entry.Type;
const EntryJson = Schema.fromJsonString(Entry);
const encodeEntry = Schema.encodeEffect(EntryJson);
const decodeEntry = Schema.decodeUnknownOption(EntryJson);

interface LocalEntry {
  readonly hash: string;
  readonly load: Effect.Effect<Entry, SkillFolders.SkillFolderError>;
}

const entryKey = ({ kind, name }: { readonly kind: Entry["kind"]; readonly name: string }) =>
  `${kind}:${name}`;
const splitKey = (key: string) => {
  const colon = key.indexOf(":");
  return { kind: key.slice(0, colon), name: key.slice(colon + 1) };
};
const isMachineSyncError = Schema.is(MachineSyncError);
const gzip = NodeUtil.promisify(NodeZlib.gzip);
const gunzip = NodeUtil.promisify(NodeZlib.gunzip);

/** Without the marks saying where a value is stored here. Undefined when a stored value is gone. */
function withStoredValues(transport: McpServerTransport): McpServerTransport | undefined {
  let lost = false;
  const stored = <A extends { readonly value: string; readonly valueRedacted?: boolean }>({
    valueRedacted,
    ...rest
  }: A) => {
    if (valueRedacted === true && rest.value === "") lost = true;
    return rest;
  };
  const result: McpServerTransport =
    transport.type === "stdio"
      ? { ...transport, env: transport.env.map(stored) }
      : {
          ...transport,
          headers: transport.headers.map(stored),
          ...(transport.oauth?.clientSecret === undefined
            ? {}
            : {
                oauth: { ...transport.oauth, clientSecret: stored(transport.oauth.clientSecret) },
              }),
        };
  return lost ? undefined : result;
}

/** An address like `localhost` means another server, or none, on every other machine. */
const onlyWorksHere = (transport: McpServerTransport) =>
  transport.type === "http" &&
  URL.canParse(transport.url) &&
  isLoopbackHost(new URL(transport.url).hostname);

type CryptoServices =
  | Aead.Aead
  | Digest.Digest
  | Kdf.Kdf
  | KeyAgreement.KeyAgreement
  | Mac.Mac
  | SecureRandom.SecureRandom;

export class MachineSync extends Context.Service<
  MachineSync,
  {
    /** Names only. Syncs first when the last sync is not recent. */
    readonly status: Effect.Effect<MachineSyncStatus, MachineSyncError>;
    /** Lets a machine read everything shared, or stops it. What it already has stays there. */
    readonly setMachine: (
      input: MachineSyncSetMachineInput,
    ) => Effect.Effect<void, MachineSyncError>;
    readonly syncNow: Effect.Effect<void>;
  }
>()("t3/machineSync/MachineSync") {}

const make = Effect.gen(function* () {
  const context = yield* Effect.context<CryptoServices>();
  const scope = yield* Effect.scope;
  const httpClient = yield* HttpClient.HttpClient;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const savedKeys = yield* SavedKeys.SavedKeys;
  const digest = yield* Digest.Digest;
  const home = yield* HostProcess.HomeDirectory;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;
  const replacedSkills = NodePath.join(stateDir, "replaced-skills");
  const connection = readRelayConnection.pipe(
    Effect.provideService(ServerSecretStore.ServerSecretStore, store),
  );

  const readStored = <A>(name: string, schema: Schema.Codec<A, string>) =>
    store
      .get(name)
      .pipe(
        Effect.map((bytes) =>
          Option.flatMap(bytes, (value) =>
            Schema.decodeOption(schema)(new TextDecoder().decode(value)),
          ),
        ),
      );
  const writeStored = <A>(name: string, schema: Schema.Codec<A, string>, value: A) =>
    Schema.encodeEffect(schema)(value).pipe(
      Effect.orDie,
      Effect.flatMap((text) => store.set(name, new TextEncoder().encode(text))),
    );
  const keyPairLock = yield* Semaphore.make(1);
  const keyPair = Effect.gen(function* () {
    const stored = yield* readStored(KEY_PAIR_STORE, KeyPair);
    if (Option.isSome(stored)) return stored.value;
    const created = yield* Sealing.newMachineKeyPair;
    yield* writeStored(KEY_PAIR_STORE, KeyPair, created);
    return created;
  }).pipe(keyPairLock.withPermits(1));

  let last: {
    readonly at: number;
    readonly machines: MachineSyncPullResponse["machines"];
    readonly unavailable: MachineSyncUnavailableReason | null;
  } = { at: 0, machines: [], unavailable: null };

  const post = Effect.fn("MachineSync.post")(function* (
    action: "pull" | "push" | "member",
    body: MachineSyncPullRequest | MachineSyncPushRequest | MachineSyncMemberRequest,
  ) {
    const relay = yield* connection;
    if (relay === null) return yield* new MachineSyncError({ reason: "not_connected" });
    const response = yield* HttpClientRequest.post(
      `${relay.url}/v1/environments/${encodeURIComponent(environmentId)}/sync/${action}`,
    ).pipe(
      HttpClientRequest.bearerToken(relay.environmentCredential),
      HttpClientRequest.bodyJsonUnsafe(body),
      httpClient.execute,
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((cause) => new MachineSyncError({ reason: "relay_unreachable", cause })),
    );
    // Only a relay from before syncing has no such address.
    if (response.status === 404) return yield* new MachineSyncError({ reason: "relay_outdated" });
    if (response.status === 409) {
      return yield* new MachineSyncError({ reason: "ask_a_synced_machine" });
    }
    if (response.status !== 200) {
      return yield* new MachineSyncError({
        reason: "relay_unreachable",
        cause: `HTTP ${response.status}`,
      });
    }
    return response;
  });
  const pull = Effect.fn("MachineSync.pull")(function* (publicKey: string, since: number) {
    const response = yield* post("pull", { publicKey, since });
    const page = yield* HttpClientResponse.schemaBodyJson(MachineSyncPullResponse)(response).pipe(
      Effect.mapError((cause) => new MachineSyncError({ reason: "relay_unreachable", cause })),
    );
    last = { ...last, machines: page.machines, unavailable: null };
    return page;
  });

  const hashOf = (value: unknown) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(canonicalizeJson(value)));
  // Switching an MCP server on or off is each machine's own choice.
  const contentHash = (entry: Entry) =>
    hashOf(entry.kind === "mcp" ? entry.value.transport : entry.value);

  // Hashing a skill reads all of it, so it is hashed again only once its stamp changes.
  const skillHashes = new Map<string, { readonly stamp: string; readonly hash: string }>();
  let skillNames: ReadonlyArray<string> = [];
  let skippedSkills: ReadonlyArray<string> = [];
  const tooLarge = new Map<string, string>();

  /** What this machine has now, and which entries a missing one may be reported deleted for. */
  const readLocal = Effect.fn("MachineSync.readLocal")(function* () {
    const entries = new Map<string, LocalEntry>();
    for (const [name, value] of Object.entries(yield* savedKeys.all)) {
      const entry: Entry = { kind: "key", name: name as SavedKeyName, value };
      entries.set(entryKey(entry), {
        hash: yield* contentHash(entry),
        load: Effect.succeed(entry),
      });
    }
    const { mcpServers } = yield* settings.getSettings;
    for (const [name, value] of Object.entries(mcpServers)) {
      const transport = withStoredValues(value.transport);
      const entry: Entry = {
        kind: "mcp",
        name: name as McpServerName,
        value: { enabled: value.enabled, transport: transport ?? value.transport },
      };
      entries.set(entryKey(entry), {
        hash:
          transport === undefined || onlyWorksHere(transport)
            ? NOT_APPLIED
            : yield* contentHash(entry),
        load: Effect.succeed(entry),
      });
    }
    const { roots, skills } = yield* SkillFolders.findSkills(home);
    const found: Array<string> = [];
    const skipped: Array<string> = [];
    for (const skill of skills) {
      const key = entryKey({ kind: "skill", name: `${skill.root}/${skill.name}` });
      const stamp = SkillFolders.skillStamp(skill);
      const load = SkillFolders.readSkill(skill).pipe(
        Effect.map((value): Entry => ({
          kind: "skill",
          name: `${skill.root}/${skill.name}`,
          value,
        })),
      );
      const cached = skillHashes.get(key);
      const hash =
        skill.files === undefined || tooLarge.get(key) === stamp
          ? NOT_APPLIED
          : cached?.stamp === stamp
            ? cached.hash
            : yield* load.pipe(
                Effect.flatMap(contentHash),
                // One unreadable file must not stop everything else syncing.
                Effect.orElseSucceed(() => NOT_APPLIED),
              );
      if (hash !== NOT_APPLIED) skillHashes.set(key, { stamp, hash });
      (hash === NOT_APPLIED ? skipped : found).push(skill.name);
      // Skipped ones are listed too, so they do not look deleted.
      entries.set(key, { hash, load });
    }
    skillNames = found;
    skippedSkills = skipped;
    const canBeDeleted = (key: string) => {
      const { kind, name } = splitKey(key);
      // A skill folder that is gone altogether, say on an unmounted disk, deletes nothing.
      return kind === "skill" ? roots.some((root) => name.startsWith(`${root}/`)) : true;
    };
    return { entries, canBeDeleted };
  });

  const applyEntry = Effect.fn("MachineSync.applyEntry")(function* (entry: Entry) {
    if (entry.kind === "skill") {
      return yield* SkillFolders.writeSkill(home, entry.value, replacedSkills);
    }
    if (entry.kind === "key") {
      yield* savedKeys.set(entry);
      return true;
    }
    const current = (yield* settings.getSettings).mcpServers[entry.name];
    yield* settings.updateSettings({
      mcpServers: {
        [entry.name]: {
          enabled: current?.enabled ?? entry.value.enabled,
          transport: entry.value.transport,
        },
      },
    });
    return true;
  });
  const removeEntry = Effect.fn("MachineSync.removeEntry")(function* (key: string) {
    const { kind, name } = splitKey(key);
    if (kind === "key") yield* savedKeys.remove(name as SavedKeyName);
    if (kind === "mcp") {
      yield* settings.updateSettings({ mcpServers: { [name as McpServerName]: null } });
    }
    const root = SkillFolders.SKILL_ROOTS.find((candidate) => name.startsWith(`${candidate}/`));
    if (kind === "skill" && root !== undefined) {
      const skill = { root, name: name.slice(root.length + 1) };
      yield* SkillFolders.removeSkill(home, skill, replacedSkills);
    }
  });

  const sync = Effect.fn("MachineSync.sync")(function* () {
    const pair = yield* keyPair;
    let state = Option.getOrElse(yield* readStored(STATE_STORE, State), () => NO_STATE);
    const save = (next: State) =>
      writeStored(STATE_STORE, State, next).pipe(
        Effect.andThen(
          Effect.sync(() => {
            state = next;
          }),
        ),
      );

    let page = yield* pull(pair.publicKey, state.revision);
    if (page.sealedKey === null) {
      if (state.keyId !== "") yield* save(NO_STATE);
      return;
    }
    const syncKey = yield* Sealing.openSyncKey(page.sealedKey, pair);
    const keyId = yield* Sealing.itemId(syncKey, "key id");
    if (state.keyId !== keyId) {
      yield* save({ ...NO_STATE, keyId });
      page = yield* pull(pair.publicKey, 0);
    }

    for (;;) {
      const known: Record<string, State["known"][string]> = { ...state.known };
      const applied = new Map<string, string>();
      const before = (yield* readLocal()).entries;
      for (const { id, data } of page.items) {
        if (data === null) {
          const removed = known[id];
          delete known[id];
          // An edit made here since outlives the deletion and is shared again.
          if (removed !== undefined && before.get(removed.key)?.hash === removed.hash) {
            yield* removeEntry(removed.key);
          }
          continue;
        }
        const entry = yield* Sealing.decryptItem(syncKey, id, data).pipe(
          Effect.flatMap((bytes) =>
            Effect.tryPromise({
              try: () => gunzip(bytes),
              catch: (cause) => new MachineSyncError({ reason: "store_failed", cause }),
            }),
          ),
          Effect.map((plaintext) => Option.getOrUndefined(decodeEntry(plaintext.toString("utf8")))),
          Effect.orElseSucceed(() => undefined),
        );
        // Damaged, or a kind only newer versions know.
        if (entry === undefined) continue;
        const key = entryKey(entry);
        const hash = yield* contentHash(entry);
        // What this machine pushed itself, or already has.
        if (known[id]?.hash === hash) continue;
        if (before.get(key)?.hash === hash) {
          known[id] = { key, hash };
          continue;
        }
        const written = yield* applyEntry(entry).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not apply a synced entry", {
              kind: entry.kind,
              error: error._tag,
            }).pipe(Effect.as(false)),
          ),
        );
        // What stays here instead must not be sent back over the newer copy.
        known[id] = { key, hash: before.get(key)?.hash ?? NOT_APPLIED };
        if (written) applied.set(id, key);
      }
      if (applied.size > 0) {
        const { entries } = yield* readLocal();
        for (const [id, key] of applied) {
          known[id] = { key, hash: entries.get(key)?.hash ?? NOT_APPLIED };
        }
      }
      yield* save({ ...state, revision: page.revision, known });
      if (!page.more) break;
      page = yield* pull(pair.publicKey, state.revision);
    }

    const { entries, canBeDeleted } = yield* readLocal();
    for (const [key, local] of entries) {
      const id = yield* Sealing.itemId(syncKey, key);
      if (local.hash === NOT_APPLIED || state.known[id]?.hash === local.hash) continue;
      const plaintext = yield* encodeEntry(yield* local.load).pipe(Effect.orDie);
      const compressed = yield* Effect.promise(() => gzip(plaintext));
      if (compressed.length > MAX_COMPRESSED_BYTES) {
        tooLarge.set(key, skillHashes.get(key)?.stamp ?? "");
        const name = key.slice(key.lastIndexOf("/") + 1);
        skippedSkills = [...skippedSkills, name];
        skillNames = skillNames.filter((skill) => skill !== name);
        continue;
      }
      yield* post("push", {
        item: { id, data: yield* Sealing.encryptItem(syncKey, id, compressed) },
      });
      yield* save({ ...state, known: { ...state.known, [id]: { key, hash: local.hash } } });
    }
    for (const [id, { key, hash }] of Object.entries(state.known)) {
      if (hash === NOT_APPLIED || entries.has(key) || !canBeDeleted(key)) continue;
      yield* post("push", { item: { id, data: null } });
      const { [id]: _removed, ...known } = state.known;
      yield* save({ ...state, known });
    }
  }, Effect.provideContext(context));

  const lock = yield* Semaphore.make(1);
  const syncLocked = sync().pipe(
    Effect.catch((error) => {
      const unavailable =
        error._tag !== "MachineSyncError"
          ? null
          : error.reason === "not_connected" || error.reason === "relay_outdated"
            ? error.reason
            : ("relay_unreachable" as const);
      last = {
        ...last,
        unavailable,
        machines: unavailable === "not_connected" ? [] : last.machines,
      };
      return unavailable === "not_connected" || unavailable === "relay_outdated"
        ? Effect.void
        : Effect.logWarning("Could not sync with the user's other machines", {
            error: error._tag,
            message: error.message,
          });
    }),
    Effect.ensuring(
      Effect.map(Clock.currentTimeMillis, (at) => {
        last = { ...last, at };
      }),
    ),
  );
  const syncNow = syncLocked.pipe(lock.withPermits(1));

  const status = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now - last.at > STATUS_MAX_AGE_MS) {
      const syncing = yield* Effect.forkIn(syncNow, scope);
      yield* Fiber.await(syncing).pipe(Effect.timeoutOption(STATUS_WAIT));
    }
    const names = Object.keys(yield* savedKeys.all) as Array<SavedKeyName>;
    const { mcpServers } = yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new MachineSyncError({ reason: "store_failed", cause })),
    );
    return {
      savedKeys: names.toSorted(),
      unavailable: last.unavailable,
      machines: last.machines.map((machine) => ({
        environmentId: machine.environmentId,
        label: machine.label,
        thisMachine: machine.environmentId === environmentId,
        synced: machine.synced,
        ready: machine.publicKey !== null,
      })),
      mcpServers: Object.entries(mcpServers)
        .flatMap(([name, { transport }]) => (onlyWorksHere(transport) ? [] : [name]))
        .toSorted(),
      skills: [...new Set(skillNames)].toSorted(),
      skippedSkills: [...new Set(skippedSkills)].toSorted(),
    };
  }).pipe(Effect.withSpan("MachineSync.status"));

  const setMachine = Effect.fn("MachineSync.setMachine")(
    function* ({ environmentId: target, synced }: MachineSyncSetMachineInput) {
      const pair = yield* keyPair;
      const { machines, sealedKey } = yield* pull(pair.publicKey, NOTHING_NEW);
      const machine = machines.find((entry) => entry.environmentId === target);
      if (machine === undefined)
        return yield* new MachineSyncError({ reason: "machine_not_ready" });
      if (machine.synced === synced) return;
      if (synced) {
        if (machine.publicKey === null) {
          return yield* new MachineSyncError({ reason: "machine_not_ready" });
        }
        const first = target === environmentId && !machines.some((entry) => entry.synced);
        if (sealedKey === null && !first) {
          return yield* new MachineSyncError({ reason: "ask_a_synced_machine" });
        }
        const syncKey =
          sealedKey === null
            ? yield* Sealing.newSyncKey
            : yield* Sealing.openSyncKey(sealedKey, pair);
        yield* post("member", {
          environmentId: target,
          sealedKey: yield* Sealing.sealSyncKey(syncKey, machine.publicKey),
          publicKey: machine.publicKey,
        });
      } else {
        yield* post("member", { environmentId: target, sealedKey: null, publicKey: null });
      }
      yield* pull(pair.publicKey, NOTHING_NEW);
      // The next status waits for what this change brings.
      last = { ...last, at: 0 };
      yield* Effect.forkIn(syncNow, scope);
    },
    Effect.mapError((cause) =>
      isMachineSyncError(cause) ? cause : new MachineSyncError({ reason: "store_failed", cause }),
    ),
    Effect.provideContext(context),
  );

  yield* syncNow.pipe(
    Effect.andThen(
      Effect.suspend(() =>
        Effect.sleep(last.unavailable === "not_connected" ? UNLINKED_INTERVAL : SYNC_INTERVAL),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );
  const mcpServerChanges = settings.streamChanges.pipe(
    Stream.map(({ mcpServers }) => canonicalizeJson(mcpServers)),
    Stream.changes,
  );
  yield* Stream.merge(savedKeys.changes, mcpServerChanges).pipe(
    Stream.debounce("1 second"),
    Stream.runForEach(() => syncNow),
    Effect.forkScoped,
  );

  return MachineSync.of({ status, setMachine, syncNow });
});

export const layer = Layer.effect(MachineSync, make);
