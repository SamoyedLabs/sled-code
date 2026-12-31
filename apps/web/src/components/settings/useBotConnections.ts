import { useRef, useState } from "react";
import {
  EMPTY_BOT_CONNECTIONS,
  botConnectionResult,
  type BotConnectionState,
  type BotConnectionExecute,
} from "@t3tools/client-runtime/openbot/presentation";
import type { OpenbotAdminRequest } from "@t3tools/contracts/openbotApi";
import { useGT } from "gt-react";
export function useBotConnections(execute: BotConnectionExecute) {
  const gt = useGT();
  const [state, setState] = useState<BotConnectionState>(EMPTY_BOT_CONNECTIONS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(state);
  const running = useRef<Promise<unknown> | null>(null);
  const publish = (next: BotConnectionState) => {
    latest.current = next;
    setState(next);
  };
  const execution = async (requests: readonly OpenbotAdminRequest[]) => {
    setBusy(true);
    setError(null);
    let next: BotConnectionState = { ...latest.current, notice: null };
    publish(next);
    let success = true;
    for (const request of requests) {
      const result = await execute(request).catch(
        (): Awaited<ReturnType<BotConnectionExecute>> => ({
          ok: false,
          error: gt`Could not update this connection. Refresh and try again.`,
        }),
      );
      if (!result.ok) {
        setError(result.error);
        success = false;
        break;
      }
      const projected = botConnectionResult(next, request, result.value);
      if (!projected) {
        setError(
          gt`This engine returned unsupported connection settings. Refresh before changing them.`,
        );
        success = false;
        break;
      }
      next = projected;
      publish(next);
    }
    setBusy(false);
    return success;
  };
  /** Runs a step someone asked for, after any step already under way. */
  const run = async (requests: readonly OpenbotAdminRequest[]): Promise<boolean> => {
    while (running.current) await running.current;
    const step = execution(requests).finally(() => {
      running.current = null;
    });
    running.current = step;
    return step;
  };
  /** Rereads in the background: leaves the buttons and the last error as they are. */
  const poll = async (request: OpenbotAdminRequest) => {
    if (running.current) return;
    const result = await execute(request).catch(() => null);
    if (running.current || !result?.ok) return;
    const projected = botConnectionResult(latest.current, request, result.value);
    if (projected) publish(projected);
  };
  return {
    state,
    busy,
    error,
    run,
    poll,
    setError,
    clearSkills: () => publish({ ...latest.current, skills: null }),
    clearFeedback: () => {
      setError(null);
      publish({ ...latest.current, notice: null });
    },
  };
}

export type BotConnectionPanelProps = {
  controller: ReturnType<typeof useBotConnections>;
  allowed: boolean;
};
