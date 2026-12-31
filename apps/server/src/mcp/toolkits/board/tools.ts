import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Schema from "effect/Schema";

import {
  BOARD_MAX_FILES_PER_POST,
  BOARD_MESSAGE_MAX_LENGTH,
  BoardPostKind,
  LeadBoardService,
} from "../../../orchestration-v2/LeadBoardService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const BoardPostSchema = Schema.Struct({
  id: Schema.String,
  boardId: ThreadId,
  authorThreadId: ThreadId,
  authorTitle: Schema.String,
  authorRole: Schema.Literals(["lead", "worker"]),
  createdAt: Schema.String,
  createdAtMs: Schema.Number,
  kind: BoardPostKind,
  message: Schema.String,
  files: Schema.optional(Schema.Array(Schema.String)),
  toThreadId: Schema.optional(ThreadId),
});

const BoardFileConflictSchema = Schema.Struct({
  file: Schema.String,
  claimedByThreadId: ThreadId,
  claimedByTitle: Schema.String,
  claimedAt: Schema.String,
});

const BoardMemberSchema = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  role: Schema.Literals(["lead", "worker"]),
  muted: Schema.Boolean,
  activeFiles: Schema.Array(Schema.String),
});

const BoardPostTool = Tool.make("board_post", {
  description:
    "Post a note to the shared crew message board outside git. Use `kind: 'claim'` with `files` before editing shared code to catch file collisions; `finding`, `warn`, `patch`, `question`, `done`, or `note` to share discoveries with sibling workers. Set `toThreadId` to message a sibling directly without waiting on the Lead. Returns any file-claim conflicts and unread sibling notes.",
  parameters: Schema.Struct({
    kind: BoardPostKind.annotate({
      description:
        "claim (declare files you are editing), finding (useful discovery), warn (breaking pitfall; alerts active siblings), patch (branch/commit handoff), question, done (releases your file claims), or note.",
    }),
    message: Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(BOARD_MESSAGE_MAX_LENGTH),
    ).annotate({
      description: "Concise plain-text note for your crew.",
    }),
    files: Schema.optional(
      Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty())).check(
        Schema.isMaxLength(BOARD_MAX_FILES_PER_POST),
      ),
    ).annotate({
      description: "Optional repo-relative file paths claimed or referenced by this post.",
    }),
    toThreadId: Schema.optional(ThreadId).annotate({
      description:
        "Optional sibling threadId on this crew board for a direct peer handoff (wakes that sibling without going through the Lead). Omit to broadcast.",
    }),
  }),
  success: Schema.Struct({
    boardId: ThreadId,
    post: BoardPostSchema,
    fileConflicts: Schema.Array(BoardFileConflictSchema),
    deliveredTo: Schema.Array(ThreadId),
    unreadPeerNotes: Schema.Array(BoardPostSchema),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LeadBoardService,
  ],
})
  .annotate(Tool.Title, "Post to the crew board")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileLeadBoardOff);

const BoardReadTool = Tool.make("board_read", {
  description:
    "Read the shared crew message board: crew roster, active file claims, and recent or unread peer posts. Marks returned posts read for this thread. Do not poll in a loop; unread peer notes arrive automatically.",
  parameters: Schema.Struct({
    unreadOnly: Schema.optional(Schema.Boolean).annotate({
      description: "When true, return only unread posts from other crew members.",
    }),
    kind: Schema.optional(BoardPostKind).annotate({
      description: "Optional post kind filter.",
    }),
    sinceMs: Schema.optional(Schema.Number).annotate({
      description: "Optional epoch-ms watermark; returns posts strictly newer than this timestamp.",
    }),
    limit: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ).annotate({
      description: "Maximum posts to return (default 40, max 100).",
    }),
  }),
  success: Schema.Struct({
    boardId: ThreadId,
    muted: Schema.Boolean,
    members: Schema.Array(BoardMemberSchema),
    posts: Schema.Array(BoardPostSchema),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LeadBoardService,
  ],
})
  .annotate(Tool.Title, "Read the crew board")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileLeadBoardOff);

const BoardMuteTool = Tool.make("board_mute", {
  description:
    "Mute or unmute a crew worker on the message board. Muted workers receive no sibling chatter or board pushes; use this to keep an independent reviewer blind to peer discussion.",
  parameters: Schema.Struct({
    threadId: ThreadId.annotate({
      description: "Crew member threadId to mute or unmute (the Lead/parent or the worker itself).",
    }),
    muted: Schema.Boolean.annotate({
      description: "True to isolate from peer notes; false to re-enable board delivery.",
    }),
  }),
  success: Schema.Struct({
    boardId: ThreadId,
    threadId: ThreadId,
    muted: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LeadBoardService,
  ],
})
  .annotate(Tool.Title, "Mute or unmute on the crew board")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileLeadBoardOff);

export const BoardToolkit = Toolkit.make(BoardPostTool, BoardReadTool, BoardMuteTool);
