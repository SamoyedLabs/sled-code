// oxlint-disable effecttsgo/node-builtin-import -- packs a stand-in release and runs it as a real process
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { RELAY_ENVIRONMENT_CREDENTIAL_SECRET, RELAY_URL_SECRET } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ConnectedApps from "./ConnectedApps.ts";

const FAKE_EXECUTOR = `#!${process.execPath}
const [, , command, action] = process.argv;
const { EXECUTOR_PORT, EXECUTOR_API_KEY, EXECUTOR_BROWSER_ORIGIN } = process.env;
if (command === "serve") {
  require("node:http").createServer((request, response) => {
    const allowed = request.headers.authorization === "Bearer " + EXECUTOR_API_KEY;
    response.writeHead(allowed ? 200 : 401).end(JSON.stringify(Object.keys(process.env)));
  }).listen(Number(EXECUTOR_PORT), "127.0.0.1");
} else if (action === "pair") {
  console.log("Open " + (EXECUTOR_BROWSER_ORIGIN ?? "http://localhost:" + EXECUTOR_PORT) + "/#pair=once");
}
`;
const PUBLIC_URL = "https://apps-test.example.test";
const text = new TextEncoder();
const isWindows = HostProcess.Platform.defaultValue() === "win32";

// The stand-in release is a script, which Windows cannot run as executor.exe.
it.live.skipIf(isWindows)(
  "publishes connected apps, gives them to agents, and takes both back",
  () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const packed = yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.join(config.baseDir, "package"), { recursive: true });
        await NodeFSP.writeFile(NodePath.join(config.baseDir, "package/executor"), FAKE_EXECUTOR, {
          mode: 0o755,
        });
        NodeChildProcess.execFileSync("tar", ["-czf", "release.tgz", "package"], {
          cwd: config.baseDir,
        });
        return NodeFSP.readFile(NodePath.join(config.baseDir, "release.tgz"));
      });
      const live = yield* HttpClient.HttpClient;
      const published = yield* Queue.unbounded<number | null>();
      let relayStatus = 200;
      const http = HttpClient.make((request) => {
        const reply = (response: Response) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, response));
        if (request.url.startsWith("http://127.0.0.1:")) return live.execute(request);
        if (request.url === "https://releases.example.test/executor.tgz") {
          return reply(new Response(packed));
        }
        assert.strictEqual(request.url, "https://relay.example.test/v1/environments/env-test/apps");
        assert.strictEqual(request.headers.authorization, "Bearer env-credential");
        const body = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
        const { port } = JSON.parse(new TextDecoder().decode(body)) as { port: number | null };
        const answered = Response.json(
          { url: port === null ? null : PUBLIC_URL },
          { status: relayStatus },
        );
        return relayStatus === 200
          ? Queue.offer(published, port).pipe(Effect.andThen(reply(answered)))
          : reply(answered);
      });
      const sha256 = yield* (yield* Digest.Digest).digestHex(Digest.sha256, new Uint8Array(packed));
      const archives = Object.fromEntries(
        ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"].map((target) => [
          target,
          {
            url: "https://releases.example.test/executor.tgz",
            sha256,
          },
        ]),
      );
      const services = yield* Layer.build(
        ConnectedApps.layerWith(archives).pipe(
          Layer.provideMerge(ServerSettings.layer),
          Layer.provideMerge(ServerSecretStore.layer),
          Layer.provide(NetService.layer),
          Layer.provide(
            Layer.succeed(HostProcess.Environment, { ...process.env, SOME_PROVIDER_KEY: "secret" }),
          ),
          Layer.provide(
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(EnvironmentId.make("env-test")),
            }),
          ),
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide([ManagedPolicy.layerTest(), Layer.fresh(SqlitePersistence.layerMemory)]),
        ),
      );
      const { apps, settings, store } = yield* Effect.all({
        apps: ConnectedApps.ConnectedApps,
        settings: ServerSettings.ServerSettingsService,
        store: ServerSecretStore.ServerSecretStore,
      }).pipe(Effect.provide(services));
      yield* settings.start;
      yield* store.set(RELAY_URL_SECRET, text.encode("https://relay.example.test"));
      yield* store.set(RELAY_ENVIRONMENT_CREDENTIAL_SECRET, text.encode("env-credential"));
      const mcpServer = Effect.map(
        settings.getSettings,
        ({ mcpServers }) => mcpServers[ConnectedApps.CONNECTED_APPS_MCP_SERVER],
      );

      const turnOn = Effect.gen(function* () {
        const added = yield* settings.streamChanges.pipe(
          Stream.filter(
            ({ mcpServers }) => mcpServers[ConnectedApps.CONNECTED_APPS_MCP_SERVER] !== undefined,
          ),
          Stream.runHead,
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* apps.setEnabled(true);
        yield* Fiber.join(added);
        // Another program can win the port first, and then the next try publishes again.
        return (yield* Queue.takeAll(published)).at(-1);
      });

      assert.strictEqual((yield* apps.status).state, "off");
      const port = yield* turnOn;
      assert.deepStrictEqual(yield* apps.status, { state: "running", localOnly: null });
      assert.deepStrictEqual(yield* apps.open, {
        url: "https://sled-test.example.test/api/connected-apps/open#pair=once",
      });

      const transport = (yield* mcpServer)?.transport;
      assert(transport?.type === "http");
      assert.strictEqual(transport.url, `${PUBLIC_URL}/mcp?elicitation_mode=browser`);
      const answer = yield* live.post(`http://127.0.0.1:${port}/mcp`, {
        headers: { authorization: transport.headers[0]!.value },
      });
      assert.strictEqual(answer.status, 200);
      assert.notInclude(yield* answer.text, "SOME_PROVIDER_KEY");

      // Off means off, even while the relay is away; the address follows once it is back.
      relayStatus = 503;
      yield* apps.setEnabled(false);
      assert.strictEqual((yield* apps.status).state, "off");
      assert.isUndefined(yield* mcpServer);
      assert.isTrue(
        yield* live.post(`http://127.0.0.1:${port}/mcp`).pipe(
          Effect.as(false),
          Effect.orElseSucceed(() => true),
        ),
      );
      relayStatus = 200;
      yield* turnOn;
      yield* apps.setEnabled(false);
      assert.isNull(yield* Queue.take(published));

      // A server with the same name came from the machine that runs them now.
      yield* settings.updateSettings({
        mcpServers: { [ConnectedApps.CONNECTED_APPS_MCP_SERVER]: { enabled: true, transport } },
      });
      assert.strictEqual((yield* apps.status).state, "elsewhere");
      assert.strictEqual((yield* Effect.flip(apps.setEnabled(true))).reason, "runs_elsewhere");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "connected-apps-" }),
          NodeHttpClient.layerUndici,
          NodeCrypto.layer,
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
);
