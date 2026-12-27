import { makeSharedValue } from "./animation.ts";
import type { StyleInput } from "./style.ts";

/** A worklet's result, read again whenever a shared value it used changes. */
export class AnimatedStyle<A = object> {
  #compute: () => A;
  readonly #version = makeSharedValue(0);

  constructor(compute: () => A) {
    this.#compute = compute;
  }

  read(): A {
    this.#version.get();
    return this.#compute();
  }

  update(compute: () => A): void {
    if (compute === this.#compute) return;
    this.#compute = compute;
    this.#version.modify((version) => version + 1);
  }
}

export type AnimatedProps = AnimatedStyle<object> | object;

/** Replaces the animated parts of a style with their current values. */
export function resolveAnimated(style: StyleInput): StyleInput {
  if (style instanceof AnimatedStyle) return style.read() as StyleInput;
  return Array.isArray(style) ? (style as ReadonlyArray<StyleInput>).map(resolveAnimated) : style;
}
