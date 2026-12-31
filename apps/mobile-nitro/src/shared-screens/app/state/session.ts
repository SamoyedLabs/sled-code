import { useAtomValue } from "@effect/atom-react";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type { AuthEnvironmentScope, AuthSessionState } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { appAtomRegistry } from "../../../state/registry.ts";
import { environmentSession, sessionHasScope } from "../../../state/server.ts";

export {
  environmentSession,
  readEnvironmentScope,
  sessionHasScope,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../../state/server.ts";

const NO_SESSION_ATOM = Atom.make(AsyncResult.initial<AuthSessionState>());
const NO_CONNECTION_ATOM = Atom.make(Option.none());

export function useEnvironmentSessionId(environmentId: EnvironmentId | null): string | null {
  return useAtomValue(
    environmentId === null ? NO_SESSION_ATOM : environmentSession.sessionStateAtom(environmentId),
    (result) => AsyncResult.getOrElse(result, () => null)?.sessionId ?? null,
  );
}

export function useEnvironmentsWithScope(
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
  scope: AuthEnvironmentScope,
): ReadonlySet<EnvironmentId> {
  const permitted = useMemo(
    () =>
      Atom.make(
        (get) =>
          new Set(
            environments.flatMap(({ environmentId }) =>
              sessionHasScope(get(environmentSession.sessionStateAtom(environmentId)), scope)
                ? [environmentId]
                : [],
            ),
          ),
      ),
    [environments, scope],
  );
  return useAtomValue(permitted);
}

export function readEnvironmentScopeDenied(
  environmentId: EnvironmentId,
  scope: AuthEnvironmentScope,
): boolean {
  return sessionDeniesScope(
    appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
    scope,
  );
}

export function usePreparedConnection(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null
      ? NO_CONNECTION_ATOM
      : environmentSession.preparedConnectionValueAtom(environmentId),
  );
}
