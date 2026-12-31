import type { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { RelayAgentStep } from "@t3tools/contracts/relay";
import {
  advanceAgentStep,
  type AgentStepKind,
  agentStepKind,
  type AgentStepProgress,
  NO_AGENT_STEP,
  settleAgentStep,
} from "@t3tools/shared/agentStep";

interface RunSteps {
  readonly runId: RunId;
  progress: AgentStepProgress;
  /** Every action already counted, and how much of its command was known by then. */
  readonly actions: Map<
    TurnItemId,
    { readonly kind: AgentStepKind | null; readonly known: number }
  >;
  readonly shown: Map<AgentStepKind, number>;
  step: RelayAgentStep | null;
  previousStep: RelayAgentStep | null;
}

const newRun = (runId: RunId): RunSteps => ({
  runId,
  progress: NO_AGENT_STEP,
  actions: new Map(),
  shown: new Map(),
  step: null,
  previousStep: null,
});

const commandLength = (item: OrchestrationV2TurnItem) =>
  item.type === "command_execution" ? item.input.length : 0;

/** Turns each thread's actions into the step a Live Activity shows. Feed it events in order. */
export function makeAgentStepTracker() {
  const runs = new Map<ThreadId, RunSteps>();

  const apply = (run: RunSteps, progress: AgentStepProgress): boolean => {
    const { shown } = progress;
    const changed = shown !== null && shown !== run.progress.shown;
    run.progress = progress;
    if (!changed) return false;
    const times = run.shown.get(shown) ?? 0;
    run.shown.set(shown, times + 1);
    run.previousStep = run.step;
    run.step = { kind: shown, ...(times % 2 === 1 ? { repeat: true } : {}) };
    return true;
  };

  /** Whether the thread's step changed. */
  const observe = (event: OrchestrationV2DomainEvent, now: number): boolean => {
    const { threadId } = event;
    const run = runs.get(threadId);
    switch (event.type) {
      case "thread.deleted":
      case "thread.archived":
        runs.delete(threadId);
        return false;
      case "run.created":
      case "run.updated": {
        const { id, status, completedAt } = event.payload;
        if (status === "starting" || status === "running") {
          if (run?.runId !== id) runs.set(threadId, newRun(id));
          return false;
        }
        if (run?.runId !== id || completedAt === null) return false;
        run.actions.clear();
        // Only background work can keep the thread going now, and that is a wait.
        return apply(run, { ...NO_AGENT_STEP, shown: "wait", shownAt: now });
      }
      case "turn-item.updated": {
        const item = event.payload;
        if (item.runId === null) return false;
        const current = run ?? newRun(item.runId);
        if (run === undefined) runs.set(threadId, current);
        if (current.runId !== item.runId) return false;
        const known = commandLength(item);
        const counted = current.actions.get(item.id);
        // An action keeps updating while it runs. Only a command can still turn out to be
        // something else, when a provider announces it before its text.
        if (counted?.known === known) return false;
        const kind = agentStepKind(item);
        current.actions.set(item.id, { kind, known });
        if (counted?.kind === kind) return false;
        return apply(current, advanceAgentStep(current.progress, kind, now));
      }
      default:
        return false;
    }
  };

  return {
    observe,
    /** When the thread's next step is due if nothing else happens. */
    dueAt: (threadId: ThreadId) => runs.get(threadId)?.progress.upcoming[0]?.at ?? null,
    /** Shows a step that has become due. Whether the thread's step changed. */
    settle: (threadId: ThreadId, now: number): boolean => {
      const run = runs.get(threadId);
      return run !== undefined && apply(run, settleAgentStep(run.progress, now));
    },
    read: (
      threadId: ThreadId,
    ): { readonly step?: RelayAgentStep; readonly previousStep?: RelayAgentStep } => {
      const run = runs.get(threadId);
      return {
        ...(run?.step ? { step: run.step } : {}),
        ...(run?.previousStep ? { previousStep: run.previousStep } : {}),
      };
    },
  };
}
