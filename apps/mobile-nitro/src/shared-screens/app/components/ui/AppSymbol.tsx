import type { ColorValue } from "nitro-ui-renderer";

import { Icon } from "../../../../ui/Icon.tsx";
import { useStyleEnvironment } from "../../../host/environment.ts";
import { View } from "../../../host/react-native/View.tsx";
import { classColor, type StyleInput } from "../../../host/style.ts";

export type SFSymbol = string;
export type AppSymbolName = string | { readonly ios: string };

export interface AppSymbolViewProps {
  readonly name: AppSymbolName;
  readonly size?: number;
  readonly tintColor?: ColorValue;
  readonly tintColorClassName?: string;
  readonly style?: StyleInput;
  readonly accessibilityLabel?: string;
  // SF Symbols draw in one weight and rendering mode here.
  readonly type?: string;
  readonly weight?: string;
  readonly testID?: string;
}

export function SymbolView(props: AppSymbolViewProps) {
  const environment = useStyleEnvironment();
  const color =
    props.tintColor ??
    classColor(props.tintColorClassName?.replace(/^accent-/, "") ?? "icon", environment) ??
    environment.variables["--color-icon"]!;
  const icon = (
    <Icon
      name={typeof props.name === "string" ? props.name : props.name.ios}
      size={props.size ?? 24}
      color={color}
    />
  );
  if (!props.style && props.accessibilityLabel === undefined) return icon;
  return (
    <View
      {...(props.style ? { style: props.style } : {})}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessible: true, accessibilityLabel: props.accessibilityLabel })}
    >
      {icon}
    </View>
  );
}
