import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "../state/runtime.ts";

import { resolveComputerViewerAccess } from "./rpc/computerView.ts";
import { mSource, msg } from "gt-i18n";

export function createOpenbotComputerAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  return {
    computerViewCommand: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Control host computer viewer")),
      tag: WS_METHODS.openbotComputerViewCommand,
    }),
    computerViewAccess: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:computer-view-access",
      staleTimeMs: 0,
      idleTtlMs: 0,
      execute: (_input: Record<string, never>) => resolveComputerViewerAccess(),
    }),
    computerCapabilities: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Read host computer capabilities")),
      tag: WS_METHODS.openbotReadToHost,
    }),
  };
}
