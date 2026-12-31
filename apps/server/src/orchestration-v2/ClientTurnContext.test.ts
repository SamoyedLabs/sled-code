import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as ClientTurnContext from "./ClientTurnContext.ts";

describe("ClientTurnContext", () => {
  it.effect(
    "emits sender context on first turn, suppresses repeats, and re-emits on device switch",
    () =>
      Effect.gen(function* () {
        const ctx = yield* ClientTurnContext.ClientTurnContext;
        const threadId = ThreadId.make("thread-1");

        yield* ctx.record(threadId, {
          surface: "desktop",
          os: "macOS",
          isLocalDesktop: true,
        });
        expect(yield* ctx.consumePromptPrefix(threadId)).toBe(
          "[Client: Desktop (macOS) on this machine]",
        );

        // Same device/route on the next turn emits nothing to preserve prompt caching.
        yield* ctx.record(threadId, {
          surface: "desktop",
          os: "macOS",
          isLocalDesktop: true,
        });
        expect(yield* ctx.consumePromptPrefix(threadId)).toBeUndefined();

        // Switching to iPhone over Sled Connect re-emits the updated context once.
        yield* ctx.record(threadId, {
          surface: "mobile",
          os: "iOS",
          deviceModel: "iPhone",
          connectionMethod: "relay",
          isLocalDesktop: false,
        });
        expect(yield* ctx.consumePromptPrefix(threadId)).toBe(
          "[Client: iPhone (iOS) via Sled Connect tunnel, user is remote from this machine]",
        );
        expect(yield* ctx.consumePromptPrefix(threadId)).toBeUndefined();
      }).pipe(Effect.provide(ClientTurnContext.layer)),
  );
});
