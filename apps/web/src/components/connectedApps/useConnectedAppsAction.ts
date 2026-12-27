import { connectedAppsFailureMessage } from "@t3tools/client-runtime/connected-apps";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ConnectedAppsOpenResult, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { reserveTab } from "../../localApi";

/** Keys and sign-in links pass through these commands; keep them out of the console. */
export const QUIET = { reportFailure: false, reportDefect: false } as const;

export function useConnectedAppsAction(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const openInBrowser = useOpenInSystemBrowser(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** The answer, or null after a failure, which `error` then describes. */
  const run = async <A>(action: () => Promise<AtomCommandResult<A, unknown>>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result._tag === "Success") return { value: result.value };
    if (!isAtomCommandInterrupted(result)) {
      setError(connectedAppsFailureMessage(squashAtomCommandFailure(result), m));
    }
    return null;
  };

  /** Opens the page an action answers with. Call it from the click itself. */
  const runAndOpen = async (
    action: () => Promise<AtomCommandResult<ConnectedAppsOpenResult, unknown>>,
  ) => {
    const tab = reserveTab();
    const link = await run(action);
    try {
      if (link !== null) await openInBrowser(link.value.url, tab);
      else tab?.close();
      return link !== null;
    } catch (cause) {
      tab?.close();
      setError(cause instanceof Error ? cause.message : gt`Unable to open link.`);
      return false;
    }
  };

  return { busy, error, run, runAndOpen };
}
