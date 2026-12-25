import { Children, isValidElement, type ReactNode, type Ref, useMemo } from "react";
import {
  Text as NativeText,
  type TextProps as NativeTextProps,
  TapGestureRecognizer,
} from "nitro-ui-renderer";

import { useMessages } from "../../../i18n/messages.ts";
import { hostStyle, hostTextStyle, type StyleInput, transformText } from "../style.ts";
import { type AccessibilityProps, type LayoutChangeEvent, useNativeBindings } from "./bindings.ts";
import { type PointerEvents, useFlatStyle } from "./View.tsx";

export interface TextProps extends AccessibilityProps {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: StyleInput;
  readonly numberOfLines?: number;
  readonly ellipsizeMode?: "head" | "middle" | "tail" | "clip";
  readonly onPress?: () => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly pointerEvents?: PointerEvents;
  readonly ref?: Ref<unknown>;
  // React Native props with no effect here.
  readonly selectable?: boolean;
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
  readonly allowFontScaling?: boolean;
  readonly maxFontSizeMultiplier?: number;
  readonly suppressHighlighting?: boolean;
  readonly selectionColorClassName?: string;
  readonly importantForAccessibility?: string;
  readonly testID?: string;
}

/** A component whose text can be read without rendering it, such as gt-react-native's `T`. */
export interface TextSource<Props> {
  (props: Props): ReactNode;
  readText?: (props: Props) => ReactNode;
}

/** Nitro UI draws one string per Text, so nested texts join into it and take its style. */
export function readText(node: ReactNode): string {
  let text = "";
  Children.forEach(node, (child) => {
    if (typeof child === "string" || typeof child === "number") text += String(child);
    else if (isValidElement<{ readonly children?: ReactNode }>(child)) {
      const source = child.type as TextSource<unknown>;
      text += readText(
        typeof source === "function" && source.readText
          ? source.readText(child.props)
          : child.props.children,
      );
    }
  });
  return text;
}

/** UIKit puts a line's extra height above its text, where React Native centers the text in it. */
function lineCentering(style: { readonly fontSize?: number; readonly lineHeight?: number }) {
  const { fontSize = 14, lineHeight } = style;
  if (lineHeight === undefined) return 0;
  return Math.max(0, Math.round(((lineHeight - fontSize * 1.2) / 2) * 3) / 3);
}

export function Text(props: TextProps) {
  // Translated children resolve while this renders, so a language change must render it again.
  useMessages();
  const flat = useFlatStyle(props.className, props.style);
  const { layout, style, hidden } = hostStyle(flat);
  const text = transformText(readText(props.children), flat);
  const ref = useNativeBindings(props as AccessibilityProps, {
    liveText: text,
    element: props.onPress !== undefined,
  });
  const { onPress } = props;
  const gestureRecognizers = useMemo(() => {
    if (onPress === undefined) return undefined;
    const tap = new TapGestureRecognizer();
    tap.onTap = () => onPress();
    return [tap];
  }, [onPress]);
  if (hidden) return null;
  const { borderColor: _borderColor, boxShadow: _boxShadow, background, ...shared } = style;
  const textStyle = hostTextStyle(flat);
  const textProps: NativeTextProps = {
    ...textStyle,
    // A UILabel rounds its background only when it clips.
    layout:
      background !== undefined && style.cornerRadius ? { ...layout, overflow: "hidden" } : layout,
    style:
      typeof background === "string"
        ? { ...shared, background }
        : { ...shared, translateY: (shared.translateY ?? 0) - lineCentering(textStyle) },
    ellipsizeMode: props.ellipsizeMode === "clip" ? "clip" : "tail",
    numberOfLines: props.numberOfLines ?? 0,
    iosRenderer: "label",
    ...(gestureRecognizers ? { gestureRecognizers } : {}),
  };
  return (
    <NativeText {...textProps} ref={ref}>
      {text}
    </NativeText>
  );
}
