import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as HttpClient from "effect/http/HttpClient";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "../state/runtime.ts";
import * as Atom from "effect/reactivity/Atom";
import { EMPTY_TEMPLATES } from "./templates.ts";
import { mSource, msg } from "gt-i18n";
// Keep unknown outcomes and original receipts across panel remounts within this client session.
export const templateState = Atom.family((_environmentAndHost: string) =>
  Atom.make(EMPTY_TEMPLATES).pipe(Atom.keepAlive),
);

export function createOpenbotTemplateAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  return {
    templateRead: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Read host agent templates")),
      tag: WS_METHODS.openbotReadToHost,
    }),
  };
}
