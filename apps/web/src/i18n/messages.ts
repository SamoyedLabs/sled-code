import { mSource } from "gt-react";
import type { M, Msg } from "gt-react";

export type MessageResolver = M;

/** `T` as a constant table holds it: its `label` is still a `msg()` message for `m()` to resolve. */
export type Unresolved<T> = T extends unknown
  ? Omit<T, "label"> & { readonly label: string | Msg }
  : never;

// Bot callbacks outside React need a synchronous resolver for the active catalog.
export let m: M = mSource;
export function setMessageResolver(resolve: M) {
  m = resolve;
}
