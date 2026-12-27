import { type ReactNode } from "react";

import { SwitchGlyph } from "../../../features/settings/controls.tsx";
import { ActivityIndicator as NitroActivityIndicator } from "../../../ui/ActivityIndicator.tsx";
import type { StyleInput } from "../style.ts";
import type { AccessibilityProps } from "./bindings.ts";
import { Pressable } from "./Pressable.tsx";
import { View, type ViewProps } from "./View.tsx";

export interface SwitchProps extends AccessibilityProps {
  readonly value?: boolean;
  readonly disabled?: boolean;
  readonly onValueChange?: (value: boolean) => void;
  readonly style?: StyleInput;
  // The drawn switch takes its colors from the theme.
  readonly ios_backgroundColorClassName?: string;
  readonly trackColorOffClassName?: string;
  readonly trackColorOnClassName?: string;
}

export function Switch(props: SwitchProps) {
  const { value = false, disabled = false, onValueChange, style, ...accessibility } = props;
  return (
    <Pressable
      {...accessibility}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      {...(style === undefined ? {} : { style })}
      {...(onValueChange ? { onPress: () => onValueChange(!value) } : {})}
    >
      <SwitchGlyph on={value} disabled={disabled} />
    </Pressable>
  );
}

export interface ActivityIndicatorProps extends AccessibilityProps {
  readonly size?: "small" | "large" | number;
  readonly style?: StyleInput;
  readonly className?: string;
  readonly animating?: boolean;
  // The native spinner draws in the system's muted tint.
  readonly color?: string;
  readonly colorClassName?: string;
}

export function ActivityIndicator(props: ActivityIndicatorProps) {
  const { size = "small", animating, style, ...rest } = props;
  if (animating === false) return null;
  const side = size === "small" ? 20 : size === "large" ? 36 : size;
  return (
    <View {...rest} style={[{ alignItems: "center", justifyContent: "center" }, style]}>
      <NitroActivityIndicator layout={{ width: side, height: side }} />
    </View>
  );
}

/** Scroll views lift their content above the keyboard here, so this is only its box. */
export function KeyboardAvoidingView(
  props: ViewProps & {
    readonly children?: ReactNode;
    readonly behavior?: string;
    readonly keyboardVerticalOffset?: number;
    readonly enabled?: boolean;
  },
) {
  const {
    behavior: _behavior,
    keyboardVerticalOffset: _offset,
    enabled: _enabled,
    ...view
  } = props;
  return <View {...view} />;
}
