import { isLiquidGlassSupported, LiquidGlassView } from "nitro-ui-glass";
import type { ReactNode } from "react";

import type { StyleInput } from "./style.ts";
import { hostStyle } from "./style.ts";
import { useFlatStyle, View } from "./react-native/View.tsx";

type GlassStyle = "regular" | "clear" | "none";

export interface GlassViewProps {
  readonly glassEffectStyle?: GlassStyle | { readonly style: GlassStyle };
  readonly isInteractive?: boolean;
  readonly style?: StyleInput;
  readonly children?: ReactNode;
}

export const isLiquidGlassAvailable = (): boolean => isLiquidGlassSupported;

export function GlassView(props: GlassViewProps) {
  const flat = useFlatStyle(undefined, props.style);
  const glass =
    typeof props.glassEffectStyle === "object"
      ? props.glassEffectStyle.style
      : props.glassEffectStyle;
  if (!isLiquidGlassSupported || glass === "none") {
    return <View style={flat}>{props.children}</View>;
  }
  const { layout, style } = hostStyle(flat);
  return (
    <LiquidGlassView
      interactive={props.isInteractive ?? false}
      layout={layout}
      style={{ cornerRadius: style.cornerRadius ?? 0 }}
    >
      {props.children}
    </LiquidGlassView>
  );
}
