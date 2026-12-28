// Runs Executor, where the user signs in to Gmail, Linear and other accounts once, and adds it to
// every agent as an MCP server. One machine runs it. On Sled Connect it gets an address of its own,
// and the MCP server reaches the user's other machines through MachineSync.
import {
  ConnectedAppsError,
  McpServerName,
  RelayConnectedAppsResponse,
  type ConnectedAppsOpenResult,
  type ConnectedAppsState,
  type ConnectedAppsStatus,
  type McpServerTransport,
  type RelayConnectedAppsRequest,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isWildcardHost } from "@t3tools/shared/hostClassification";
import * as NetService from "@t3tools/shared/Net";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FiberHandle from "effect/FiberHandle";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { readRelayConnection } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isLoopbackHost } from "../startupAccess.ts";
import { EXECUTOR_ARCHIVES, EXECUTOR_VERSION, type ExecutorArchive } from "./executorRelease.ts";

export const CONNECTED_APPS_OPEN_PATH = "/api/connected-apps/open";
export const CONNECTED_APPS_MCP_SERVER = McpServerName.make("connected-apps");

const STORE_NAME = "connected-apps";
const PREFERRED_PORT = 47_880;
const DOWNLOAD_TIMEOUT = "30 minutes";
const RELAY_TIMEOUT = "60 seconds";
const COMMAND_TIMEOUT = "60 seconds";
/** The first start on a machine unpacks its runtime. */
const START_TIMEOUT = "3 minutes";
const ADDRESS_CHECK_INTERVAL = "30 seconds";
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 300_000];
/** Running this long means an earlier crash is over. */
const STEADY_AFTER_MS = 300_000;
/** What Executor needs of this server's environment, which can also hold provider keys. */
const PASSED_VARIABLES = new Set([
  "APPDATA",
  "COMSPEC",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "LANG",
  "LOCALAPPDATA",
  "NODE_EXTRA_CA_CERTS",
  "NO_PROXY",
  "PATH",
  "PATHEXT",
  "SSL_CERT_FILE",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USERPROFILE",
  "WINDIR",
]);

const Saved = Schema.fromJsonString(
  Schema.Struct({
    enabled: Schema.Boolean,
    apiKey: Schema.String,
    encryptionKey: Schema.String,
    port: Schema.Int,
    /** The relay publishes the port at this address until told otherwise. */
    url: Schema.NullOr(Schema.String),
  }),
);
type Saved = typeof Saved.Type;
const decodeSaved = Schema.decodeOption(Saved);
const encodeSaved = Schema.encodeEffect(Saved);

interface Address {
  readonly url: string | null;
  readonly localOnly: ConnectedAppsStatus["localOnly"];
  readonly credential: string | null;
  /** False while the relay has not answered, so it is asked again. */
  readonly settled: boolean;
}

/** Internal: any step of installing or running that failed. */
class ConnectedAppsRunError extends Schema.TaggedError<ConnectedAppsRunError>()(
  "ConnectedAppsRunError",
  { step: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message() {
    return `Connected apps: ${this.step} failed.`;
  }
}
const isRunError = Schema.is(ConnectedAppsRunError);
const failedAt = (step: string) =>
  Effect.mapError((cause: unknown) =>
    isRunError(cause) ? cause : new ConnectedAppsRunError({ step, cause }),
  );

export interface ExecutorConnection {
  readonly url: string;
  /** Allows everything on it. It stays on the server. */
  readonly apiKey: string;
  /** The link a browser opens to land on this page of Executor's. */
  readonly pageLink: (path: string, hash: string) => string;
}

export class ConnectedApps extends Context.Service<
  ConnectedApps,
  {
    readonly status: Effect.Effect<ConnectedAppsStatus, ConnectedAppsError>;
    readonly setEnabled: (enabled: boolean) => Effect.Effect<void, ConnectedAppsError>;
    /** A one-time link that signs a browser in. */
    readonly open: Effect.Effect<ConnectedAppsOpenResult, ConnectedAppsError>;
    /** Where this machine's Executor shows its pages, while it runs. */
    readonly origin: Effect.Effect<string | null>;
    /** The Executor that agents here use, on this machine or another. */
    readonly executor: Effect.Effect<ExecutorConnection, ConnectedAppsError>;
  }
>()("t3/connectedApps/ConnectedApps") {}

const make = Effect.fn("ConnectedApps.make")(function* (
  archives: Readonly<Partial<Record<string, ExecutorArchive>>>,
) {
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const net = yield* NetService.NetService;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettings.ServerSettingsService;
  const hostEnvironment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const target = `${platform}-${yield* HostProcess.Architecture}`;
  const { baseDir, stateDir, host, port: serverPort } = yield* ServerConfig.ServerConfig;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;
  const archive = archives[target];
  const toolRoot = path.join(baseDir, "tools", "executor");
  const versionDirectory = path.join(toolRoot, EXECUTOR_VERSION);
  const executable = path.join(
    versionDirectory,
    "package",
    platform === "win32" ? "executor.exe" : "executor",
  );
  const dataDirectory = path.join(stateDir, "connected-apps");
  const baseEnvironment = Object.fromEntries(
    Object.entries(hostEnvironment).filter(([name]) => PASSED_VARIABLES.has(name.toUpperCase())),
  );
  const connection = readRelayConnection.pipe(
    Effect.provideService(ServerSecretStore.ServerSecretStore, store),
  );

  const readSaved = store
    .get(STORE_NAME)
    .pipe(
      Effect.map((bytes) =>
        Option.flatMap(bytes, (value) => decodeSaved(new TextDecoder().decode(value))),
      ),
    );
  const save = Effect.fn("ConnectedApps.save")(function* (saved: Saved) {
    const text = yield* encodeSaved(saved).pipe(Effect.orDie);
    yield* store.set(STORE_NAME, new TextEncoder().encode(text));
  });
  const newSecret = Effect.map(random.randomBytes(32), Hex.encode);

  let state: ConnectedAppsState = "off";
  let localOnly: ConnectedAppsStatus["localOnly"] = null;

  const executorEnvironment = (saved: Saved, origin: string | null) => ({
    ...baseEnvironment,
    EXECUTOR_PORT: String(saved.port),
    EXECUTOR_DATA_DIR: dataDirectory,
    EXECUTOR_API_KEY: saved.apiKey,
    EXECUTOR_ENCRYPTION_KEY: saved.encryptionKey,
    EXECUTOR_NO_UPDATE_CHECK: "1",
    DO_NOT_TRACK: "1",
    ...(origin === null ? {} : { EXECUTOR_BROWSER_ORIGIN: origin }),
  });

  const install = Effect.fn("ConnectedApps.install")(
    function* ({ url, sha256 }: ExecutorArchive) {
      if (yield* fileSystem.exists(executable)) return;
      state = "installing";
      yield* fileSystem.makeDirectory(toolRoot, { recursive: true });
      const work = yield* fileSystem.makeTempDirectoryScoped({
        directory: toolRoot,
        prefix: ".new-",
      });
      const response = yield* httpClient
        .execute(HttpClientRequest.get(url))
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
      const bytes = new Uint8Array(yield* response.arrayBuffer);
      if ((yield* digest.digestHex(Digest.sha256, bytes)) !== sha256) {
        return yield* new ConnectedAppsRunError({ step: "checksum" });
      }
      yield* fileSystem.writeFile(path.join(work, "executor.tgz"), bytes);
      const extracted = path.join(work, "extracted");
      yield* fileSystem.makeDirectory(extracted);
      const exitCode = yield* spawner.exitCode(
        ChildProcess.make("tar", ["-xzf", "../executor.tgz"], {
          cwd: extracted,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      if (Number(exitCode) !== 0) return yield* new ConnectedAppsRunError({ step: "unpack" });
      for (const name of yield* fileSystem.readDirectory(toolRoot)) {
        if (path.join(toolRoot, name) === work) continue;
        yield* fileSystem.remove(path.join(toolRoot, name), { recursive: true, force: true });
      }
      yield* fileSystem.rename(extracted, versionDirectory);
    },
    Effect.scoped,
    Effect.timeout(DOWNLOAD_TIMEOUT),
    failedAt("install"),
  );

  const askRelay = Effect.fn("ConnectedApps.askRelay")(function* (
    relay: { readonly url: string; readonly environmentCredential: string },
    body: RelayConnectedAppsRequest,
  ) {
    return yield* HttpClientRequest.post(
      `${relay.url}/v1/environments/${encodeURIComponent(environmentId)}/apps`,
    ).pipe(
      HttpClientRequest.bearerToken(relay.environmentCredential),
      HttpClientRequest.bodyJsonUnsafe(body),
      httpClient.execute,
      Effect.timeout(RELAY_TIMEOUT),
    );
  });

  /** Asks the relay to publish the port. Without an answer, the last known address stands. */
  const publish = Effect.fn("ConnectedApps.publish")(function* (saved: Saved) {
    const relay = yield* connection;
    if (relay === null) {
      yield* save({ ...saved, url: null });
      return {
        url: null,
        localOnly: "not_connected",
        credential: null,
        settled: true,
      } satisfies Address;
    }
    const credential = relay.environmentCredential;
    const response = yield* askRelay(relay, { port: saved.port }).pipe(Effect.option);
    // Only a relay from before connected apps has no such address.
    if (Option.isSome(response) && response.value.status === 404) {
      return {
        url: null,
        localOnly: "relay_outdated",
        credential,
        settled: false,
      } satisfies Address;
    }
    const url = yield* Option.match(
      Option.filter(response, ({ status }) => status === 200),
      {
        onNone: () => Effect.succeed(null),
        onSome: (answer) =>
          HttpClientResponse.schemaBodyJson(RelayConnectedAppsResponse)(answer).pipe(
            Effect.map((body) => body.url),
            Effect.orElseSucceed(() => null),
          ),
      },
    );
    if (url === null) {
      return {
        url: saved.url,
        localOnly: saved.url === null ? "relay_unreachable" : null,
        credential,
        settled: false,
      } satisfies Address;
    }
    if (url !== saved.url) yield* save({ ...saved, url });
    return { url, localOnly: null, credential, settled: true } satisfies Address;
  }, failedAt("publish"));

  /** Returns once Executor should run at another address. */
  const addressChanged = Effect.fn("ConnectedApps.addressChanged")(function* (
    saved: Saved,
    first: Address,
  ) {
    let address = first;
    for (;;) {
      yield* Effect.sleep(ADDRESS_CHECK_INTERVAL);
      const relay = yield* connection.pipe(failedAt("read relay"));
      if (address.settled && (relay?.environmentCredential ?? null) === address.credential)
        continue;
      address = yield* publish({ ...saved, url: address.url });
      if (address.url !== first.url) return;
      localOnly = address.localOnly;
    }
  });

  const addToAgents = Effect.fn("ConnectedApps.addToAgents")(function* (
    saved: Saved,
    origin: string,
  ) {
    const url = `${origin}/mcp?elicitation_mode=browser`;
    const value = `Bearer ${saved.apiKey}`;
    const current = (yield* settings.getSettings).mcpServers[CONNECTED_APPS_MCP_SERVER];
    if (
      current?.transport.type === "http" &&
      current.transport.url === url &&
      current.transport.headers.some((header) => header.value === value)
    )
      return;
    const transport: McpServerTransport = {
      type: "http",
      url,
      headers: [{ name: "Authorization", value, sensitive: true }],
    };
    yield* settings.updateSettings({
      mcpServers: {
        [CONNECTED_APPS_MCP_SERVER]: { enabled: current?.enabled ?? true, transport },
      },
    });
  }, failedAt("add to agents"));

  const command = (saved: Saved, origin: string | null, args: ReadonlyArray<string>) =>
    ChildProcess.make(executable, args, {
      env: executorEnvironment(saved, origin),
      stdin: "ignore",
      stderr: "ignore",
    });

  const answers = (port: number) =>
    httpClient.execute(HttpClientRequest.post(`http://127.0.0.1:${port}/mcp`)).pipe(
      Effect.timeout("5 seconds"),
      // It only turns callers without a key away once it is up.
      Effect.filterOrFail(
        (response) => response.status === 401,
        () => new ConnectedAppsRunError({ step: "start" }),
      ),
    );

  /** Runs until Executor exits, or needs to move to another address. */
  const runOnce = Effect.fn("ConnectedApps.runOnce")(
    function* (stored: Saved, release: ExecutorArchive) {
      yield* install(release);
      state = "starting";
      yield* fileSystem.makeDirectory(dataDirectory, { recursive: true, mode: 0o700 });
      // One that outlived a killed server still holds the data and the port.
      yield* spawner
        .exitCode(command(stored, null, ["service", "stop"]))
        .pipe(Effect.timeout(COMMAND_TIMEOUT), Effect.ignore);
      const port = yield* net.findAvailablePort(stored.port, "127.0.0.1");
      const saved = { ...stored, port };
      if (port !== stored.port) yield* save(saved);
      const address = yield* publish(saved);
      const child = yield* spawner.spawn(
        ChildProcess.make(executable, ["serve"], {
          env: executorEnvironment(saved, address.url),
          forceKillAfter: "10 seconds",
          stdin: "ignore",
          // Its output can hold sign-in links; it keeps diagnostics of its own.
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      const exited = child.exitCode.pipe(
        failedAt("run"),
        Effect.flatMap(() => new ConnectedAppsRunError({ step: "run" })),
      );
      yield* answers(port).pipe(
        Effect.retry(Schedule.spaced("500 millis")),
        Effect.timeout(START_TIMEOUT),
        failedAt("start"),
        Effect.raceFirst(exited),
      );
      localOnly = address.localOnly;
      state = "running";
      yield* addToAgents(saved, address.url ?? localUrl(port));
      yield* Effect.raceFirst(addressChanged(saved, address), exited);
    },
    Effect.scoped,
    failedAt("run"),
  );

  const keepRunning = Effect.fn("ConnectedApps.keepRunning")(function* (release: ExecutorArchive) {
    let failures = 0;
    for (;;) {
      const stored = yield* readSaved.pipe(Effect.orElseSucceed(() => Option.none<Saved>()));
      if (Option.isNone(stored) || !stored.value.enabled) return;
      const startedAt = yield* Clock.currentTimeMillis;
      const failed = yield* runOnce(stored.value, release).pipe(
        Effect.as(false),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause as Cause.Cause<never>)
            : Effect.logWarning("Connected apps stopped; trying again", {
                error: Cause.prettyErrors(cause).map((error) =>
                  error.cause instanceof Error
                    ? `${error.message} ${error.cause.message}`
                    : error.message,
                ),
              }).pipe(Effect.as(true)),
        ),
      );
      if (!failed) continue;
      state = "failed";
      if ((yield* Clock.currentTimeMillis) - startedAt > STEADY_AFTER_MS) failures = 0;
      yield* Effect.sleep(
        Duration.millis(RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]!),
      );
      failures += 1;
    }
  });

  /** Until the relay is told, its tunnel would lead to whatever takes the port next. */
  const unpublish = Effect.fn("ConnectedApps.unpublish")(function* (saved: Saved) {
    if (saved.url === null) return;
    const relay = yield* connection;
    if (relay !== null) {
      const { status } = yield* askRelay(relay, { port: null });
      if (status !== 200 && status !== 404) {
        return yield* new ConnectedAppsRunError({ step: "unpublish" });
      }
    }
    yield* save({ ...saved, url: null });
  });

  const lock = yield* Semaphore.make(1);
  const worker = yield* FiberHandle.make();
  const launch = (saved: Saved) =>
    FiberHandle.run(
      worker,
      saved.enabled && archive !== undefined
        ? keepRunning(archive)
        : // After an hour, the next start of this server tries again.
          unpublish(saved).pipe(
            Effect.retry({ schedule: Schedule.spaced("2 minutes"), times: 30 }),
            Effect.ignore,
          ),
    );

  const storeFailed = Effect.mapError(
    (cause: unknown) => new ConnectedAppsError({ reason: "store_failed", cause }),
  );
  const elsewhere = settings.getSettings.pipe(
    Effect.map(({ mcpServers }) => mcpServers[CONNECTED_APPS_MCP_SERVER] !== undefined),
  );

  const status = Effect.gen(function* () {
    const saved = yield* readSaved;
    if (Option.isSome(saved) && saved.value.enabled) {
      return { state, localOnly: state === "running" ? localOnly : null };
    }
    const offState: ConnectedAppsState = (yield* elsewhere)
      ? "elsewhere"
      : archive === undefined
        ? "unsupported"
        : "off";
    return { state: offState, localOnly: null };
  }).pipe(storeFailed, Effect.withSpan("ConnectedApps.status"));

  const setEnabled = Effect.fn("ConnectedApps.setEnabled")(function* (enabled: boolean) {
    const stored = yield* readSaved.pipe(storeFailed);
    if ((Option.isSome(stored) && stored.value.enabled) === enabled) return;
    if (enabled) {
      if (archive === undefined) return yield* new ConnectedAppsError({ reason: "unsupported" });
      if (yield* elsewhere.pipe(storeFailed)) {
        return yield* new ConnectedAppsError({ reason: "runs_elsewhere" });
      }
    }
    // Stopped first: what ran before may still save its address or add itself to agents.
    yield* FiberHandle.clear(worker);
    const latest = yield* readSaved.pipe(storeFailed);
    const saved: Saved = {
      ...(Option.isSome(latest)
        ? latest.value
        : {
            apiKey: yield* newSecret,
            encryptionKey: yield* newSecret,
            port: PREFERRED_PORT,
            url: null,
          }),
      enabled,
    };
    yield* save(saved).pipe(storeFailed);
    state = enabled ? "starting" : "off";
    if (!enabled) {
      yield* settings
        .updateSettings({ mcpServers: { [CONNECTED_APPS_MCP_SERVER]: null } })
        .pipe(storeFailed);
    }
    yield* launch(saved);
  }, lock.withPermits(1));

  const running = Effect.gen(function* () {
    const saved = yield* readSaved.pipe(storeFailed);
    if (Option.isNone(saved) || state !== "running") {
      return yield* new ConnectedAppsError({ reason: "not_running" });
    }
    return saved.value;
  });

  /**
   * A link to a page of Executor's, by way of the Sled server beside it: Executor shows a blank
   * page to a browser that arrives from another site with a fragment, as its sign-in links have.
   */
  const pageLink =
    (appsUrl: string, sled: string | null): ExecutorConnection["pageLink"] =>
    (path, hash) =>
      sled === null
        ? `${appsUrl}${path}${hash}`
        : `${sled}${CONNECTED_APPS_OPEN_PATH}${path === "/" ? "" : `?page=${encodeURIComponent(path)}`}${hash}`;
  // The relay names a machine's two addresses `sled-<id>` and `apps-<id>`.
  const publishedPageLink = (appsUrl: string) => {
    const sled = appsUrl.replace("://apps-", "://sled-");
    return pageLink(appsUrl, sled === appsUrl ? null : sled);
  };
  // Executor signs in under 127.0.0.1, which a browser keeps apart from localhost.
  const localUrl = (port: number) => `http://127.0.0.1:${port}`;
  const localPageLink = (port: number) =>
    pageLink(
      localUrl(port),
      isLoopbackHost(host) || (host !== undefined && isWildcardHost(host))
        ? localUrl(serverPort)
        : null,
    );
  const connectionTo = ({ url, port, apiKey }: Saved): ExecutorConnection => ({
    url: localUrl(port),
    apiKey,
    pageLink: url === null ? localPageLink(port) : publishedPageLink(url),
  });

  const executor = Effect.gen(function* () {
    const saved = yield* readSaved.pipe(storeFailed);
    if (Option.isSome(saved) && saved.value.enabled) return connectionTo(yield* running);
    const transport = (yield* settings.getSettings.pipe(storeFailed)).mcpServers[
      CONNECTED_APPS_MCP_SERVER
    ]?.transport;
    const apiKey =
      transport?.type === "http"
        ? transport.headers
            .find(({ name }) => name === "Authorization")
            ?.value?.replace(/^Bearer /u, "")
        : undefined;
    if (transport?.type !== "http" || !apiKey) {
      return yield* new ConnectedAppsError({ reason: "not_running" });
    }
    const { origin: url } = new URL(transport.url);
    return { url, apiKey, pageLink: publishedPageLink(url) };
  }).pipe(Effect.withSpan("ConnectedApps.executor"));

  const open = Effect.gen(function* () {
    const saved = yield* running;
    const output = yield* spawner.string(command(saved, saved.url, ["service", "pair"])).pipe(
      Effect.timeout(COMMAND_TIMEOUT),
      Effect.mapError((cause) => new ConnectedAppsError({ reason: "open_failed", cause })),
    );
    const url = /https?:\/\/\S+#pair=\S+/u.exec(output)?.[0];
    if (url === undefined) return yield* new ConnectedAppsError({ reason: "open_failed" });
    return { url: connectionTo(saved).pageLink("/", new URL(url).hash) };
  }).pipe(Effect.withSpan("ConnectedApps.open"));

  const origin = running.pipe(
    Effect.map((saved) => saved.url ?? localUrl(saved.port)),
    Effect.orElseSucceed(() => null),
  );

  const atStart = yield* readSaved.pipe(Effect.orElseSucceed(() => Option.none<Saved>()));
  if (Option.isSome(atStart)) {
    if (atStart.value.enabled) state = "starting";
    yield* launch(atStart.value);
  }

  return ConnectedApps.of({ status, setEnabled, open, origin, executor });
});

export const layerWith = (archives: Readonly<Partial<Record<string, ExecutorArchive>>>) =>
  Layer.effect(ConnectedApps, make(archives));
export const layer = layerWith(EXECUTOR_ARCHIVES);
