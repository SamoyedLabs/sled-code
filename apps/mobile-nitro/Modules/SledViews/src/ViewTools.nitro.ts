import { type HybridObject, iOS } from "nitro-core";
import type {
  ListenerSubscription,
  LongPressGestureRecognizer,
  PanGestureRecognizer,
  TapGestureRecognizer,
} from "nitro-ui-renderer";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/ViewTools";
export * from "#nitro/ScrollDriver";

/** A scroll view's position, in points. The offset excludes the adjusted top and left insets. */
export interface ScrollMetrics {
  x: number;
  y: number;
  contentWidth: number;
  contentHeight: number;
  /** The visible area inside the adjusted insets. */
  viewportWidth: number;
  viewportHeight: number;
  velocityX: number;
  velocityY: number;
}

export interface ViewPoint {
  x: number;
  y: number;
}

export interface AccessibilityOptions {
  /** Announces the view as one element, hiding its children from VoiceOver. */
  isElement: boolean;
  label: string;
  hint: string;
  value: string;
  /** UIKit trait names: `button`, `header`, `link`, `image`, `selected`, `notEnabled`, `adjustable`, `updatesFrequently`. */
  traits: string[];
  /** Hides the view and everything in it from VoiceOver. */
  hidden: boolean;
  /** Hides the view's siblings from VoiceOver, as a modal does. */
  modal: boolean;
}

/** Keyboard behavior for Nitro UI's TextInput, which has no props for it. */
export interface TextInputTraits {
  /** False turns off capitalization, autocorrect, spell check and smart punctuation. */
  prose: boolean;
  /** `default`, `url` or `number`. */
  keyboard: string;
  /** `light` or `dark` for text on a surface of its own; empty follows the app. */
  scheme: string;
}

/** Controls Nitro UI's scroll views (ScrollView and List), which expose no offset setter. */
@iOS({ language: "swift", implementation: { className: "HybridScrollDriver" } })
export declare class ScrollDriver extends HybridObject {
  public constructor(view: View);
  getMetrics(): ScrollMetrics;
  scrollTo(x: number, y: number, animated: boolean): void;
  setScrollEnabled(enabled: boolean): void;
  setBounces(enabled: boolean): void;
  setPagingEnabled(enabled: boolean): void;
  /** A page or snap width in points; 0 turns snapping off. */
  setSnapInterval(interval: number): void;
  /** `none`, `on-drag` or `interactive`. */
  setKeyboardDismissMode(mode: string): void;
  /** Extra content insets, added to the safe area's. */
  setContentInsets(top: number, right: number, bottom: number, left: number): void;
  /**
   * Kinds: `scroll`, `beginDrag`, `endDrag`, `momentumBegin`, `momentumEnd` and `contentSize`
   * (content or viewport size changed). Leaves the scroll view's own delegate in place.
   */
  setOnEvent(listener: ((kind: string, metrics: ScrollMetrics) => void) | undefined): void;
  /** Installs a UIRefreshControl; `undefined` removes it. */
  setRefresh(onRefresh: (() => void) | undefined, refreshing: boolean, tint: string): void;
  /** Stops observing. Also runs when the driver is released. */
  detach(): void;
}

@iOS({ language: "swift", implementation: { className: "HybridViewTools" } })
export declare class ViewTools extends HybridObject {
  public constructor();
  /** Calls the listener after layout first gives the view a size, then on every frame change. */
  observeFrame(
    view: View,
    listener: (x: number, y: number, width: number, height: number) => void,
  ): ListenerSubscription;
  /**
   * Reports a finger resting on the view (after about 50 ms, so flicks stay quiet) and its release
   * or cancellation. Purely passive: it never prevents, delays or cancels another recognizer or a
   * scroll, and a press on a descendant that observes presses itself is not reported here.
   */
  observePress(view: View, listener: (pressed: boolean) => void): ListenerSubscription;
  /** True lets touches reach the views below while children still take theirs (`box-none`). */
  setBoxNone(view: View, enabled: boolean): void;
  /** Keeps the view touchable where it sticks out of its parent, unless the parent clips. */
  setReachesOutsideParent(view: View, enabled: boolean): void;
  setAccessibility(view: View, options: AccessibilityOptions): void;
  /** VoiceOver's increment/decrement (`increment`, `decrement`), escape (`escape`) and custom actions, by name. */
  setAccessibilityActions(
    view: View,
    names: string[],
    labels: string[],
    listener: ((name: string) => void) | undefined,
  ): void;
  setTextInputTraits(view: View, traits: TextInputTraits): void;
  announce(message: string): void;
  isReduceMotionEnabled(): boolean;
  isScreenReaderEnabled(): boolean;
  addOnAccessibilityChanged(listener: () => void): ListenerSubscription;
  /** The keyboard's height over the window's bottom edge as it changes, with the animation's seconds. */
  addOnKeyboardChanged(listener: (height: number, duration: number) => void): ListenerSubscription;
  /**
   * Makes the view's pan recognizers claim only drags on one axis past a slop, so an enclosing
   * scroll view keeps the rest. `left`, `right`, `up` and `down` name the allowed directions.
   */
  setPanDirections(view: View, directions: string[], slop: number): void;
  /** Where a recognizer's touch is now, in `inView`'s coordinates. Valid in `gestureRecognizerShouldBegin` too. */
  gestureLocation(
    recognizer: PanGestureRecognizer | TapGestureRecognizer | LongPressGestureRecognizer,
    inView: View,
  ): ViewPoint;
  /** Lets the view's recognizers run together with recognizers of other views, such as a scroll view's pan. */
  setGesturesSimultaneous(view: View, enabled: boolean): void;
}
