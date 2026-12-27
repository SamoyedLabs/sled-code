import { connectedAppsFailureMessage } from "@t3tools/client-runtime/connected-apps";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";

import { m } from "../../i18n/messages.ts";

/** Keys and sign-in links pass through these commands; keep them out of the console. */
export const QUIET = { reportFailure: false, reportDefect: false } as const;

export function useConnectedAppsAction() {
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

  return { busy, error, run };
}
