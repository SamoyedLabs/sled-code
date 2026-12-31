import {
  cloneElement,
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  TapGestureRecognizer,
  type ViewProps,
  type ViewRef,
} from "nitro-ui-renderer";

import { viewTools } from "../tools.ts";

export { ScrollView } from "../react-native/ScrollView.tsx";

type Recognizer = PanGestureRecognizer | TapGestureRecognizer | LongPressGestureRecognizer;
type Offset = number | readonly [number, number];

interface Touch {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX: number;
  readonly absoluteY: number;
}

export interface TouchEvent {
  readonly handlerTag: number;
  readonly numberOfTouches: number;
  readonly allTouches: readonly Touch[];
}

export interface TapEvent {
  readonly handlerTag: number;
  readonly canceled: boolean;
  readonly numberOfPointers: number;
  readonly x: number;
  readonly y: number;
  readonly absoluteX: number;
  readonly absoluteY: number;
}

export interface PanEvent extends TapEvent {
  readonly translationX: number;
  readonly translationY: number;
  readonly velocityX: number;
  readonly velocityY: number;
}

export interface PanGestureConfig {
  readonly enabled?: boolean;
  readonly maxPointers?: number;
  /** Starts only when a handler calls `GestureStateManager.activate`. */
  readonly manualActivation?: boolean;
  readonly activeOffsetX?: Offset;
  readonly activeOffsetY?: Offset;
  readonly failOffsetX?: Offset;
  readonly failOffsetY?: Offset;
  /** UIKit already gives a nested view's gesture precedence over its ancestors'. */
  readonly block?: Gesture | undefined;
  readonly onTouchesDown?: (event: TouchEvent) => void;
  readonly onTouchesMove?: (event: TouchEvent) => void;
  readonly onActivate?: (event: PanEvent) => void;
  readonly onUpdate?: (event: PanEvent) => void;
  readonly onDeactivate?: (event: PanEvent) => void;
  readonly onFinalize?: (event: PanEvent) => void;
}

export interface Gesture {
  readonly recognizers: readonly Recognizer[];
  readonly simultaneous: boolean;
}

class PanBuilder implements Gesture {
  readonly simultaneous = false;
  #recognizer: LongPressGestureRecognizer | PanGestureRecognizer = new PanGestureRecognizer();
  #enabled = true;
  #holdMs: number | undefined;
  #onStart: ((event: PanEvent) => void) | undefined;
  #onUpdate: ((event: PanEvent) => void) | undefined;
  #onFinalize: ((event: PanEvent, success: boolean) => void) | undefined;
  readonly #tag = nextTag++;
  #active = false;
  #start: Point = { x: 0, y: 0 };

  constructor() {
    this.#wirePan(this.#recognizer as PanGestureRecognizer);
  }

  get recognizers(): readonly Recognizer[] {
    return [this.#recognizer];
  }

  enabled(value: boolean): this {
    this.#enabled = value;
    this.#recognizer.isEnabled = value;
    return this;
  }

  activateAfterLongPress(durationMs: number): this {
    this.#holdMs = durationMs;
    const longPress = new LongPressGestureRecognizer();
    longPress.minimumPressDuration = durationMs / 1000;
    longPress.isEnabled = this.#enabled;
    longPress.onLongPress = (recognizer, view) => this.#onLongPress(recognizer, view as ViewRef);
    this.#recognizer = longPress;
    return this;
  }

  shouldCancelWhenOutside(_value: boolean): this {
    return this;
  }

  runOnJS(_value: boolean): this {
    return this;
  }

  onStart(handler: (event: PanEvent) => void): this {
    this.#onStart = handler;
    return this;
  }

  onUpdate(handler: (event: PanEvent) => void): this {
    this.#onUpdate = handler;
    return this;
  }

  onFinalize(handler: (event: PanEvent, success: boolean) => void): this {
    this.#onFinalize = handler;
    return this;
  }

  #wirePan(recognizer: PanGestureRecognizer): void {
    recognizer.isEnabled = this.#enabled;
    recognizer.onPan = (panRecognizer, view) => {
      if (this.#holdMs !== undefined) return;
      const target = view as ViewRef;
      const { state } = panRecognizer;
      const translation = panRecognizer.translation(target);
      const velocity = panRecognizer.velocity(target);
      const canceled =
        state === GestureRecognizerState.Cancelled || state === GestureRecognizerState.Failed;
      const event: PanEvent = {
        ...touchAt(panRecognizer, target),
        handlerTag: this.#tag,
        canceled,
        numberOfPointers: panRecognizer.numberOfTouches,
        translationX: translation.x,
        translationY: translation.y,
        velocityX: velocity.x,
        velocityY: velocity.y,
      };
      if (state === GestureRecognizerState.Began) {
        this.#active = true;
        this.#onStart?.(event);
        this.#onUpdate?.(event);
      } else if (state === GestureRecognizerState.Changed) {
        this.#onUpdate?.(event);
      } else if (canceled || state === GestureRecognizerState.Ended) {
        const success = this.#active && !canceled;
        this.#active = false;
        this.#onFinalize?.(event, success);
      }
    };
  }

  #onLongPress(recognizer: LongPressGestureRecognizer, view: ViewRef): void {
    const { state } = recognizer;
    const touch = touchAt(recognizer, view);
    const canceled =
      state === GestureRecognizerState.Cancelled || state === GestureRecognizerState.Failed;
    if (state === GestureRecognizerState.Began) {
      this.#active = true;
      this.#start = { x: touch.absoluteX, y: touch.absoluteY };
      const event: PanEvent = {
        ...touch,
        handlerTag: this.#tag,
        canceled: false,
        numberOfPointers: recognizer.numberOfTouches,
        translationX: 0,
        translationY: 0,
        velocityX: 0,
        velocityY: 0,
      };
      this.#onStart?.(event);
      this.#onUpdate?.(event);
      return;
    }
    const event: PanEvent = {
      ...touch,
      handlerTag: this.#tag,
      canceled,
      numberOfPointers: recognizer.numberOfTouches,
      translationX: touch.absoluteX - this.#start.x,
      translationY: touch.absoluteY - this.#start.y,
      velocityX: 0,
      velocityY: 0,
    };
    if (state === GestureRecognizerState.Changed) {
      this.#onUpdate?.(event);
    } else if (canceled || state === GestureRecognizerState.Ended) {
      const success = this.#active && !canceled;
      this.#active = false;
      this.#onFinalize?.(event, success);
    }
  }
}

export const Gesture = {
  Pan: () => new PanBuilder(),
};

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Whether a drag starting toward `delta` is one the gesture's offsets accept. */
function accepts(config: PanGestureConfig, delta: Point): boolean {
  const along = (offset: Offset, distance: number, across: number) => {
    if (Math.abs(distance) <= Math.abs(across)) return false;
    return typeof offset === "number" ? distance * offset > 0 : true;
  };
  if (config.activeOffsetX !== undefined) return along(config.activeOffsetX, delta.x, delta.y);
  if (config.activeOffsetY !== undefined) return along(config.activeOffsetY, delta.y, delta.x);
  return true;
}

let nextTag = 1;
const manual = new Map<number, ManualPan>();

function touchAt(recognizer: Recognizer, view: ViewRef): Touch {
  const { x, y } = viewTools().gestureLocation(recognizer, view);
  const frame = view.getFrameInWindow();
  return { id: 0, x, y, absoluteX: frame.x + x, absoluteY: frame.y + y };
}

class Pan implements Gesture {
  config: PanGestureConfig = {};
  readonly simultaneous = false;
  readonly recognizer = new PanGestureRecognizer();
  readonly recognizers = [this.recognizer];
  readonly #tag = nextTag++;
  #active = false;

  constructor() {
    this.recognizer.gestureRecognizerShouldBegin = (recognizer, view) =>
      accepts(this.config, recognizer.translation(view));
    this.recognizer.onPan = (recognizer, view) => this.#onPan(recognizer, view as ViewRef);
  }

  update(config: PanGestureConfig): void {
    this.config = config;
    this.recognizer.isEnabled = config.enabled !== false;
    this.recognizer.maximumNumberOfTouches = config.maxPointers ?? 10;
  }

  #onPan(recognizer: PanGestureRecognizer, view: ViewRef): void {
    const { state } = recognizer;
    const translation = recognizer.translation(view);
    const velocity = recognizer.velocity(view);
    const canceled =
      state === GestureRecognizerState.Cancelled || state === GestureRecognizerState.Failed;
    const event: PanEvent = {
      ...touchAt(recognizer, view),
      handlerTag: this.#tag,
      canceled,
      numberOfPointers: recognizer.numberOfTouches,
      translationX: translation.x,
      translationY: translation.y,
      velocityX: velocity.x,
      velocityY: velocity.y,
    };
    if (state === GestureRecognizerState.Began) {
      this.#active = true;
      this.config.onActivate?.(event);
      this.config.onUpdate?.(event);
    } else if (state === GestureRecognizerState.Changed) this.config.onUpdate?.(event);
    else if (canceled || state === GestureRecognizerState.Ended) {
      if (this.#active) this.config.onDeactivate?.(event);
      this.#active = false;
      this.config.onFinalize?.(event);
    }
  }
}

/** Follows the finger from touch down beside every other gesture, until a handler takes the drag. */
class ManualPan implements Gesture {
  config: PanGestureConfig = {};
  readonly simultaneous = true;
  readonly recognizer = new LongPressGestureRecognizer();
  readonly recognizers = [this.recognizer];
  readonly #tag = nextTag++;
  #active = false;
  #failed = false;
  #start: Point = { x: 0, y: 0 };

  constructor() {
    this.recognizer.minimumPressDuration = 0;
    this.recognizer.onLongPress = (recognizer, view) => this.#onChange(recognizer, view as ViewRef);
  }

  update(config: PanGestureConfig): void {
    this.config = config;
    this.recognizer.isEnabled = config.enabled !== false;
  }

  activate(): void {
    if (!this.#failed) this.#active = true;
  }

  fail(): void {
    if (!this.#active) this.#failed = true;
  }

  #onChange(recognizer: LongPressGestureRecognizer, view: ViewRef): void {
    const { state } = recognizer;
    const touch = touchAt(recognizer, view);
    const canceled =
      state === GestureRecognizerState.Cancelled || state === GestureRecognizerState.Failed;
    const touches: TouchEvent = {
      handlerTag: this.#tag,
      numberOfTouches: recognizer.numberOfTouches,
      allTouches: [touch],
    };
    if (state === GestureRecognizerState.Began) {
      manual.set(this.#tag, this);
      this.#active = false;
      this.#failed = false;
      this.#start = { x: touch.absoluteX, y: touch.absoluteY };
      this.config.onTouchesDown?.(touches);
      return;
    }
    const event: PanEvent = {
      ...touch,
      handlerTag: this.#tag,
      canceled,
      numberOfPointers: recognizer.numberOfTouches,
      translationX: touch.absoluteX - this.#start.x,
      translationY: touch.absoluteY - this.#start.y,
      velocityX: 0,
      velocityY: 0,
    };
    if (state === GestureRecognizerState.Changed) {
      if (this.#failed) return;
      const wasActive = this.#active;
      this.config.onTouchesMove?.(touches);
      if (!this.#active) return;
      if (!wasActive) this.config.onActivate?.(event);
      this.config.onUpdate?.(event);
      return;
    }
    if (this.#active) this.config.onDeactivate?.(event);
    this.config.onFinalize?.(event);
    this.#active = false;
    manual.delete(this.#tag);
  }
}

export const GestureStateManager = {
  activate: (handlerTag: number) => manual.get(handlerTag)?.activate(),
  fail: (handlerTag: number) => manual.get(handlerTag)?.fail(),
};

export function usePanGesture(config: PanGestureConfig): Gesture {
  const [pan] = useState(() => (config.manualActivation === true ? new ManualPan() : new Pan()));
  useLayoutEffect(() => pan.update(config));
  useEffect(() => () => pan.recognizer.dispose(), [pan]);
  return pan;
}

export interface TapGestureConfig {
  readonly enabled?: boolean;
  readonly numberOfTaps?: number;
  readonly onActivate?: (event: TapEvent) => void;
  readonly onDeactivate?: (event: TapEvent) => void;
}

class Tap implements Gesture {
  config: TapGestureConfig = {};
  readonly simultaneous = false;
  readonly recognizer = new TapGestureRecognizer();
  readonly recognizers = [this.recognizer];
  readonly #tag = nextTag++;

  constructor() {
    this.recognizer.onTap = (recognizer, view) => {
      const event: TapEvent = {
        ...touchAt(recognizer, view as ViewRef),
        handlerTag: this.#tag,
        canceled: false,
        numberOfPointers: 1,
      };
      this.config.onActivate?.(event);
      this.config.onDeactivate?.(event);
    };
  }

  update(config: TapGestureConfig): void {
    this.config = config;
    this.recognizer.isEnabled = config.enabled !== false;
    this.recognizer.numberOfTapsRequired = config.numberOfTaps ?? 1;
  }
}

export function useTapGesture(config: TapGestureConfig): Gesture {
  const [tap] = useState(() => new Tap());
  useLayoutEffect(() => tap.update(config));
  useEffect(() => () => tap.recognizer.dispose(), [tap]);
  return tap;
}

/** The first of the gestures to start wins, which is how UIKit treats recognizers on one view. */
export function useCompetingGestures(...gestures: readonly Gesture[]): Gesture {
  return useMemo(
    () => ({
      recognizers: gestures.flatMap((gesture) => gesture.recognizers),
      simultaneous: gestures.some((gesture) => gesture.simultaneous),
    }),
    // oxlint-disable-next-line react/use-memo -- The gestures are the dependencies.
    gestures,
  );
}

type GestureTarget = Pick<ViewProps, "gestureRecognizers"> & {
  readonly gesturesSimultaneous?: boolean;
};

/** Adds the gesture to its child, a View or another detector. */
export function GestureDetector(
  props: GestureTarget & {
    readonly gesture: Gesture;
    readonly children: ReactElement<GestureTarget>;
  },
) {
  const { gesture, children, gestureRecognizers, gesturesSimultaneous } = props;
  return cloneElement(children, {
    gestureRecognizers: [...gesture.recognizers, ...(gestureRecognizers ?? [])],
    gesturesSimultaneous: gesture.simultaneous || gesturesSimultaneous === true,
  });
}
