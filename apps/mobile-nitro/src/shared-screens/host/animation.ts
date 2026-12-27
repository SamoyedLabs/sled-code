import { viewTools } from "./tools.ts";

// Reanimated's shared values and animations on Nitro UI, whose JavaScript already runs on the main
// thread: a worklet is a plain function, and one frame loop drives every running animation.

export type EasingFunction = (progress: number) => number;
export type AnimationCallback = (finished?: boolean, current?: unknown) => void;

/** Advances to `now` and returns the value and whether it has ended. */
type Step = (now: number) => {
  readonly value: unknown;
  readonly done: boolean;
  /** Nothing changes before this time, so no frame is needed until then. */
  readonly wakeAt?: number;
};

export class Animation {
  constructor(
    readonly start: (from: unknown, now: number, velocity: number) => Step,
    readonly callback?: AnimationCallback,
  ) {}
}

type Listener = () => void;
let tracker: Set<SharedValueSource> | null = null;

/** Runs `read` and returns the shared values it read. */
export function track<A>(read: () => A): {
  readonly value: A;
  readonly sources: Set<SharedValueSource>;
} {
  const outer = tracker;
  const sources = new Set<SharedValueSource>();
  tracker = sources;
  try {
    return { value: read(), sources };
  } finally {
    tracker = outer;
  }
}

interface SharedValueSource {
  subscribe(listener: Listener): () => void;
}

export interface SharedValue<A> extends SharedValueSource {
  value: A;
  get(): A;
  set(next: A | ((previous: A) => A)): void;
  modify(change?: (previous: A) => A): void;
}

const steps = new Map<(now: number) => number | void, number>();
let frame: number | null = null;
let sleep: ReturnType<typeof setTimeout> | null = null;

function schedule(): void {
  if (frame !== null || steps.size === 0) return;
  if (sleep !== null) clearTimeout(sleep);
  sleep = null;
  const wait = Math.min(...steps.values()) - performance.now();
  if (wait > 32) {
    sleep = setTimeout(() => {
      sleep = null;
      frame ??= requestAnimationFrame(tick);
    }, wait - 16);
  } else frame = requestAnimationFrame(tick);
}

function tick(): void {
  frame = null;
  const now = performance.now();
  for (const [step, wakeAt] of Array.from(steps)) {
    if (wakeAt > now || !steps.has(step)) continue;
    const next = step(now) ?? 0;
    if (steps.has(step)) steps.set(step, next);
  }
  schedule();
}

/** Runs `step` every frame; it may return the next time it has anything to do. */
export function onEveryFrame(step: (now: number) => number | void): () => void {
  steps.set(step, 0);
  schedule();
  return () => {
    steps.delete(step);
  };
}

class SharedValueCell<A> implements SharedValue<A> {
  #value: A;
  #listeners = new Set<Listener>();
  #cancel: (() => void) | null = null;
  #lastChange = { at: 0, velocity: 0 };

  constructor(initial: A) {
    this.#value = initial;
  }

  get(): A {
    tracker?.add(this);
    return this.#value;
  }

  get value(): A {
    return this.get();
  }

  set value(next: A) {
    this.set(next);
  }

  set(next: A | ((previous: A) => A)): void {
    const value: unknown =
      typeof next === "function" ? (next as (previous: A) => A)(this.#value) : next;
    this.cancel();
    if (value instanceof Animation) this.#run(value);
    else this.#write(value as A);
  }

  modify(change?: (previous: A) => A): void {
    this.cancel();
    if (change) this.#value = change(this.#value);
    this.#notify();
  }

  cancel(): void {
    this.#cancel?.();
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #run(animation: Animation): void {
    const now = performance.now();
    const step = animation.start(this.#value, now, this.#lastChange.velocity);
    let ended = false;
    const finish = (finished: boolean) => {
      if (ended) return;
      ended = true;
      stop();
      this.#cancel = null;
      animation.callback?.(finished, this.#value);
    };
    const advance = (time: number) => {
      const next = step(time);
      this.#write(next.value as A);
      if (next.done) finish(true);
      return next.wakeAt;
    };
    this.#cancel = () => finish(false);
    const stop = onEveryFrame(advance);
  }

  #write(next: A): void {
    if (Object.is(next, this.#value)) return;
    if (typeof next === "number" && typeof this.#value === "number") {
      const now = performance.now();
      const elapsed = now - this.#lastChange.at;
      this.#lastChange = {
        at: now,
        velocity: elapsed > 0 && elapsed < 100 ? ((next - this.#value) / elapsed) * 1000 : 0,
      };
    }
    this.#value = next;
    this.#notify();
  }

  #notify(): void {
    for (const listener of Array.from(this.#listeners)) listener();
  }
}

export function makeSharedValue<A>(initial: A): SharedValue<A> {
  return new SharedValueCell(initial instanceof Animation ? (settled(initial) as A) : initial);
}

/** Where an animation ends; a value that starts out animated starts there, as in Reanimated. */
function settled(animation: Animation): unknown {
  const step = animation.start(undefined, 0, 0);
  let result = step(0);
  for (let round = 1; !result.done && round <= 20; round++) result = step(round * 1e6);
  return result.value;
}

export function cancelAnimation<A>(value: SharedValue<A>): void {
  if (value instanceof SharedValueCell) value.cancel();
}

/**
 * Keeps a computation current: runs `apply` now, and again after any shared value it read changes,
 * at most once per turn of the event loop.
 */
export function watch(apply: () => void): () => void {
  let subscriptions: Array<() => void> = [];
  let scheduled = false;
  let stopped = false;
  const run = () => {
    scheduled = false;
    if (stopped) return;
    for (const unsubscribe of subscriptions) unsubscribe();
    const { sources } = track(apply);
    subscriptions = [...sources].map((source) =>
      source.subscribe(() => {
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(run);
      }),
    );
  };
  run();
  return () => {
    stopped = true;
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}

function parseColor(value: string): readonly [number, number, number, number] | null {
  const hex = /^#([\da-f]{3,8})$/i.exec(value)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const channel = (index: number) => Number.parseInt(full.slice(index, index + 2), 16);
    return [channel(0), channel(2), channel(4), full.length === 8 ? channel(6) / 255 : 1];
  }
  const parts = /^rgba?\(([^)]+)\)$/i
    .exec(value)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts && parts.length >= 3) return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
  return value === "transparent" ? [0, 0, 0, 0] : null;
}

/** The value `progress` of the way between two numbers, colors, or numbers with a unit. */
export function mix(from: unknown, to: unknown, progress: number): unknown {
  if (typeof from === "number" && typeof to === "number") return from + (to - from) * progress;
  if (typeof from === "string" && typeof to === "string") {
    const start = parseColor(from);
    const end = parseColor(to);
    if (start && end) {
      const channel = (index: 0 | 1 | 2 | 3) =>
        start[index] + (end[index] - start[index]) * progress;
      return `rgba(${Math.round(channel(0))}, ${Math.round(channel(1))}, ${Math.round(channel(2))}, ${Math.min(1, Math.max(0, channel(3)))})`;
    }
    const unit = /[a-z%]+$/i.exec(to)?.[0] ?? "";
    const amounts = [Number.parseFloat(from), Number.parseFloat(to)] as const;
    if (Number.isFinite(amounts[0]) && Number.isFinite(amounts[1])) {
      return `${amounts[0] + (amounts[1] - amounts[0]) * progress}${unit}`;
    }
  }
  return progress >= 1 ? to : from;
}

export enum ReduceMotion {
  System = "system",
  Always = "always",
  Never = "never",
}

function reduced(mode: ReduceMotion | undefined): boolean {
  if (mode === ReduceMotion.Never) return false;
  return mode === ReduceMotion.Always || viewTools().isReduceMotionEnabled();
}

const jump =
  (to: unknown): Step =>
  () => ({ value: to, done: true });

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFunction {
  const curve = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (progress) => {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let index = 0; index < 22; index++) {
      const middle = (low + high) / 2;
      if (curve(x1, x2, middle) < progress) low = middle;
      else high = middle;
    }
    return curve(y1, y2, (low + high) / 2);
  };
}

const quad: EasingFunction = (t) => t * t;
const cubic: EasingFunction = (t) => t ** 3;
export const Easing = {
  linear: ((t) => t) as EasingFunction,
  ease: cubicBezier(0.42, 0, 1, 1),
  quad,
  cubic,
  poly:
    (power: number): EasingFunction =>
    (t) =>
      t ** power,
  sin: ((t) => 1 - Math.cos((t * Math.PI) / 2)) as EasingFunction,
  circle: ((t) => 1 - Math.sqrt(1 - t * t)) as EasingFunction,
  exp: ((t) => 2 ** (10 * (t - 1))) as EasingFunction,
  back:
    (overshoot = 1.70158): EasingFunction =>
    (t) =>
      t * t * ((overshoot + 1) * t - overshoot),
  bezier: cubicBezier,
  bezierFn: cubicBezier,
  in: (easing: EasingFunction): EasingFunction => easing,
  out:
    (easing: EasingFunction): EasingFunction =>
    (t) =>
      1 - easing(1 - t),
  inOut:
    (easing: EasingFunction): EasingFunction =>
    (t) =>
      t < 0.5 ? easing(t * 2) / 2 : 1 - easing((1 - t) * 2) / 2,
};

export interface TimingConfig {
  readonly duration?: number;
  readonly easing?: EasingFunction;
  readonly reduceMotion?: ReduceMotion;
}

export function withTiming<A>(to: A, config: TimingConfig = {}, callback?: AnimationCallback): A {
  const easing = config.easing ?? Easing.inOut(Easing.quad);
  const duration = config.duration ?? 300;
  return new Animation((from, start) => {
    if (duration <= 0 || reduced(config.reduceMotion)) return jump(to);
    return (now) => {
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      return progress >= 1
        ? { value: to, done: true }
        : { value: mix(from, to, easing(progress)), done: false };
    };
  }, callback) as A;
}

export interface SpringConfig {
  readonly duration?: number;
  readonly dampingRatio?: number;
  readonly stiffness?: number;
  readonly damping?: number;
  readonly mass?: number;
  readonly velocity?: number;
  readonly overshootClamping?: boolean;
  readonly reduceMotion?: ReduceMotion;
}

export function withSpring<A>(to: A, config: SpringConfig = {}, callback?: AnimationCallback): A {
  return new Animation((from, start, currentVelocity) => {
    if (reduced(config.reduceMotion)) return jump(to);
    const numeric = typeof from === "number" && typeof to === "number";
    const distance = numeric ? (from as number) - (to as number) : 1;
    const byDuration = config.duration !== undefined || config.dampingRatio !== undefined;
    const mass = config.mass ?? 4;
    const frequency = byDuration
      ? (2 * Math.PI) / ((config.duration ?? 550) / 1000)
      : Math.sqrt((config.stiffness ?? 900) / mass);
    const ratio = byDuration
      ? (config.dampingRatio ?? 1)
      : (config.damping ?? 120) / (2 * Math.sqrt((config.stiffness ?? 900) * mass));
    const velocity = config.velocity ?? (numeric ? currentVelocity : 0);
    const offsetAt = (seconds: number): number => {
      if (ratio < 1) {
        const damped = frequency * Math.sqrt(1 - ratio * ratio);
        const sine = (velocity + ratio * frequency * distance) / damped;
        return (
          Math.exp(-ratio * frequency * seconds) *
          (distance * Math.cos(damped * seconds) + sine * Math.sin(damped * seconds))
        );
      }
      if (ratio === 1) {
        return (
          Math.exp(-frequency * seconds) * (distance + (velocity + frequency * distance) * seconds)
        );
      }
      const root = frequency * Math.sqrt(ratio * ratio - 1);
      const slow = -ratio * frequency + root;
      const fast = -ratio * frequency - root;
      const second = (velocity - slow * distance) / (fast - slow);
      return (distance - second) * Math.exp(slow * seconds) + second * Math.exp(fast * seconds);
    };
    // Spans of 0…1 settle on a finer threshold than spans of points.
    const threshold = Math.max(0.0005, Math.min(0.1, Math.abs(distance) / 500));
    return (now) => {
      const seconds = Math.max(0, now - start) / 1000;
      const offset = offsetAt(seconds);
      const crossed = config.overshootClamping === true && distance !== 0 && offset * distance <= 0;
      const settled =
        Math.abs(offset) < threshold && Math.abs(offsetAt(seconds + 1 / 60)) < threshold;
      if ((crossed && seconds > 0) || settled || seconds > 10) return { value: to, done: true };
      return {
        value: numeric ? (to as number) + offset : mix(from, to, 1 - offset),
        done: false,
      };
    };
  }, callback) as A;
}

const asAnimation = (value: unknown): Animation =>
  value instanceof Animation ? value : new Animation(() => jump(value));

export function withDelay<A>(delay: number, next: A): A {
  const animation = asAnimation(next);
  return new Animation((from, start, velocity) => {
    let step: Step | null = null;
    return (now) => {
      if (step === null) {
        if (now - start < delay) return { value: from, done: false, wakeAt: start + delay };
        step = animation.start(from, start + delay, velocity);
      }
      return step(now);
    };
  }, animation.callback) as A;
}

export function withSequence<A>(...values: A[]): A {
  const animations = values.map(asAnimation);
  return new Animation((from, start, velocity) => {
    let index = 0;
    let step = animations[0]?.start(from, start, velocity) ?? jump(from);
    return (now) => {
      const result = step(now);
      if (!result.done) return result;
      animations[index]?.callback?.(true, result.value);
      index += 1;
      const next = animations[index];
      if (next === undefined) return result;
      step = next.start(result.value, now, 0);
      return { value: result.value, done: false };
    };
  }) as A;
}

export function withRepeat<A>(
  next: A,
  times = 2,
  reverse = false,
  callback?: AnimationCallback,
  reduceMotion?: ReduceMotion,
): A {
  const animation = asAnimation(next);
  return new Animation((from, start, velocity) => {
    if (reduced(reduceMotion)) return jump(from);
    let round = 0;
    let step = animation.start(from, start, velocity);
    let target: unknown = from;
    return (now) => {
      const result = step(now);
      if (!result.done) {
        if (!reverse || round % 2 === 0) return result;
        const value = mix(target, from, fraction(result.value, from, target));
        return { ...result, value };
      }
      if (round === 0) target = result.value;
      round += 1;
      const finished = times > 0 && round >= times;
      const value = reverse && round % 2 === 0 ? from : target;
      if (!finished) step = animation.start(from, now, 0);
      return { value, done: finished };
    };
  }, callback) as A;
}

const fraction = (value: unknown, from: unknown, to: unknown): number =>
  typeof value === "number" && typeof from === "number" && typeof to === "number" && to !== from
    ? (value - from) / (to - from)
    : 0;

export enum Extrapolation {
  IDENTITY = "identity",
  CLAMP = "clamp",
  EXTEND = "extend",
}
type Extrapolate = `${Extrapolation}` | Extrapolation;

export function interpolate(
  value: number,
  input: readonly number[],
  output: readonly number[],
  type?:
    | Extrapolate
    | { readonly extrapolateLeft?: Extrapolate; readonly extrapolateRight?: Extrapolate },
): number {
  const left = typeof type === "object" ? type.extrapolateLeft : type;
  const right = typeof type === "object" ? type.extrapolateRight : type;
  const last = input.length - 1;
  if (value <= input[0]! && left === "clamp") return output[0]!;
  if (value >= input[last]! && right === "clamp") return output[last]!;
  let index = 1;
  while (index < last && value > input[index]!) index += 1;
  const start = input[index - 1]!;
  const span = input[index]! - start;
  const progress = span === 0 ? 1 : (value - start) / span;
  return output[index - 1]! + (output[index]! - output[index - 1]!) * progress;
}

export function interpolateColor(
  value: number,
  input: readonly number[],
  output: readonly string[],
): string {
  const last = input.length - 1;
  if (value <= input[0]!) return output[0]!;
  if (value >= input[last]!) return output[last]!;
  let index = 1;
  while (value > input[index]!) index += 1;
  const progress = (value - input[index - 1]!) / (input[index]! - input[index - 1]!);
  return String(mix(output[index - 1]!, output[index]!, progress));
}
