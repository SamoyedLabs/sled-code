import { type ReactNode, type Ref, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { Platform } from "nitro-ui-core";
import type { View as NativeView } from "nitro-ui-renderer/hybrids";
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  TapGestureRecognizer,
  Text,
  View,
  type ViewProps,
} from "nitro-ui-renderer";

import { type ControlAccessibility, useControlAccessibility } from "./accessibility.ts";

// Long enough that a scroll moves past `allowableMovement` first, so flicks never count as a press.
const PRESS_START_SECONDS = 0.05;
const LONG_PRESS_SECONDS = 0.5;
const FILL_LAYOUT = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

/**
 * Calls `onPress` on tap. `onPressStart` fires once a finger rests 50 ms and lifting presses; only
 * one recognizer wins, so a press never fires twice. `onPressCancel` follows a start that did not
 * press, `onLongPress` replaces the press after half a second. `disabled` fires nothing.
 */
interface PressHandlers {
  readonly onPress: () => void;
  readonly onPressStart?: () => void;
  readonly onPressCancel?: () => void;
  readonly onLongPress?: () => void;
  readonly enabled: boolean;
}

export function Pressable(
  props: Omit<ViewProps, "gestureRecognizers"> & {
    readonly onPress: () => void;
    readonly onPressStart?: () => void;
    readonly onPressCancel?: () => void;
    readonly onLongPress?: () => void;
    readonly disabled?: boolean;
    /** Announces the control as one button; an icon alone needs its label. */
    readonly accessibility?: ControlAccessibility;
    /** What VoiceOver and TalkBack read for a button that shows only an icon. */
    readonly accessibilityTitle?: string;
    readonly children?: ReactNode;
    readonly ref?: Ref<NativeView>;
  },
) {
  const {
    onPress,
    onPressStart,
    onPressCancel,
    onLongPress,
    disabled,
    accessibility,
    accessibilityTitle,
    children,
    ref,
    ...viewProps
  } = props;
  const enabled = disabled !== true;
  const native = useRef<NativeView | null>(null);
  useControlAccessibility(
    native,
    accessibility === undefined ? null : { disabled, ...accessibility },
  );
  const attach = useCallback(
    (view: NativeView | null) => {
      native.current = view;
      if (typeof ref === "function") return ref(view);
      if (ref) ref.current = view;
    },
    [ref],
  );
  const handlers = useRef<PressHandlers>({
    onPress,
    onPressStart,
    onPressCancel,
    onLongPress,
    enabled,
  });
  useLayoutEffect(() => {
    handlers.current = { onPress, onPressStart, onPressCancel, onLongPress, enabled };
  });
  const observesStart = onPressStart !== undefined;
  const observesLongPress = onLongPress !== undefined;
  // Android draws the pressed ripple natively for enabled recognizers only. A disabled one still
  // takes the touch, so it never reaches a parent; iOS keeps them enabled for the same reason.
  const recognizersEnabled = Platform.OS !== "android" || enabled;
  const gestureRecognizers = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.isEnabled = recognizersEnabled;
    tap.onTap = () => {
      if (handlers.current.enabled) handlers.current.onPress();
    };
    if (observesLongPress) {
      const longPress = new LongPressGestureRecognizer();
      longPress.isEnabled = recognizersEnabled;
      longPress.minimumPressDuration = LONG_PRESS_SECONDS;
      longPress.onLongPress = (recognizer) => {
        if (recognizer.state === GestureRecognizerState.Began && handlers.current.enabled) {
          handlers.current.onLongPress?.();
        }
      };
      return [tap, longPress];
    }
    if (!observesStart) return [tap];
    const hold = new LongPressGestureRecognizer();
    hold.isEnabled = recognizersEnabled;
    hold.minimumPressDuration = PRESS_START_SECONDS;
    hold.onLongPress = (recognizer) => {
      switch (recognizer.state) {
        case GestureRecognizerState.Began:
          if (handlers.current.enabled) handlers.current.onPressStart?.();
          break;
        case GestureRecognizerState.Ended:
          if (handlers.current.enabled) handlers.current.onPress();
          break;
        case GestureRecognizerState.Cancelled:
        case GestureRecognizerState.Failed:
          handlers.current.onPressCancel?.();
          break;
      }
    };
    return [tap, hold];
  }, [observesStart, observesLongPress, recognizersEnabled]);
  return (
    <View {...viewProps} ref={attach} gestureRecognizers={gestureRecognizers}>
      {children}
      {accessibilityTitle === undefined ? null : <AccessibilityTitle title={accessibilityTitle} />}
    </View>
  );
}

/** A Nitro View takes no accessibility label, so clear text over its parent carries it. */
export function AccessibilityTitle(props: { readonly title: string }) {
  return (
    <Text
      fontSize={12}
      numberOfLines={1}
      iosRenderer="label"
      color="#00000000"
      layout={FILL_LAYOUT}
    >
      {props.title}
    </Text>
  );
}
