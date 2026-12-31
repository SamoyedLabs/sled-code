import * as Maintenance from "../../../openbot/Maintenance.ts";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as McpServer from "effect/ai/McpServer";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Integration from "../../../openbot/Integration.ts";

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "openbot-fixture", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "openbot-fixture", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture-environment"),
  requestNamespace: "client:fixture",
  thread: undefined,
  client: { sessionId: "fixture", label: "Bot", access: "read-only" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
};
const layer = McpHttpServer.layerOpenbotToolkit.pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(liveThreadsLayer),
  Layer.provide(
    Layer.mock(Integration.Integration)({
      status: Effect.succeed({ state: "disabled" }),
      apiAdmin: () => Effect.die("read-only callers must not reach administration"),
    }),
  ),
);

it.effect("lets a read-only bot discover the request schemas and observe engine state", () =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const description = yield* server.callTool({
      name: "openbot",
      arguments: { action: "describe" },
    });
    expect(description.isError).not.toBe(true);
    expect(description.structuredContent).toHaveProperty("upstreamVersion", "0.60.0");
    const status = yield* server.callTool({ name: "openbot", arguments: { action: "status" } });
    expect(status.structuredContent).toEqual({ state: "disabled" });
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, client),
    Effect.provide(layer),
  ),
);

it.effect.each([
  { name: "openbot", action: "admin" },
  { name: "openbot", action: "admin.host" },
  { name: "openbot", action: "attention.respond" },
  { name: "openbot", action: "maintenance.check" },
  { name: "openbot", action: "maintenance.review" },
  { name: "openbot", action: "maintenance.stage" },
  { name: "openbot", action: "upstream.check" },
  { name: "openbot", action: "upstream.stage" },
  { name: "openbot", action: "upstream.install" },
  { name: "openbot", action: "runtime.activate" },
  { name: "openbot", action: "runtime.rollback" },
  { name: "openbot_coding", action: "launch" },
  { name: "openbot_files", action: "upload" },
  { name: "openbot_files", action: "send" },
  { name: "openbot_files", action: "discard" },
  { name: "openbot_coding_policy", action: "enable" },
  { name: "openbot_coding_policy", action: "disable" },
])("blocks read-only clients from mutation through $name $action", ({ name, action }) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const result = yield* server.callTool({
      name,
      arguments: { action, request: {} },
    });
    expect(result.isError).toBe(true);
    const text = result.content.find((item) => item.type === "text");
    expect(text?.type === "text" ? text.text : "").toContain("capability_denied");
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, client),
    Effect.provide(layer),
  ),
);

it.effect.each([
  { caller: "review-thread", denied: false },
  { caller: "other-thread", denied: true },
])("binds review reports to the authenticated review thread: $caller", ({ caller, denied }) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const result = yield* server.callTool({
      name: "openbot",
      arguments: {
        action: "maintenance.report",
        request: {
          action: "report",
          proposalId: "candidate",
          threadId: "review-thread",
          report: {
            sourceComparison: "Source delta",
            findings: "Needs validation",
            evidence: [],
            decisionRequest: "Review this change",
          },
        },
      },
    });
    expect(result.isError === true).toBe(denied);
  }).pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      ...scope,
      client: undefined,
      thread: {
        threadId: ThreadId.make(caller),
        providerInstanceId: ProviderInstanceId.make("replay"),
        providerSessionId: "fixture",
      },
    }),
    Effect.provideService(McpSchema.McpServerClient, client),
    Effect.provide(
      layer.pipe(
        Layer.provide(
          Layer.mock(Maintenance.Maintenance)({
            execute: () =>
              Effect.succeed({
                revision: 1,
                policy: null,
                nextCheckAt: null,
                lastError: null,
                proposals: [],
              }),
          }),
        ),
      ),
    ),
  ),
);
