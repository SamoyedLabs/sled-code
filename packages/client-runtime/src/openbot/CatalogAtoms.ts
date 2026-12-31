import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "../state/runtime.ts";
import { mSource, msg } from "gt-i18n";

export function createOpenbotCatalogAtoms<R, E>(
  runtime: Atom.AtomRuntime<HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry | R, E>,
) {
  return {
    catalogRead: createEnvironmentRpcCommand(runtime, {
      label: mSource(msg("Read host ACP registry")),
      tag: WS_METHODS.openbotReadToHost,
    }),
  };
}
