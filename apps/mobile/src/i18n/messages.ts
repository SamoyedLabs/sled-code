import { mSource } from "gt-react-native";
import type { M } from "gt-react-native";

export type MessageResolver = M;

// Bot callbacks outside React need a synchronous resolver for the active catalog.
export let m: M = mSource;
export function setMessageResolver(resolve: M) {
  m = resolve;
}
