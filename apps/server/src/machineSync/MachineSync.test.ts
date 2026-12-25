// oxlint-disable effecttsgo/node-builtin-import -- skills are real folders, modes and symlinks
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  MachineSyncMemberRequest,
  MachineSyncPullRequest,
  MachineSyncPushRequest,
  McpServerName,
  SavedKeyName,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { RELAY_ENVIRONMENT_CREDENTIAL_SECRET, RELAY_URL_SECRET } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as MachineSync from "./MachineSync.ts";
import * as SavedKeys from "./SavedKeys.ts";

const decodePull = Schema.decodeUnknownSync(MachineSyncPullRequest);
const decodePush = Schema.decodeUnknownSync(MachineSyncPushRequest);
const decodeMember = Schema.decodeUnknownSync(MachineSyncMemberRequest);

/** What `infra/sled-connect/src/sync.ts` keeps, one item per page. */
function makeRelay(ids: ReadonlyArray<string>) {
  const machines = new Map(
    ids.map((id) => [id, { publicKey: null as string | null, sealedKey: null as string | null }]),
  );
  const items = new Map<string, { data: string | null; revision: number }>();
  let revision = 0;
  let pushes = 0;
  const handle = (id: string, action: string, body: unknown) => {
    const machine = machines.get(id)!;
    if (action === "push") {
      if (machine.sealedKey === null) return new Response(null, { status: 403 });
      const { item } = decodePush(body);
      pushes += 1;
      revision += 1;
      items.set(item.id, { data: item.data, revision });
      return Response.json({ ok: true });
    }
    if (action === "member") {
      const { environmentId, sealedKey } = decodeMember(body);
      machines.get(environmentId)!.sealedKey = sealedKey;
      return Response.json({ ok: true });
    }
    const { publicKey, since } = decodePull(body);
    machine.publicKey = publicKey;
    const newer = [...items]
      .filter(([, item]) => machine.sealedKey !== null && item.revision > since)
      .toSorted(([, left], [, right]) => left.revision - right.revision);
    return Response.json({
      machines: [...machines].map(([environmentId, entry]) => ({
        environmentId,
        label: environmentId,
        publicKey: entry.publicKey,
        synced: entry.sealedKey !== null,
      })),
      sealedKey: machine.sealedKey,
      items: newer.slice(0, 1).map(([itemId, { data }]) => ({ id: itemId, data })),
      revision: newer[0]?.[1].revision ?? since,
      more: newer.length > 1,
    });
  };
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const [, id, action] = /environments\/([^/]+)\/sync\/(\w+)$/.exec(request.url)!;
      const text = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      return HttpClientResponse.fromWeb(
        request,
        handle(id!, action!, JSON.parse(new TextDecoder().decode(text))),
      );
    }),
  );
  return { http, items, pushes: () => pushes };
}

const text = new TextEncoder();

const makeMachine = Effect.fn("MachineSyncTest.makeMachine")(function* (
  id: string,
  http: HttpClient.HttpClient,
) {
  const config = yield* ServerConfig.ServerConfig.pipe(
    Effect.provide(ServerConfig.layerTest(process.cwd(), { prefix: `machine-sync-${id}-` })),
  );
  const home = NodePath.join(config.baseDir, "home");
  const services = yield* Layer.build(
    MachineSync.layer.pipe(
      Layer.provideMerge(SavedKeys.layer),
      Layer.provideMerge(ServerSettings.layer),
      Layer.provideMerge(ServerSecretStore.layer),
      Layer.provide(
        Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make(id)),
        }),
      ),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      Layer.provide(Layer.succeed(ServerConfig.ServerConfig, config)),
      Layer.provide(Layer.succeed(HostProcess.HomeDirectory, home)),
      Layer.provide([ManagedPolicy.layerTest(), Layer.fresh(SqlitePersistence.layerMemory)]),
    ),
  );
  const machine = yield* Effect.all({
    sync: MachineSync.MachineSync,
    keys: SavedKeys.SavedKeys,
    settings: ServerSettings.ServerSettingsService,
    store: ServerSecretStore.ServerSecretStore,
  }).pipe(Effect.provide(services));
  yield* machine.settings.start;
  yield* machine.store.set(RELAY_URL_SECRET, text.encode("https://relay.example.test"));
  yield* machine.store.set(RELAY_ENVIRONMENT_CREDENTIAL_SECRET, text.encode(id));
  yield* machine.sync.syncNow;
  const io = <A>(run: (at: (path: string) => string) => Promise<A>) =>
    Effect.promise(() => run((path) => NodePath.join(home, path)));
  return {
    ...machine,
    id: EnvironmentId.make(id),
    write: (path: string, content: string, mode = 0o644) =>
      io(async (at) => {
        await NodeFSP.mkdir(NodePath.dirname(at(path)), { recursive: true });
        await NodeFSP.writeFile(at(path), content, { mode });
      }),
    read: (path: string) => io((at) => NodeFSP.readFile(at(path), "utf8").catch(() => null)),
    io,
    replaced: Effect.promise(() =>
      NodeFSP.readdir(NodePath.join(config.stateDir, "replaced-skills")).catch(() => []),
    ),
  };
});

const github = SavedKeyName.make("github");
const linear = McpServerName.make("linear");
const local = McpServerName.make("local");
const linearServer = (token: string) => ({
  enabled: true,
  transport: {
    type: "stdio" as const,
    command: "linear-mcp",
    args: [],
    env: [{ name: "TOKEN", value: token, sensitive: true }],
  },
});

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("MachineSync", (it) => {
  it.effect("shares keys, MCP servers and skills between the machines the user picked", () =>
    Effect.gen(function* () {
      const relay = makeRelay(["mac", "studio"]);
      const mac = yield* makeMachine("mac", relay.http);
      const studio = yield* makeMachine("studio", relay.http);

      yield* mac.keys.set({ name: github, value: "from-mac" });
      yield* mac.settings.updateSettings({
        mcpServers: {
          [linear]: linearServer("mcp-token"),
          [local]: {
            enabled: true,
            transport: { type: "http", url: "http://localhost:3000/mcp", headers: [] },
          },
        },
      });
      yield* mac.write(".agents/skills/deploy/SKILL.md", "v1");
      yield* mac.write(".agents/skills/deploy/run.sh", "echo hi", 0o755);
      yield* mac.write(".agents/skills/deploy/.git/HEAD", "left out");
      yield* mac.write(".claude/skills/other/SKILL.md", "claude only");
      yield* mac.io((at) =>
        NodeFSP.symlink("../../.agents/skills/deploy", at(".claude/skills/deploy")),
      );
      yield* studio.write(".agents/skills/studio/SKILL.md", "studio's own");
      yield* mac.sync.syncNow;
      assert.strictEqual(relay.items.size, 0);

      yield* mac.sync.setMachine({ environmentId: mac.id, synced: true });
      const refused = yield* Effect.flip(
        studio.sync.setMachine({ environmentId: studio.id, synced: true }),
      );
      assert.strictEqual(refused.reason, "ask_a_synced_machine");
      yield* mac.sync.setMachine({ environmentId: studio.id, synced: true });
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      yield* mac.sync.syncNow;

      assert.deepStrictEqual(yield* studio.keys.all, { github: "from-mac" });
      const shared = (yield* studio.settings.getSettings).mcpServers;
      assert.deepStrictEqual(Object.keys(shared), [linear]);
      const received = shared[linear]?.transport;
      assert.strictEqual(received?.type === "stdio" && received.env[0]?.value, "mcp-token");
      assert.strictEqual(yield* studio.read(".claude/skills/deploy/SKILL.md"), "v1");
      assert.strictEqual(yield* studio.read(".claude/skills/other/SKILL.md"), "claude only");
      assert.strictEqual(yield* studio.read(".agents/skills/deploy/.git/HEAD"), null);
      const mode = yield* studio.io(
        async (at) => (await NodeFSP.stat(at(".agents/skills/deploy/run.sh"))).mode & 0o777,
      );
      assert.strictEqual(mode, 0o755);
      assert.strictEqual(yield* mac.read(".agents/skills/studio/SKILL.md"), "studio's own");
      const status = yield* mac.sync.status;
      assert.deepStrictEqual(status.skills, ["deploy", "other", "studio"]);
      assert.deepStrictEqual(
        status.machines.map(({ label, thisMachine, synced }) => [label, thisMachine, synced]),
        [
          ["mac", true, true],
          ["studio", false, true],
        ],
      );

      // Settled machines have nothing more to say, and switching a server off stays local.
      yield* studio.settings.updateSettings({
        mcpServers: { [linear]: { ...linearServer("mcp-token"), enabled: false } },
      });
      const settled = relay.pushes();
      yield* studio.sync.syncNow;
      yield* mac.sync.syncNow;
      assert.strictEqual(relay.pushes(), settled);

      // Edits and deletions travel; the copy a skill replaces is kept.
      yield* studio.write(".agents/skills/deploy/SKILL.md", "v2 from studio");
      yield* studio.keys.remove(github);
      yield* mac.settings.updateSettings({ mcpServers: { [linear]: linearServer("rotated") } });
      yield* mac.io((at) => NodeFSP.rm(at(".claude/skills/other"), { recursive: true }));
      yield* studio.sync.syncNow;
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      assert.strictEqual(yield* mac.read(".agents/skills/deploy/SKILL.md"), "v2 from studio");
      assert.strictEqual((yield* mac.replaced).length, 1);
      assert.deepStrictEqual(yield* mac.keys.all, {});
      const rotated = (yield* studio.settings.getSettings).mcpServers[linear];
      assert.strictEqual(rotated?.enabled, false);
      assert.include(JSON.stringify(rotated), "rotated");
      assert.strictEqual(yield* studio.read(".claude/skills/other/SKILL.md"), null);

      // A key changed on both sides settles on the relay's copy. An edit outlives a deletion.
      yield* mac.keys.set({ name: github, value: "mac's edit" });
      yield* studio.keys.set({ name: github, value: "studio's edit" });
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      assert.deepStrictEqual(yield* studio.keys.all, { github: "mac's edit" });
      yield* mac.keys.remove(github);
      yield* studio.keys.set({ name: github, value: "still in use" });
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      yield* mac.sync.syncNow;
      assert.deepStrictEqual(yield* mac.keys.all, { github: "still in use" });

      // A whole skill folder that went missing is not a deletion.
      yield* mac.io((at) => NodeFSP.rm(at(".agents/skills"), { recursive: true }));
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      assert.strictEqual(yield* studio.read(".agents/skills/studio/SKILL.md"), "studio's own");

      // A machine taken out keeps what it has and hears nothing more.
      yield* mac.sync.setMachine({ environmentId: studio.id, synced: false });
      yield* mac.keys.set({ name: github, value: "after studio left" });
      yield* mac.sync.syncNow;
      yield* studio.sync.syncNow;
      assert.deepStrictEqual(yield* studio.keys.all, { github: "still in use" });
    }).pipe(Effect.scoped),
  );
});
