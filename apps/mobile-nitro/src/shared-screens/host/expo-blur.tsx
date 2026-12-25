import type { ReactNode } from "react";

import { View, type ViewProps } from "./react-native/View.tsx";

/** Only Android's glass blurs through this; iOS has Liquid Glass or a solid surface. */
export function BlurView(props: ViewProps & { readonly children?: ReactNode }) {
  return <View {...props} />;
}
