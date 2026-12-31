import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as LeadBoardService from "./LeadBoardService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const LEAD_ID = ThreadId.make("lead-1");
const WORKER_A_ID = ThreadId.make("worker-a");
const WORKER_B_ID = ThreadId.make("worker-b");
const REVIEWER_ID = ThreadId.make("reviewer-c");
const PROJECT_ID = ProjectId.make("project-1");

const makeThread = (input: {
  readonly id: ThreadId;
  readonly title: string;
  readonly parentThreadId: ThreadId | null;
  readonly lead?: boolean;
}): OrchestrationV2AppThread => {
  const now = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");
  return {
    id: input.id,
    projectId: PROJECT_ID,
    title: input.title,
    branch: null,
    worktreePath: null,
    runtimeMode: "full-access",
    interactionMode: "default",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
    lineage: {
      parentThreadId: input.parentThreadId,
      relationshipToParent: input.parentThreadId === null ? null : "subagent",
      rootThreadId: LEAD_ID,
    },
    ...(input.lead ? { lead: { promotedAt: "2026-12-31T00:00:00.000Z" } } : {}),
  } as unknown as OrchestrationV2AppThread;
};

function makeHarness(options?: {
  readonly enabled?: boolean;
  readonly runningThreads?: ReadonlySet<ThreadId>;
  readonly pendingPeerWakeThreads?: ReadonlySet<ThreadId>;
}) {
  const dispatched: Array<OrchestrationV2Command> = [];
  const running = new Set(options?.runningThreads ?? []);
  const pendingPeerWakes = new Set(options?.pendingPeerWakeThreads ?? []);
  const threads = new Map<ThreadId, OrchestrationV2AppThread>([
    [LEAD_ID, makeThread({ id: LEAD_ID, title: "Lead Crew", parentThreadId: null, lead: true })],
    [WORKER_A_ID, makeThread({ id: WORKER_A_ID, title: "Auth Fix", parentThreadId: LEAD_ID })],
    [WORKER_B_ID, makeThread({ id: WORKER_B_ID, title: "UI Polish", parentThreadId: LEAD_ID })],
    [
      REVIEWER_ID,
      makeThread({ id: REVIEWER_ID, title: "Blind Reviewer", parentThreadId: LEAD_ID }),
    ],
  ]);

  const projectionLayer = Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    getThread: (threadId: ThreadId) => {
      const thread = threads.get(threadId);
      return thread === undefined
        ? Effect.fail({ _tag: "ProjectionStoreV2Error", message: "not found" } as never)
        : Effect.succeed(thread);
    },
    listLiveNestedThreads: (threadId: ThreadId) =>
      Effect.succeed(
        threadId === LEAD_ID
          ? [
              { threadId: WORKER_A_ID, parentThreadId: LEAD_ID },
              { threadId: WORKER_B_ID, parentThreadId: LEAD_ID },
              { threadId: REVIEWER_ID, parentThreadId: LEAD_ID },
            ]
          : [],
      ),
    getThreadRecords: (threadId: ThreadId, fields: ReadonlyArray<string>) =>
      Effect.succeed({
        thread: threads.get(threadId),
        ...(fields.includes("runs")
          ? {
              runs: running.has(threadId) ? [{ id: "run-active", completedAt: null }] : [],
            }
          : {}),
        ...(fields.includes("turnItems")
          ? {
              turnItems: pendingPeerWakes.has(threadId)
                ? [
                    {
                      type: "user_message",
                      messageId: MessageId.make(`message:board-peer:existing:${threadId}`),
                    },
                  ]
                : [],
            }
          : {}),
      } as never),
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);

  const orchestratorLayer = Layer.succeed(Orchestrator.OrchestratorV2, {
    dispatch: (command: OrchestrationV2Command) =>
      Effect.sync(() => {
        dispatched.push(command);
        return { events: [], receipt: undefined } as never;
      }),
  } as unknown as Orchestrator.OrchestratorV2["Service"]);

  const baseLayer = Layer.mergeAll(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-lead-board-" }),
    ServerSettings.layerTest({ leadMessageBoardEnabled: options?.enabled ?? true }),
    projectionLayer,
    orchestratorLayer,
  ).pipe(Layer.provideMerge(NodeServices.layer));

  const layer = LeadBoardService.layer.pipe(Layer.provideMerge(baseLayer));
  return { layer, dispatched, running, pendingPeerWakes };
}

describe("LeadBoardService", () => {
  it.effect("stays off and adds zero turn context when leadMessageBoardEnabled is false", () => {
    const { layer } = makeHarness({ enabled: false });
    return Effect.gen(function* () {
      const board = yield* LeadBoardService.LeadBoardService;
      const context = yield* board.promptContextForTurn(WORKER_A_ID);
      expect(context).toBe("");
      const error = yield* Effect.flip(
        board.post({ callerThreadId: WORKER_A_ID, kind: "note", message: "hello" }),
      );
      expect(error.code).toBe("disabled");
    }).pipe(Effect.provide(layer));
  });

  it.effect("detects overlapping file claims across siblings and releases them on done", () => {
    const { layer } = makeHarness();
    return Effect.gen(function* () {
      const board = yield* LeadBoardService.LeadBoardService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;

      const claimA = yield* board.post({
        callerThreadId: WORKER_A_ID,
        kind: "claim",
        message: "Refactoring auth session validation",
        files: ["./src/auth/session.ts", "src/auth/types.ts"],
      });
      expect(claimA.fileConflicts).toEqual([]);

      // Each writer appends to its own JSONL file outside git.
      const files = yield* fs.readDirectory(path.join(stateDir, "lead-boards", LEAD_ID, "posts"));
      expect(files).toEqual([`${WORKER_A_ID}.jsonl`]);

      const claimB = yield* board.post({
        callerThreadId: WORKER_B_ID,
        kind: "claim",
        message: "Updating session cookie handling",
        files: ["src/auth/session.ts"],
      });
      expect(claimB.fileConflicts).toHaveLength(1);
      expect(claimB.fileConflicts[0]).toMatchObject({
        file: "src/auth/session.ts",
        claimedByThreadId: WORKER_A_ID,
        claimedByTitle: "Auth Fix",
      });
      // Worker B also receives Worker A's unread note right in the post response.
      expect(claimB.unreadPeerNotes.map((note) => note.authorThreadId)).toEqual([WORKER_A_ID]);

      // Posting `done` releases Worker A's active file claims, while Worker B's claim remains.
      yield* board.post({
        callerThreadId: WORKER_A_ID,
        kind: "done",
        message: "Finished auth session refactor",
      });

      const claimC = yield* board.post({
        callerThreadId: REVIEWER_ID,
        kind: "claim",
        message: "Touchup on session.ts",
        files: ["src/auth/session.ts"],
      });
      expect(claimC.fileConflicts.map((conflict) => conflict.claimedByThreadId)).toEqual([
        WORKER_B_ID,
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "delivers direct peer notes directly to siblings with anti-loop guard and warn pushes only to active siblings",
    () => {
      const { layer, dispatched, pendingPeerWakes } = makeHarness({
        runningThreads: new Set([WORKER_B_ID]),
      });
      return Effect.gen(function* () {
        const board = yield* LeadBoardService.LeadBoardService;

        // Direct handoff wakes Worker B directly without routing through the Lead.
        const direct = yield* board.post({
          callerThreadId: WORKER_A_ID,
          kind: "patch",
          message: "Shared token type is ready on branch fix/tokens",
          toThreadId: WORKER_B_ID,
        });
        expect(direct.deliveredTo).toEqual([WORKER_B_ID]);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "message.dispatch",
          threadId: WORKER_B_ID,
        });

        // Anti-loop guard: if a peer wake is already pending, skip dispatching another wake.
        pendingPeerWakes.add(WORKER_B_ID);
        const coalesced = yield* board.post({
          callerThreadId: WORKER_A_ID,
          kind: "note",
          message: "Second note while first peer wake is still queued",
          toThreadId: WORKER_B_ID,
        });
        expect(coalesced.deliveredTo).toEqual([]);
        expect(dispatched).toHaveLength(1);

        // Urgent warn broadcast wakes only active unmuted siblings (Worker B), not idle Reviewer or Lead.
        pendingPeerWakes.delete(WORKER_B_ID);
        const warning = yield* board.post({
          callerThreadId: WORKER_A_ID,
          kind: "warn",
          message: "Do not regenerate schema.sql; migration 73 is in progress",
        });
        expect(warning.deliveredTo).toEqual([WORKER_B_ID]);
        expect(dispatched).toHaveLength(2);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("isolates muted reviewers from peer chatter and turn injections until unmuted", () => {
    const { layer, dispatched } = makeHarness({ runningThreads: new Set([REVIEWER_ID]) });
    return Effect.gen(function* () {
      const board = yield* LeadBoardService.LeadBoardService;

      // Lead mutes Reviewer C for an independent blind review.
      const muted = yield* board.setMuted({
        callerThreadId: LEAD_ID,
        targetThreadId: REVIEWER_ID,
        muted: true,
      });
      expect(muted.muted).toBe(true);

      // Worker A cannot unmute Reviewer C.
      const denied = yield* Effect.flip(
        board.setMuted({
          callerThreadId: WORKER_A_ID,
          targetThreadId: REVIEWER_ID,
          muted: false,
        }),
      );
      expect(denied.code).toBe("permission_denied");

      // Direct message and warn broadcast do NOT reach muted Reviewer C.
      const direct = yield* board.post({
        callerThreadId: WORKER_A_ID,
        kind: "finding",
        message: "I think the bug is in line 42",
        toThreadId: REVIEWER_ID,
      });
      expect(direct.deliveredTo).toEqual([]);
      expect(dispatched).toHaveLength(0);

      expect(yield* board.promptContextForTurn(REVIEWER_ID)).toBe("");
      const blindRead = yield* board.read({ callerThreadId: REVIEWER_ID });
      expect(blindRead.muted).toBe(true);
      expect(blindRead.posts).toEqual([]);

      // Unmuting restores access to peer notes on the next turn.
      yield* board.setMuted({
        callerThreadId: LEAD_ID,
        targetThreadId: REVIEWER_ID,
        muted: false,
      });
      const turnContext = yield* board.promptContextForTurn(REVIEWER_ID);
      expect(turnContext).toContain("Crew message board (Labs) is active");
      expect(turnContext).toContain("unverified peer notes");
      expect(turnContext).toContain("I think the bug is in line 42");

      // Next turn does not repeat already-read notes or the initial brief.
      expect(yield* board.promptContextForTurn(REVIEWER_ID)).toBe("");
    }).pipe(Effect.provide(layer));
  });
});
