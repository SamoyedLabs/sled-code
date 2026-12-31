import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/registry.ts";

/** A screen of the Bots layer, by the name apps/mobile gives its route. */
export interface BotsRoute {
  readonly name: string;
  readonly params?: object;
}

/** The screen the open layer started on. Bots open over the whole app; null while closed. */
export const botsLayerAtom = Atom.make<BotsRoute | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:bots-layer"),
);

let pushScreen: ((route: BotsRoute) => void) | null = null;

/** Lets `openBots` add a screen to a layer that is already up. */
export function setBotsPush(push: ((route: BotsRoute) => void) | null): void {
  pushScreen = push;
}

export function openBots(route: BotsRoute = { name: "Bots" }): void {
  if (pushScreen !== null) pushScreen(route);
  else appAtomRegistry.set(botsLayerAtom, route);
}

export function closeBots(): void {
  appAtomRegistry.set(botsLayerAtom, null);
}
