import { type ReactNode, type Ref, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  GestureRecognizerState,
  LongPressGestureRecognizer,
  TapGestureRecognizer,
} from "nitro-ui-renderer";

import { useStyleEnvironment } from "../environment.ts";
import { flattenStyle, parseClassName, type StyleInput } from "../style.ts";
import type { AccessibilityProps, LayoutChangeEvent, ViewInstance } from "./bindings.ts";
import { FlatView, type PointerEvents } from "./View.tsx";

export interface PressableState {
  readonly pressed: boolean;
}

/** Enough of React Native's press event for the handlers that read one. */
export interface GestureResponderEvent {
  readonly nativeEvent: { readonly identifier?: number };
  readonly persist: () => void;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
}

const noop = () => {};
const pressEvent = (): GestureResponderEvent => ({
  nativeEvent: {},
  persist: noop,
  preventDefault: noop,
  stopPropagation: noop,
});

export interface PressableProps extends AccessibilityProps {
  readonly children?: ReactNode | ((state: PressableState) => ReactNode);
  readonly className?: string;
  readonly style?: StyleInput | ((state: PressableState) => StyleInput);
  readonly disabled?: boolean | null;
  readonly delayLongPress?: number;
  readonly onPress?: ((event: GestureResponderEvent) => void) | null;
  readonly onLongPress?: ((event: GestureResponderEvent) => void) | null;
  readonly onPressIn?: ((event: GestureResponderEvent) => void) | null;
  readonly onPressOut?: ((event: GestureResponderEvent) => void) | null;
  readonly onTouchStart?: (event: GestureResponderEvent) => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly pointerEvents?: PointerEvents;
  readonly ref?: Ref<ViewInstance>;
  // React Native props with no effect here.
  readonly hitSlop?: unknown;
  readonly pressRetentionOffset?: unknown;
  readonly android_ripple?: unknown;
  readonly unstable_pressDelay?: number;
  readonly collapsable?: boolean;
  readonly importantForAccessibility?: string;
  readonly nativeID?: string;
  readonly testID?: string;
}

export function Pressable(props: PressableProps) {
  const environment = useStyleEnvironment();
  const [pressed, setPressed] = useState(false);
  const { children, style } = props;
  const disabled = props.disabled === true;
  const { base, active } = parseClassName(props.className, environment);
  const showsPress =
    active !== undefined || typeof style === "function" || typeof children === "function";
  const observesPress =
    showsPress || Boolean(props.onPressIn || props.onPressOut || props.onTouchStart);
  const state = { pressed: pressed && !disabled };
  const flat = {
    ...base,
    ...(state.pressed ? active : undefined),
    ...flattenStyle(typeof style === "function" ? style(state) : style),
  };

  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const longPresses = Boolean(props.onLongPress);
  const longPressSeconds = (props.delayLongPress ?? 500) / 1000;
  const interactive = Boolean(props.onPress) || longPresses;
  const gestureRecognizers = useMemo(() => {
    if (!interactive) return undefined;
    const enabled = () => latest.current.disabled !== true;
    // Disabled controls keep their recognizers, so a tap on one never reaches a pressable parent.
    const tap = new TapGestureRecognizer();
    tap.onTap = () => {
      if (enabled()) latest.current.onPress?.(pressEvent());
    };
    if (!longPresses) return [tap];
    const hold = new LongPressGestureRecognizer();
    hold.minimumPressDuration = longPressSeconds;
    hold.onLongPress = (recognizer) => {
      if (recognizer.state === GestureRecognizerState.Began && enabled()) {
        latest.current.onLongPress?.(pressEvent());
      }
    };
    return [tap, hold];
  }, [interactive, longPresses, longPressSeconds]);

  /* oxlint-disable react/refs -- The recognizers read the latest props only when a gesture fires. */
  return (
    <FlatView
      {...props}
      flat={flat}
      element
      accessibilityState={
        disabled ? { ...props.accessibilityState, disabled } : props.accessibilityState
      }
      {...(gestureRecognizers ? { gestureRecognizers } : {})}
      {...(observesPress
        ? {
            onPressedChange: (next: boolean) => {
              if (latest.current.disabled === true) return;
              if (showsPress) setPressed(next);
              if (next) {
                latest.current.onTouchStart?.(pressEvent());
                latest.current.onPressIn?.(pressEvent());
              } else latest.current.onPressOut?.(pressEvent());
            },
          }
        : {})}
    >
      {typeof children === "function" ? children(state) : children}
    </FlatView>
  );
}
