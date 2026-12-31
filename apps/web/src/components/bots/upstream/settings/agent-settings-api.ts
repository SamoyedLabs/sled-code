import { useEffect, useRef, useState } from "react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { OpenbotAdminRequest } from "@t3tools/contracts/openbotApi";
import type { OpenbotSettingsRequest } from "@t3tools/contracts/openbot-settings";
import type * as Schema from "effect/Schema";
import { useStableCallback } from "../../../../hooks/useStableCallback";
import { useGT } from "gt-react";
export interface AgentSettingsApi {
  agentId: string;
  capabilities: readonly string[];
  canAdmin: (request: OpenbotAdminRequest) => boolean;
  admin: (request: OpenbotAdminRequest) => Promise<unknown>;
  setting: (
    operation: OpenbotSettingsRequest["operation"],
    parameters?: Schema.Json,
  ) => Promise<unknown>;
}
export function useAgentSettingsValue<T>(load: () => Promise<T>, key: string) {
  const gt = useGT();
  const [value, setValue] = useState<T | null>(null),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const generation = useRef(0),
    lock = useRef(false);
  const refresh = useStableCallback(async () => {
    const current = ++generation.current;
    setBusy(true);
    setError(null);
    const settled = await settlePromise(load);
    if (settled._tag === "Success") {
      if (generation.current === current) setValue(settled.value);
    } else if (generation.current === current) {
      const cause = squashAtomCommandFailure(settled);
      setError(cause instanceof Error ? cause.message : gt`The setting could not be read.`);
    }
    if (generation.current === current) setBusy(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read this source page's guarded host setting and discard responses after its page scope is disposed.
  useEffect(() => {
    if (key) void refresh();
    return () => {
      generation.current++;
    };
  }, [key, refresh]);
  const change = async (action: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const settled = await settlePromise(async () => {
      await action();
      await refresh();
    });
    if (settled._tag === "Failure") {
      const cause = squashAtomCommandFailure(settled);
      setError(cause instanceof Error ? cause.message : gt`The setting could not be saved.`);
    }
    lock.current = false;
    setBusy(false);
  };
  return { value, error, busy, refresh, change };
}
