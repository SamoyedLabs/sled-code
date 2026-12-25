import { Atom } from "effect/reactivity";

/** Bots deleted on this phone, so an open or remembered chat with one falls back to the list. */
export const deletedBotIdsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
);
