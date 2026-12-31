import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import {
  type LeadBoardError,
  LeadBoardService,
} from "../../../orchestration-v2/LeadBoardService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BoardToolkit } from "./tools.ts";

const mapBoardError = (error: LeadBoardError): OrchestratorMcpFailure =>
  new OrchestratorMcpFailure({
    code:
      error.code === "disabled" || error.code === "permission_denied"
        ? "capability_denied"
        : error.code === "invalid_request"
          ? "invalid_request"
          : "orchestration_error",
    message: error.message,
  });

const makeHandlers = Effect.sync(
  () =>
    ({
      board_post: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_post");
          const board = yield* LeadBoardService;
          return yield* board
            .post({
              callerThreadId: thread.threadId,
              kind: input.kind,
              message: input.message,
              ...(input.files === undefined ? {} : { files: input.files }),
              ...(input.toThreadId === undefined ? {} : { toThreadId: input.toThreadId }),
            })
            .pipe(Effect.mapError(mapBoardError));
        }),
      ),
      board_read: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_read");
          const board = yield* LeadBoardService;
          return yield* board
            .read({
              callerThreadId: thread.threadId,
              ...(input.unreadOnly === undefined ? {} : { unreadOnly: input.unreadOnly }),
              ...(input.kind === undefined ? {} : { kind: input.kind }),
              ...(input.sinceMs === undefined ? {} : { sinceMs: input.sinceMs }),
              ...(input.limit === undefined ? {} : { limit: input.limit }),
            })
            .pipe(Effect.mapError(mapBoardError));
        }),
      ),
      board_mute: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "board_mute");
          const board = yield* LeadBoardService;
          return yield* board
            .setMuted({
              callerThreadId: thread.threadId,
              targetThreadId: input.threadId,
              muted: input.muted,
            })
            .pipe(Effect.mapError(mapBoardError));
        }),
      ),
    }) satisfies McpToolAccess.Handlers<typeof BoardToolkit.tools>,
);

export const layer = McpToolAccess.toLayer(BoardToolkit, makeHandlers);
