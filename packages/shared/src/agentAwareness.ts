import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import * as DateTime from "effect/DateTime";

import { clipMiddle } from "./liveActivityCard.ts";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
  monitorHoldsWakeCompletion,
} from "./orchestrationV2PendingBackgroundWork.ts";

export type AgentAwarenessPhase =
  | "starting"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"
  | "stale";

export interface SubagentRequestAwareness {
  /** Stable for one wait, so each wait alerts once. */
  readonly requestId: string;
  /** The child's own update time, which moves whenever its request changes. */
  readonly updatedAt: DateTime.Utc;
  /** A card only the user can answer, rather than an approval. */
  readonly waitsForInput?: boolean;
}

/**
 * Turn items that can start or end a subagent's user-only wait: its secret or link card,
 * or a user message that moves past a link card. Filters that drop subagent transcript
 * updates must keep these, or the parent's "Input needed" never appears or never clears.
 */
export const turnItemCanChangeUserWait = (item: { readonly type: string }) =>
  item.type === "secret_request" || item.type === "link_request" || item.type === "user_message";

/**
 * A link card still asks the user after the run that posted it ends. So does a background agent
 * that waits for an approval.
 */
export function requestOutlivesRun(
  thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "runningSubagentCount">,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (request === null) return false;
  return (
    request.userOnly === true ||
    (request.kind !== "user_input" && (thread.runningSubagentCount ?? 0) > 0)
  );
}

/**
 * What a T3 subagent or side chat waits on the user for, keyed so each wait alerts once. The
 * coordinator answers child questions, but not user-only cards. A wait only the user can end
 * has no card and outlives the run, so it skips the live-run gate; it is all a side chat sends.
 */
export function subagentUserWait(
  thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "creationSource"
    | "lineage"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "runningSubagentCount"
  >,
): { readonly id: string; readonly waitsForInput: boolean } | null {
  const subagent =
    thread.lineage.relationshipToParent === "subagent" && !isProviderNativeSubagentThread(thread);
  if (!subagent && thread.lineage.sideChat !== true) return null;
  const request = thread.pendingRuntimeRequest;
  if (
    subagent &&
    request !== null &&
    request.kind !== "auth_refresh" &&
    (request.kind !== "user_input" || request.userOnly === true) &&
    // The activity run stays set when a follow-up is queued behind a blocked run.
    (thread.activityRunStatus != null || requestOutlivesRun(thread))
  ) {
    return { id: request.id, waitsForInput: request.kind === "user_input" };
  }
  const task = userActionTaskWait(thread);
  return task === null ? null : { id: task.id, waitsForInput: true };
}

/** The background task a thread waits on the user to act for, and what the agent called it. */
export function userActionTaskWait(
  thread: Pick<OrchestrationV2ThreadShell, "pendingBackgroundTasks">,
): { readonly id: string; readonly description: string | undefined } | null {
  // The newest mark wins, ties by task id, so roster order never changes the wait. The mark time
  // is in the id so a re-mark alerts again; undated marks keep their older id.
  let task: {
    readonly taskId: string;
    readonly at: string;
    readonly description: string | undefined;
  } | null = null;
  for (const candidate of thread.pendingBackgroundTasks ?? []) {
    if (candidate.needsUserAction !== true) continue;
    const at = candidate.needsUserActionAt ?? "";
    if (task === null || at > task.at || (at === task.at && candidate.taskId > task.taskId)) {
      task = { taskId: candidate.taskId, at, description: candidate.description };
    }
  }
  if (task === null) return null;
  return {
    id: task.at === "" ? `background:${task.taskId}` : `background:${task.taskId}@${task.at}`,
    description: task.description,
  };
}

/** What a subagent asks its coordinator. A question it doesn't wait for outlives the run. */
export function subagentQuestion(
  thread: Pick<
    OrchestrationV2ThreadShell,
    "activityRunStatus" | "creationSource" | "lineage" | "pendingRuntimeRequest"
  >,
): OrchestrationV2ThreadShell["pendingRuntimeRequest"] {
  const request = thread.pendingRuntimeRequest;
  return thread.lineage.relationshipToParent === "subagent" &&
    !isProviderNativeSubagentThread(thread) &&
    request?.kind === "user_input" &&
    (thread.activityRunStatus != null || request.blocking === false)
    ? request
    : null;
}

/**
 * Whether a lead can still answer what its thread asked at `askedAt`. It is told to leave open
 * what only the user can decide, so the end of a turn after the question makes it the user's.
 */
export const leadMayAnswer = (
  lead: Pick<OrchestrationV2ThreadShell, "activityRunStatus" | "latestRunCompletedAt" | "status">,
  askedAt: DateTime.Utc,
): boolean =>
  lead.activityRunStatus != null ||
  lead.status === "queued" ||
  lead.latestRunCompletedAt == null ||
  DateTime.isLessThan(lead.latestRunCompletedAt, askedAt);

export interface AgentAwarenessState {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId;
  readonly projectTitle: string;
  readonly projectIcon?: Project["projectIcon"];
  readonly threadTitle: string;
  readonly phase: AgentAwarenessPhase;
  readonly headline: string;
  readonly detail?: string;
  readonly modelTitle: string;
  readonly updatedAt: string;
  readonly deepLink: string;
}

export function buildAgentAwarenessDeepLink(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}): string {
  return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
}

export interface ProjectThreadAwarenessV2Input {
  readonly environmentId: EnvironmentId;
  readonly project: Pick<Project, "title" | "projectIcon">;
  readonly thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "delegatedFrom"
    | "id"
    | "lineage"
    | "latestRunBackgroundWake"
    | "latestRunQuiet"
    | "latestRunStopRequested"
    | "modelSelection"
    | "pendingBackgroundTasks"
    | "pendingRuntimeRequest"
    | "projectId"
    | "settledOverride"
    | "status"
    | "title"
    | "updatedAt"
  >;
  /** What a live subagent below this thread is waiting on the user for. */
  readonly pendingSubagentRequest?: SubagentRequestAwareness | null;
}

export function projectThreadAwarenessV2(
  input: ProjectThreadAwarenessV2Input,
): AgentAwarenessState | null {
  const { environmentId, project, thread } = input;
  const sideChat = thread.lineage.sideChat === true;
  if (!sideChat && !isListedThreadLineage(thread.lineage)) return null;
  const subagentRequest = input.pendingSubagentRequest ?? null;
  const phase = resolveThreadAwarenessPhaseV2(thread, subagentRequest);
  if (phase === null) {
    return null;
  }
  // A side chat only announces its result; its waits reach the user through its parent.
  if (sideChat && phase !== "completed" && phase !== "failed") return null;
  // A stopped run, or a scheduled check that said nothing, has no result to announce.
  if (
    phase === "completed" &&
    (thread.latestRunStopRequested === true || thread.latestRunQuiet === true)
  ) {
    return null;
  }
  // Like a local subagent's, a linked environment's task outcome reaches the user through its parent.
  if (thread.delegatedFrom != null && (phase === "completed" || phase === "failed")) {
    return null;
  }
  // Resolve the phase first so live or waiting work stays visible after settlement.
  const runStatus = thread.activityRunStatus ?? thread.status;
  if (
    thread.settledOverride === "settled" &&
    (phase === "completed" ||
      phase === "failed" ||
      (phase === "running" && runStatus === "completed")) &&
    !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  ) {
    return null;
  }
  const detail =
    phase === "completed"
      ? "Review the completed task."
      : phase === "failed"
        ? "The agent run failed."
        : undefined;
  return {
    environmentId,
    threadId: thread.id,
    projectId: thread.projectId,
    projectTitle: project.title,
    ...(project.projectIcon ? { projectIcon: project.projectIcon } : {}),
    threadTitle: thread.title,
    phase,
    headline: headlineForPhase(phase),
    ...(detail === undefined ? {} : { detail }),
    modelTitle: thread.modelSelection.model,
    // A child's request leaves the parent's own timestamp alone. Alerts are
    // keyed by phase and time, so a second wait needs the child's time.
    updatedAt: DateTime.formatIso(
      subagentRequest === null
        ? thread.updatedAt
        : DateTime.max(thread.updatedAt, subagentRequest.updatedAt),
    ),
    deepLink: buildAgentAwarenessDeepLink({ environmentId, threadId: thread.id }),
  };
}

function resolveThreadAwarenessPhaseV2(
  thread: ProjectThreadAwarenessV2Input["thread"],
  subagentRequest: SubagentRequestAwareness | null,
): AgentAwarenessPhase | null {
  if (thread.pendingRuntimeRequest?.kind === "user_input") return "waiting_for_input";
  if (
    thread.pendingRuntimeRequest !== null &&
    thread.pendingRuntimeRequest.kind !== "auth_refresh"
  ) {
    return "waiting_for_approval";
  }
  if (backgroundWorkNeedsUserAction(thread.pendingBackgroundTasks ?? [])) {
    return "waiting_for_input";
  }
  // The parent can finish its own turn while a delegated child keeps working,
  // so a child's request outranks the parent's run status.
  if (subagentRequest !== null) {
    return subagentRequest.waitsForInput === true ? "waiting_for_input" : "waiting_for_approval";
  }
  switch (thread.activityRunStatus ?? thread.status) {
    case "preparing":
    case "starting":
      return "starting";
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []) ||
        monitorHoldsWakeCompletion(thread)
        ? "running"
        : "completed";
    case "failed":
      return "failed";
    case "idle":
    case "queued":
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return null;
  }
}

function headlineForPhase(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "starting":
      return "Starting agent";
    case "running":
      return "Agent is working";
    case "waiting_for_approval":
      return "Approval needed";
    case "waiting_for_input":
      return "Waiting for input";
    case "completed":
      return "Agent finished";
    case "failed":
      return "Agent failed";
    case "stale":
      return "Update delayed";
  }
}

const AGENT_ALERT_TEXT_MAX_LENGTH = 300;

/** Markdown as one plain line, since notifications show markup and line breaks literally. */
export function agentAlertText(markdown: string): string | undefined {
  const text = markdown
    .replace(/^\s*(?:```|~~~).*$/gm, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length === 0) return undefined;
  if (text.length <= AGENT_ALERT_TEXT_MAX_LENGTH) return text;
  return `${text.slice(0, AGENT_ALERT_TEXT_MAX_LENGTH - 1).trimEnd()}…`;
}

// A command keeps every character. Read as Markdown, `**` and backticks would vanish from it.
function approvalSubject(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>,
): string | undefined {
  if (item.requestKind !== "command" || item.prompt == null) {
    return agentAlertText(item.prompt ?? item.reason ?? item.appName ?? "");
  }
  const command = item.prompt.replace(/\s+/g, " ").trim();
  return command === "" ? undefined : clipMiddle(command, AGENT_ALERT_TEXT_MAX_LENGTH);
}

// What the secret is for stays in the app: anyone near a locked phone can read its screen.
const asksForSeveral = (
  item: Extract<OrchestrationV2TurnItem, { readonly type: "secret_request" }>,
) => (item.fields?.length ?? 0) > 1;

const APPROVAL_LABELS = {
  command: "Run",
  "file-read": "Read",
  "file-change": "Edit",
  "mcp-elicitation": "Allow",
  permission: "Allow",
} as const;

/** What a notification says about the turn item an agent is waiting on or ended with. */
export function describeAgentAlertItem(item: OrchestrationV2TurnItem): string | undefined {
  switch (item.type) {
    case "user_input_request": {
      const [first, ...rest] = item.questions;
      if (first === undefined) return undefined;
      const choices = first.options.map((option) => option.label).join(" / ");
      return agentAlertText(
        [
          first.question,
          ...(choices === "" ? [] : [`(${choices})`]),
          ...(rest.length === 0 ? [] : [`+${rest.length} more`]),
        ].join(" "),
      );
    }
    case "approval_request": {
      const subject = approvalSubject(item);
      return subject === undefined ? undefined : `${APPROVAL_LABELS[item.requestKind]}: ${subject}`;
    }
    case "secret_request":
      return asksForSeveral(item) ? "Requesting secrets" : "Requesting a secret";
    case "link_request":
      return agentAlertText(item.reason);
    case "assistant_message":
      return agentAlertText(item.text);
    case "proposed_plan": {
      const plan = agentAlertText(item.markdown);
      return plan === undefined ? undefined : `Plan to review: ${plan}`;
    }
    case "error":
      return agentAlertText(item.failure.message);
    default:
      return undefined;
  }
}

export interface AgentAlertRequest {
  readonly subject?: string;
  readonly requestKind?: string;
  readonly choices?: ReadonlyArray<string>;
}

/** What a request asks for, in parts, for a card that words and lays it out itself. */
export function describeAgentAlertRequest(item: OrchestrationV2TurnItem): AgentAlertRequest {
  if (item.type === "approval_request") {
    const subject = approvalSubject(item);
    return { requestKind: item.requestKind, ...(subject === undefined ? {} : { subject }) };
  }
  if (item.type === "secret_request") {
    return { requestKind: asksForSeveral(item) ? "secrets" : "secret" };
  }
  if (item.type !== "user_input_request") return {};
  const [question, ...rest] = item.questions;
  if (question === undefined) return {};
  const subject = agentAlertText(question.question);
  // Several questions, or one with several answers, need more than a tap.
  const choices =
    rest.length === 0 && question.multiSelect !== true
      ? question.options.map((option) => option.label)
      : [];
  return {
    ...(subject === undefined ? {} : { subject }),
    ...(choices.length === 0 ? {} : { choices }),
  };
}

export interface BotNotificationTarget {
  readonly kind: "bot";
  readonly environmentId: string;
  readonly hostId: string;
  readonly agentId: string;
  readonly taskId?: string | undefined;
  readonly channelId?: string | undefined;
  readonly routineId?: string | undefined;
  readonly routineRunId?: string | undefined;
}

export function botNotificationDeepLink(target: BotNotificationTarget): string | null {
  if (
    (target.taskId !== undefined && target.routineId !== undefined) ||
    (target.routineRunId !== undefined && target.routineId === undefined)
  )
    return null;
  const ids = [target.environmentId, target.hostId, target.agentId];
  if (target.taskId !== undefined) ids.push(target.taskId);
  if (target.channelId !== undefined) ids.push(target.channelId);
  if (target.routineId !== undefined) ids.push(target.routineId);
  if (target.routineRunId !== undefined) ids.push(target.routineRunId);
  if (ids.some((id) => id.length === 0 || id.length > 512)) return null;
  try {
    return `/bots/${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.hostId)}/${encodeURIComponent(target.agentId)}${target.taskId === undefined ? "" : `/tasks/${encodeURIComponent(target.taskId)}`}${target.routineId === undefined ? "" : `/routines/${encodeURIComponent(target.routineId)}${target.routineRunId === undefined ? "" : `/runs/${encodeURIComponent(target.routineRunId)}`}`}${target.channelId === undefined ? "" : `/channels/${encodeURIComponent(target.channelId)}`}`;
  } catch {
    return null;
  }
}

export function parseBotNotificationDeepLink(value: string): BotNotificationTarget | null {
  if (value.trim() !== value || value.includes("?") || value.includes("#")) return null;
  const match =
    /^\/bots\/([^/]+)\/([^/]+)\/([^/]+)(?:\/tasks\/([^/]+))?(?:\/routines\/([^/]+)(?:\/runs\/([^/]+))?)?(?:\/channels\/([^/]+))?$/.exec(
      value,
    );
  if (!match) return null;
  try {
    const target: BotNotificationTarget = {
      kind: "bot",
      environmentId: decodeURIComponent(match[1] ?? ""),
      hostId: decodeURIComponent(match[2] ?? ""),
      agentId: decodeURIComponent(match[3] ?? ""),
      ...(match[4] === undefined ? {} : { taskId: decodeURIComponent(match[4]) }),
      ...(match[5] === undefined ? {} : { routineId: decodeURIComponent(match[5]) }),
      ...(match[6] === undefined ? {} : { routineRunId: decodeURIComponent(match[6]) }),
      ...(match[7] === undefined ? {} : { channelId: decodeURIComponent(match[7]) }),
    };
    return botNotificationDeepLink(target) === null ? null : target;
  } catch {
    return null;
  }
}
