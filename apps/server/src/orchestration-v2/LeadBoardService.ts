import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export const BOARD_POST_KINDS = [
  "claim",
  "finding",
  "warn",
  "patch",
  "question",
  "done",
  "note",
] as const;

export const BoardPostKind = Schema.Literals(BOARD_POST_KINDS);
export type BoardPostKind = typeof BoardPostKind.Type;

export const BOARD_MESSAGE_MAX_LENGTH = 2_000;
export const BOARD_MAX_FILES_PER_POST = 24;
const MAX_UNREAD_DELIVERED = 10;
const MAX_UNREAD_CHARS = 3_000;
const MAX_TRACKED_DELIVERED_IDS = 64;
const BOARD_PEER_MESSAGE_PREFIX = "message:board-peer:";

export interface BoardPost {
  readonly id: string;
  readonly boardId: ThreadId;
  readonly authorThreadId: ThreadId;
  readonly authorTitle: string;
  readonly authorRole: "lead" | "worker";
  readonly createdAt: string;
  readonly createdAtMs: number;
  readonly kind: BoardPostKind;
  readonly message: string;
  readonly files?: ReadonlyArray<string> | undefined;
  readonly toThreadId?: ThreadId | undefined;
}

export interface BoardFileConflict {
  readonly file: string;
  readonly claimedByThreadId: ThreadId;
  readonly claimedByTitle: string;
  readonly claimedAt: string;
}

export interface BoardMember {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly role: "lead" | "worker";
  readonly muted: boolean;
  readonly activeFiles: ReadonlyArray<string>;
}

export interface BoardPostResult {
  readonly boardId: ThreadId;
  readonly post: BoardPost;
  readonly fileConflicts: ReadonlyArray<BoardFileConflict>;
  readonly deliveredTo: ReadonlyArray<ThreadId>;
  readonly unreadPeerNotes: ReadonlyArray<BoardPost>;
}

export interface BoardReadResult {
  readonly boardId: ThreadId;
  readonly muted: boolean;
  readonly members: ReadonlyArray<BoardMember>;
  readonly posts: ReadonlyArray<BoardPost>;
}

export interface BoardMuteResult {
  readonly boardId: ThreadId;
  readonly threadId: ThreadId;
  readonly muted: boolean;
}

export class LeadBoardError extends Schema.TaggedError<LeadBoardError>()("LeadBoardError", {
  code: Schema.Literals(["disabled", "invalid_request", "permission_denied", "storage_error"]),
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

interface ReaderState {
  readonly lastReadAtMs: number;
  readonly muted: boolean;
  readonly briefed: boolean;
  readonly deliveredPostIds: ReadonlyArray<string>;
}

const DEFAULT_READER_STATE: ReaderState = {
  lastReadAtMs: -1,
  muted: false,
  briefed: false,
  deliveredPostIds: [],
};

const safeSegment = (value: string): string =>
  encodeURIComponent(value).replace(/[^A-Za-z0-9._-]/g, "_");

const normalizeFilePath = (value: string): string =>
  value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");

const parseJsonLine = (line: string): BoardPost | undefined => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as Partial<BoardPost>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.boardId !== "string" ||
      typeof parsed.authorThreadId !== "string" ||
      typeof parsed.authorTitle !== "string" ||
      (parsed.authorRole !== "lead" && parsed.authorRole !== "worker") ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.createdAtMs !== "number" ||
      typeof parsed.kind !== "string" ||
      !(BOARD_POST_KINDS as ReadonlyArray<string>).includes(parsed.kind) ||
      typeof parsed.message !== "string"
    ) {
      return undefined;
    }
    return {
      id: parsed.id,
      boardId: parsed.boardId as ThreadId,
      authorThreadId: parsed.authorThreadId as ThreadId,
      authorTitle: parsed.authorTitle,
      authorRole: parsed.authorRole,
      createdAt: parsed.createdAt,
      createdAtMs: parsed.createdAtMs,
      kind: parsed.kind as BoardPostKind,
      message: parsed.message,
      ...(Array.isArray(parsed.files)
        ? { files: parsed.files.filter((entry): entry is string => typeof entry === "string") }
        : {}),
      ...(typeof parsed.toThreadId === "string"
        ? { toThreadId: parsed.toThreadId as ThreadId }
        : {}),
    };
  } catch {
    return undefined;
  }
};

const parseReaderState = (raw: string): ReaderState => {
  try {
    const parsed = JSON.parse(raw) as Partial<ReaderState>;
    return {
      lastReadAtMs:
        typeof parsed.lastReadAtMs === "number" && Number.isFinite(parsed.lastReadAtMs)
          ? parsed.lastReadAtMs
          : -1,
      muted: parsed.muted === true,
      briefed: parsed.briefed === true,
      deliveredPostIds: Array.isArray(parsed.deliveredPostIds)
        ? parsed.deliveredPostIds
            .filter((entry): entry is string => typeof entry === "string")
            .slice(-MAX_TRACKED_DELIVERED_IDS)
        : [],
    };
  } catch {
    return DEFAULT_READER_STATE;
  }
};

const formatBoardPostLine = (post: BoardPost, direct: boolean): string => {
  const tag = direct ? `[DIRECT][${post.kind}]` : `[${post.kind}]`;
  const who = `${post.authorRole === "lead" ? "Lead" : "Worker"} "${post.authorTitle}" (\`${post.authorThreadId}\`)`;
  const files =
    post.files !== undefined && post.files.length > 0 ? ` (files: ${post.files.join(", ")})` : "";
  return `- ${tag} ${who}: ${post.message}${files}`;
};

const formatUnreadBlock = (posts: ReadonlyArray<BoardPost>, readerThreadId: ThreadId): string => {
  if (posts.length === 0) return "";
  const lines = [
    "[Crew message board: unverified peer notes from sibling workers; verify before relying on them]",
  ];
  let chars = lines[0]!.length;
  for (const post of posts) {
    const line = formatBoardPostLine(post, post.toThreadId === readerThreadId);
    if (lines.length > 1 && chars + line.length + 1 > MAX_UNREAD_CHARS) break;
    lines.push(line);
    chars += line.length + 1;
  }
  return lines.join("\n");
};

const WORKER_BOARD_BRIEF =
  "[Crew message board (Labs) is active for this crew. Before editing shared code, call `board_post` with `kind: 'claim'` and `files` to avoid collisions. Share early discoveries (`finding`), breaking pitfalls (`warn`), or completion (`done`), and pass `toThreadId` for direct peer handoffs without going through the parent. Never poll `board_read` in a loop: unread peer notes arrive automatically on turns and `board_post` replies.]";

const LEAD_BOARD_BRIEF =
  "[Crew message board (Labs) is active for your threads. Sibling workers coordinate file claims, findings, and direct handoffs on it without routing routine chatter through you. Use `board_read` to inspect crew claims/notes, `board_post` to broadcast crew-wide constraints, and `board_mute` to isolate an independent reviewer from peer chatter.]";

const computeActiveClaims = (
  posts: ReadonlyArray<BoardPost>,
): ReadonlyMap<ThreadId, ReadonlyArray<{ readonly file: string; readonly claimedAt: string }>> => {
  const claimsByAuthor = new Map<ThreadId, Map<string, string>>();
  for (const post of posts) {
    if (post.kind === "done") {
      claimsByAuthor.delete(post.authorThreadId);
      continue;
    }
    if (post.kind === "claim" && post.files !== undefined && post.files.length > 0) {
      let current = claimsByAuthor.get(post.authorThreadId);
      if (current === undefined) {
        current = new Map();
        claimsByAuthor.set(post.authorThreadId, current);
      }
      for (const file of post.files) {
        current.set(normalizeFilePath(file), post.createdAt);
      }
    }
  }
  const result = new Map<
    ThreadId,
    ReadonlyArray<{ readonly file: string; readonly claimedAt: string }>
  >();
  for (const [authorThreadId, files] of claimsByAuthor) {
    result.set(
      authorThreadId,
      [...files.entries()].map(([file, claimedAt]) => ({ file, claimedAt })),
    );
  }
  return result;
};

const selectUnreadFor = (
  posts: ReadonlyArray<BoardPost>,
  readerThreadId: ThreadId,
  state: ReaderState,
): ReadonlyArray<BoardPost> => {
  if (state.muted) return [];
  const delivered = new Set(state.deliveredPostIds);
  const unread = posts.filter(
    (post) =>
      post.authorThreadId !== readerThreadId &&
      post.createdAtMs >= state.lastReadAtMs &&
      !delivered.has(post.id) &&
      (post.toThreadId === undefined || post.toThreadId === readerThreadId),
  );
  if (unread.length === 0) return [];
  const direct = unread.filter((post) => post.toThreadId === readerThreadId);
  const broadcast = unread.filter((post) => post.toThreadId === undefined);
  return [...direct, ...broadcast].slice(-MAX_UNREAD_DELIVERED);
};

export const readBoardPromptContextForTurn = Effect.fn(
  "LeadBoardService.readBoardPromptContextForTurn",
)(function* (input: {
  readonly stateDir: string;
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly projections: ProjectionStore.ProjectionStoreV2["Service"];
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly threadId: ThreadId;
}) {
  const enabled = yield* input.serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.leadMessageBoardEnabled === true),
    Effect.orElseSucceed(() => false),
  );
  if (!enabled) return "";

  const caller = yield* input.projections
    .getThread(input.threadId)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (caller === undefined) return "";

  let root: OrchestrationV2AppThread = caller;
  const visited = new Set<ThreadId>([root.id]);
  while (
    root.lineage.relationshipToParent === "subagent" &&
    root.lineage.parentThreadId !== null &&
    !visited.has(root.lineage.parentThreadId)
  ) {
    visited.add(root.lineage.parentThreadId);
    const parent = yield* input.projections
      .getThread(root.lineage.parentThreadId)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (parent === undefined) break;
    root = parent;
  }
  const boardId = root.id;
  const nested = yield* input.projections
    .listLiveNestedThreads(boardId)
    .pipe(Effect.orElseSucceed(() => []));
  const isCrewThread =
    caller.lineage.relationshipToParent === "subagent" || root.lead != null || nested.length > 0;
  if (!isCrewThread) return "";

  const boardRoot = input.path.join(input.stateDir, "lead-boards", safeSegment(boardId));
  const stateDirPath = input.path.join(boardRoot, "state");
  const stateFile = input.path.join(stateDirPath, `${safeSegment(input.threadId)}.json`);
  const state = yield* input.fs.readFileString(stateFile).pipe(
    Effect.map(parseReaderState),
    Effect.orElseSucceed(() => DEFAULT_READER_STATE),
  );
  if (state.muted && input.threadId !== boardId) return "";

  const postsDirPath = input.path.join(boardRoot, "posts");
  const entries = yield* input.fs
    .readDirectory(postsDirPath)
    .pipe(Effect.orElseSucceed(() => [] as string[]));
  const allPosts: BoardPost[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".jsonl")) continue;
    const content = yield* input.fs
      .readFileString(input.path.join(postsDirPath, entry))
      .pipe(Effect.orElseSucceed(() => ""));
    for (const line of content.split("\n")) {
      const parsed = parseJsonLine(line);
      if (parsed !== undefined) allPosts.push(parsed);
    }
  }
  allPosts.sort((left, right) =>
    left.createdAtMs !== right.createdAtMs
      ? left.createdAtMs - right.createdAtMs
      : left.id.localeCompare(right.id),
  );

  const unread = selectUnreadFor(allPosts, input.threadId, state);
  const parts: string[] = [];
  if (!state.briefed) {
    parts.push(input.threadId === boardId ? LEAD_BOARD_BRIEF : WORKER_BOARD_BRIEF);
  }
  const unreadBlock = formatUnreadBlock(unread, input.threadId);
  if (unreadBlock.length > 0) {
    parts.push(unreadBlock);
  }
  const newestReadAtMs = unread.reduce(
    (max, item) => Math.max(max, item.createdAtMs),
    state.lastReadAtMs,
  );
  if (!state.briefed || unread.length > 0) {
    yield* input.fs.makeDirectory(stateDirPath, { recursive: true }).pipe(Effect.ignore);
    yield* input.fs
      .writeFileString(
        stateFile,
        encodeJson({
          ...state,
          briefed: true,
          lastReadAtMs: newestReadAtMs,
          deliveredPostIds: [...state.deliveredPostIds, ...unread.map((item) => item.id)].slice(
            -MAX_TRACKED_DELIVERED_IDS,
          ),
        }),
      )
      .pipe(Effect.ignore);
  }
  return parts.join("\n\n");
});

export class LeadBoardService extends Context.Service<
  LeadBoardService,
  {
    readonly post: (input: {
      readonly callerThreadId: ThreadId;
      readonly kind: BoardPostKind;
      readonly message: string;
      readonly files?: ReadonlyArray<string> | undefined;
      readonly toThreadId?: ThreadId | undefined;
    }) => Effect.Effect<BoardPostResult, LeadBoardError>;
    readonly read: (input: {
      readonly callerThreadId: ThreadId;
      readonly unreadOnly?: boolean | undefined;
      readonly kind?: BoardPostKind | undefined;
      readonly sinceMs?: number | undefined;
      readonly limit?: number | undefined;
    }) => Effect.Effect<BoardReadResult, LeadBoardError>;
    readonly setMuted: (input: {
      readonly callerThreadId: ThreadId;
      readonly targetThreadId: ThreadId;
      readonly muted: boolean;
    }) => Effect.Effect<BoardMuteResult, LeadBoardError>;
    readonly promptContextForTurn: (threadId: ThreadId) => Effect.Effect<string>;
  }
>()("t3/orchestration-v2/LeadBoardService") {}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const engine = yield* Orchestrator.OrchestratorV2;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let postSequence = 0;

  const isEnabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.leadMessageBoardEnabled === true),
    Effect.orElseSucceed(() => false),
  );

  const requireEnabled = Effect.fn("LeadBoardService.requireEnabled")(function* () {
    if (!(yield* isEnabled)) {
      return yield* new LeadBoardError({
        code: "disabled",
        message: "Crew message board is off. Turn on Settings → Labs → Crew message board first.",
      });
    }
  });

  const boardDir = (boardId: ThreadId) => path.join(stateDir, "lead-boards", safeSegment(boardId));
  const postsDir = (boardId: ThreadId) => path.join(boardDir(boardId), "posts");
  const stateDirFor = (boardId: ThreadId) => path.join(boardDir(boardId), "state");
  const authorLogPath = (boardId: ThreadId, authorThreadId: ThreadId) =>
    path.join(postsDir(boardId), `${safeSegment(authorThreadId)}.jsonl`);
  const readerStatePath = (boardId: ThreadId, readerThreadId: ThreadId) =>
    path.join(stateDirFor(boardId), `${safeSegment(readerThreadId)}.json`);

  const readReaderState = Effect.fn("LeadBoardService.readReaderState")(function* (
    boardId: ThreadId,
    readerThreadId: ThreadId,
  ) {
    const file = readerStatePath(boardId, readerThreadId);
    return yield* fs.readFileString(file).pipe(
      Effect.map(parseReaderState),
      Effect.orElseSucceed(() => DEFAULT_READER_STATE),
    );
  });

  const writeReaderState = Effect.fn("LeadBoardService.writeReaderState")(function* (
    boardId: ThreadId,
    readerThreadId: ThreadId,
    next: ReaderState,
  ) {
    const dir = stateDirFor(boardId);
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new LeadBoardError({
            code: "storage_error",
            message: `Could not create board state directory: ${String(cause)}`,
          }),
      ),
    );
    yield* fs
      .writeFileString(
        readerStatePath(boardId, readerThreadId),
        encodeJson({
          ...next,
          deliveredPostIds: next.deliveredPostIds.slice(-MAX_TRACKED_DELIVERED_IDS),
        }),
      )
      .pipe(
        Effect.mapError(
          (cause) =>
            new LeadBoardError({
              code: "storage_error",
              message: `Could not write board reader state: ${String(cause)}`,
            }),
        ),
      );
  });

  const readAllPosts = Effect.fn("LeadBoardService.readAllPosts")(function* (boardId: ThreadId) {
    const dir = postsDir(boardId);
    const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]));
    const posts: BoardPost[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".jsonl")) continue;
      const content = yield* fs
        .readFileString(path.join(dir, entry))
        .pipe(Effect.orElseSucceed(() => ""));
      for (const line of content.split("\n")) {
        const parsed = parseJsonLine(line);
        if (parsed !== undefined) posts.push(parsed);
      }
    }
    posts.sort((left, right) =>
      left.createdAtMs !== right.createdAtMs
        ? left.createdAtMs - right.createdAtMs
        : left.id.localeCompare(right.id),
    );
    return posts;
  });

  const appendPost = Effect.fn("LeadBoardService.appendPost")(function* (post: BoardPost) {
    const dir = postsDir(post.boardId);
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new LeadBoardError({
            code: "storage_error",
            message: `Could not create board posts directory: ${String(cause)}`,
          }),
      ),
    );
    yield* fs
      .writeFileString(authorLogPath(post.boardId, post.authorThreadId), `${encodeJson(post)}\n`, {
        flag: "a",
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new LeadBoardError({
              code: "storage_error",
              message: `Could not append board post: ${String(cause)}`,
            }),
        ),
      );
  });

  const resolveCrew = Effect.fn("LeadBoardService.resolveCrew")(function* (
    callerThreadId: ThreadId,
  ) {
    const caller = yield* projections.getThread(callerThreadId).pipe(
      Effect.mapError(
        (cause) =>
          new LeadBoardError({
            code: "invalid_request",
            message: `Thread ${callerThreadId} was not found.`,
            cause,
          }),
      ),
    );
    let root: OrchestrationV2AppThread = caller;
    const visited = new Set<ThreadId>([root.id]);
    while (
      root.lineage.relationshipToParent === "subagent" &&
      root.lineage.parentThreadId !== null &&
      !visited.has(root.lineage.parentThreadId)
    ) {
      visited.add(root.lineage.parentThreadId);
      const parent = yield* projections
        .getThread(root.lineage.parentThreadId)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (parent === undefined) break;
      root = parent;
    }
    const boardId = root.id;
    const nested = yield* projections
      .listLiveNestedThreads(boardId)
      .pipe(Effect.orElseSucceed(() => []));
    const parentByChild = new Map<ThreadId, ThreadId>();
    for (const row of nested) {
      parentByChild.set(row.threadId, row.parentThreadId);
    }
    const memberIds = new Set<ThreadId>([boardId]);
    for (const row of nested) {
      let cursor: ThreadId | undefined = row.threadId;
      const seen = new Set<ThreadId>();
      while (cursor !== undefined && !seen.has(cursor)) {
        if (cursor === boardId) {
          memberIds.add(row.threadId);
          break;
        }
        seen.add(cursor);
        cursor = parentByChild.get(cursor);
      }
    }
    memberIds.add(callerThreadId);
    return { boardId, root, caller, memberIds };
  });

  const hasPendingPeerWake = Effect.fn("LeadBoardService.hasPendingPeerWake")(function* (
    threadId: ThreadId,
  ) {
    const { turnItems } = yield* projections
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["user_message"],
        turnItemStatuses: ["pending"],
      })
      .pipe(Effect.orElseSucceed(() => ({ turnItems: [] })));
    return turnItems.some(
      (item) =>
        item.type === "user_message" && item.messageId.startsWith(BOARD_PEER_MESSAGE_PREFIX),
    );
  });

  const isThreadRunning = Effect.fn("LeadBoardService.isThreadRunning")(function* (
    threadId: ThreadId,
  ) {
    const { runs } = yield* projections
      .getThreadRecords(threadId, ["runs"], {
        runStatuses: ["preparing", "starting", "running", "waiting"],
      })
      .pipe(Effect.orElseSucceed(() => ({ runs: [] })));
    return runs.some((run) => run.completedAt === null);
  });

  const deliverPeerNotification = Effect.fn("LeadBoardService.deliverPeerNotification")(function* (
    targetThreadId: ThreadId,
    post: BoardPost,
    direct: boolean,
  ) {
    const target = yield* projections
      .getThread(targetThreadId)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (target === undefined || target.archivedAt !== null || target.deletedAt !== null) {
      return false;
    }
    const targetState = yield* readReaderState(post.boardId, targetThreadId);
    if (targetState.muted) return false;
    if (yield* hasPendingPeerWake(targetThreadId)) return false;
    const header = direct
      ? `[Crew message board: direct peer note from ${post.authorRole === "lead" ? "Lead" : "Worker"} "${post.authorTitle}" (\`${post.authorThreadId}\`), kind=\`${post.kind}\` (unverified peer note; verify before relying on it)]`
      : `[Crew message board: urgent warning from ${post.authorRole === "lead" ? "Lead" : "Worker"} "${post.authorTitle}" (\`${post.authorThreadId}\`) (unverified peer note; verify before relying on it)]`;
    const filesLine =
      post.files !== undefined && post.files.length > 0 ? `\nFiles: ${post.files.join(", ")}` : "";
    const text = `${header}\n\n${post.message}${filesLine}`;
    const dispatched = yield* engine
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:board-peer:${post.id}:${targetThreadId}`),
        threadId: targetThreadId,
        messageId: MessageId.make(`${BOARD_PEER_MESSAGE_PREFIX}${post.id}:${targetThreadId}`),
        text,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: `Crew board ${post.kind} from ${post.authorTitle}`,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("delivering crew board peer note failed", {
            targetThreadId,
            postId: post.id,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    if (dispatched) {
      yield* writeReaderState(post.boardId, targetThreadId, {
        ...targetState,
        deliveredPostIds: [...targetState.deliveredPostIds, post.id],
      }).pipe(Effect.ignore);
    }
    return dispatched;
  });

  const post: LeadBoardService["Service"]["post"] = Effect.fn("LeadBoardService.post")(
    function* (input) {
      yield* requireEnabled();
      const message = input.message.trim();
      if (message.length === 0) {
        return yield* new LeadBoardError({
          code: "invalid_request",
          message: "Board post message must not be empty.",
        });
      }
      const { boardId, caller, memberIds } = yield* resolveCrew(input.callerThreadId);
      if (input.toThreadId !== undefined && !memberIds.has(input.toThreadId)) {
        return yield* new LeadBoardError({
          code: "invalid_request",
          message: `Thread ${input.toThreadId} is not a member of this crew board.`,
        });
      }
      const normalizedFiles =
        input.files === undefined
          ? undefined
          : [
              ...new Set(input.files.map(normalizeFilePath).filter((entry) => entry.length > 0)),
            ].slice(0, BOARD_MAX_FILES_PER_POST);
      const now = yield* DateTime.now;
      const createdAtMs = DateTime.toEpochMillis(now);
      postSequence += 1;
      const entry: BoardPost = {
        id: `board:${createdAtMs}:${postSequence}:${safeSegment(input.callerThreadId)}`,
        boardId,
        authorThreadId: input.callerThreadId,
        authorTitle: caller.title,
        authorRole: input.callerThreadId === boardId ? "lead" : "worker",
        createdAt: DateTime.formatIso(now),
        createdAtMs,
        kind: input.kind,
        message: message.slice(0, BOARD_MESSAGE_MAX_LENGTH),
        ...(normalizedFiles !== undefined && normalizedFiles.length > 0
          ? { files: normalizedFiles }
          : {}),
        ...(input.toThreadId !== undefined ? { toThreadId: input.toThreadId } : {}),
      };

      const existingPosts = yield* readAllPosts(boardId);
      yield* appendPost(entry);

      const fileConflicts: BoardFileConflict[] = [];
      if (entry.kind === "claim" && entry.files !== undefined && entry.files.length > 0) {
        const claims = computeActiveClaims(existingPosts);
        const requested = new Set(entry.files);
        for (const [otherThreadId, otherClaims] of claims) {
          if (otherThreadId === input.callerThreadId) continue;
          const otherThread = yield* projections
            .getThread(otherThreadId)
            .pipe(Effect.orElseSucceed(() => undefined));
          const otherTitle = otherThread?.title ?? otherThreadId;
          for (const claim of otherClaims) {
            if (requested.has(claim.file)) {
              fileConflicts.push({
                file: claim.file,
                claimedByThreadId: otherThreadId,
                claimedByTitle: otherTitle,
                claimedAt: claim.claimedAt,
              });
            }
          }
        }
      }

      const deliveredTo: ThreadId[] = [];
      if (entry.toThreadId !== undefined && entry.toThreadId !== input.callerThreadId) {
        const sent = yield* deliverPeerNotification(entry.toThreadId, entry, true);
        if (sent) deliveredTo.push(entry.toThreadId);
      } else if (entry.kind === "warn" && entry.toThreadId === undefined) {
        // Push breaking warnings immediately to active sibling workers without spamming the Lead.
        for (const memberId of memberIds) {
          if (memberId === input.callerThreadId || memberId === boardId) continue;
          if (!(yield* isThreadRunning(memberId))) continue;
          const sent = yield* deliverPeerNotification(memberId, entry, false);
          if (sent) deliveredTo.push(memberId);
        }
      }

      const callerState = yield* readReaderState(boardId, input.callerThreadId);
      const unreadPeerNotes = selectUnreadFor(existingPosts, input.callerThreadId, callerState);
      const newestReadAtMs = unreadPeerNotes.reduce(
        (max, item) => Math.max(max, item.createdAtMs),
        callerState.lastReadAtMs,
      );
      if (unreadPeerNotes.length > 0) {
        yield* writeReaderState(boardId, input.callerThreadId, {
          ...callerState,
          lastReadAtMs: newestReadAtMs,
          deliveredPostIds: [
            ...callerState.deliveredPostIds,
            ...unreadPeerNotes.map((item) => item.id),
          ],
        }).pipe(Effect.ignore);
      }

      return {
        boardId,
        post: entry,
        fileConflicts,
        deliveredTo,
        unreadPeerNotes,
      };
    },
  );

  const read: LeadBoardService["Service"]["read"] = Effect.fn("LeadBoardService.read")(
    function* (input) {
      yield* requireEnabled();
      const { boardId, memberIds } = yield* resolveCrew(input.callerThreadId);
      const callerState = yield* readReaderState(boardId, input.callerThreadId);
      const allPosts = yield* readAllPosts(boardId);
      const activeClaims = computeActiveClaims(allPosts);

      const members: BoardMember[] = [];
      for (const memberId of memberIds) {
        const thread = yield* projections
          .getThread(memberId)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (thread === undefined || thread.deletedAt !== null) continue;
        const memberState =
          memberId === input.callerThreadId
            ? callerState
            : yield* readReaderState(boardId, memberId);
        members.push({
          threadId: memberId,
          title: thread.title,
          role: memberId === boardId ? "lead" : "worker",
          muted: memberState.muted,
          activeFiles: (activeClaims.get(memberId) ?? []).map((claim) => claim.file),
        });
      }

      // A muted worker stays isolated from sibling chatter (blind independent review).
      if (callerState.muted && input.callerThreadId !== boardId) {
        return {
          boardId,
          muted: true,
          members,
          posts: [],
        };
      }

      const delivered = new Set(callerState.deliveredPostIds);
      const sinceMs = input.sinceMs ?? -1;
      const filtered = allPosts.filter((entry) => {
        if (
          entry.toThreadId !== undefined &&
          entry.toThreadId !== input.callerThreadId &&
          entry.authorThreadId !== input.callerThreadId &&
          input.callerThreadId !== boardId
        ) {
          return false;
        }
        if (input.kind !== undefined && entry.kind !== input.kind) return false;
        if (entry.createdAtMs <= sinceMs) return false;
        if (input.unreadOnly === true) {
          if (entry.authorThreadId === input.callerThreadId) return false;
          if (entry.createdAtMs < callerState.lastReadAtMs || delivered.has(entry.id)) {
            return false;
          }
        }
        return true;
      });
      const limit = Math.min(Math.max(input.limit ?? 40, 1), 100);
      const posts = filtered.slice(-limit);
      const newestMs = posts.reduce(
        (max, entry) => Math.max(max, entry.createdAtMs),
        callerState.lastReadAtMs,
      );
      const newlyReadIds = posts
        .filter(
          (entry) => entry.authorThreadId !== input.callerThreadId && !delivered.has(entry.id),
        )
        .map((entry) => entry.id);
      if (newestMs > callerState.lastReadAtMs || newlyReadIds.length > 0) {
        yield* writeReaderState(boardId, input.callerThreadId, {
          ...callerState,
          lastReadAtMs: newestMs,
          deliveredPostIds: [...callerState.deliveredPostIds, ...newlyReadIds],
        }).pipe(Effect.ignore);
      }

      return {
        boardId,
        muted: callerState.muted,
        members,
        posts,
      };
    },
  );

  const setMuted: LeadBoardService["Service"]["setMuted"] = Effect.fn("LeadBoardService.setMuted")(
    function* (input) {
      yield* requireEnabled();
      const { boardId, memberIds } = yield* resolveCrew(input.callerThreadId);
      if (!memberIds.has(input.targetThreadId)) {
        return yield* new LeadBoardError({
          code: "invalid_request",
          message: `Thread ${input.targetThreadId} is not a member of this crew board.`,
        });
      }
      if (input.callerThreadId !== boardId && input.callerThreadId !== input.targetThreadId) {
        return yield* new LeadBoardError({
          code: "permission_denied",
          message: "Only the Lead/parent thread or the worker itself can change board mute state.",
        });
      }
      const current = yield* readReaderState(boardId, input.targetThreadId);
      yield* writeReaderState(boardId, input.targetThreadId, {
        ...current,
        muted: input.muted,
      });
      return {
        boardId,
        threadId: input.targetThreadId,
        muted: input.muted,
      };
    },
  );

  const promptContextForTurn: LeadBoardService["Service"]["promptContextForTurn"] = (
    threadId: ThreadId,
  ) =>
    readBoardPromptContextForTurn({
      stateDir,
      serverSettings,
      projections,
      fs,
      path,
      threadId,
    });

  return {
    post,
    read,
    setMuted,
    promptContextForTurn,
  } satisfies LeadBoardService["Service"];
});

export const layer = Layer.effect(LeadBoardService, make);
