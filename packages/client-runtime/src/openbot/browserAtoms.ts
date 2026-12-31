import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "../state/runtime.ts";
import { resolveBrowserViewerAccess } from "./rpc/browserView.ts";
import { mSource, msg } from "gt-i18n";

export function createOpenbotBrowserAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  return {
    browserViewCommand: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Control bot browser viewer")),
      tag: WS_METHODS.openbotBrowserViewCommand,
    }),
    browserViewAccess: createEnvironmentQueryAtomFamily(runtime, {
      label: "openbot:browser-view-access",
      staleTimeMs: 0,
      idleTtlMs: 0,
      execute: (_input: Record<string, never>) => resolveBrowserViewerAccess(),
    }),
  };
}
