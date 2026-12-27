import {
  cubicBezier,
  makeSharedValue,
  ReduceMotion,
  type SharedValue,
  withTiming,
} from "./animation.ts";
import {
  ScrollView,
  type ScrollViewInstance,
  type ScrollViewProps,
} from "./react-native/ScrollView.tsx";
import { viewTools } from "./tools.ts";

let animation: {
  readonly height: SharedValue<number>;
  readonly progress: SharedValue<number>;
} | null = null;
// Close to the private curve UIKit moves the keyboard with.
const KEYBOARD_CURVE = cubicBezier(0.17, 0.59, 0.4, 0.98);

/** The keyboard's height as it moves; negative while it is up, as the original reports it. */
export function useReanimatedKeyboardAnimation() {
  if (animation === null) {
    const height = makeSharedValue(0);
    const progress = makeSharedValue(0);
    animation = { height, progress };
    viewTools().addOnKeyboardChanged((next, seconds) => {
      const timing = {
        duration: seconds * 1000,
        easing: KEYBOARD_CURVE,
        reduceMotion: ReduceMotion.Never,
      };
      height.set(withTiming(next === 0 ? 0 : -next, timing));
      progress.set(withTiming(next > 0 ? 1 : 0, timing));
    });
  }
  return animation;
}

export type KeyboardAwareScrollViewRef = ScrollViewInstance;

export function KeyboardAwareScrollView(
  props: ScrollViewProps & { readonly bottomOffset?: number; readonly mode?: string },
) {
  const { bottomOffset: _bottomOffset, mode: _mode, ...scroll } = props;
  return <ScrollView automaticallyAdjustKeyboardInsets {...scroll} />;
}
