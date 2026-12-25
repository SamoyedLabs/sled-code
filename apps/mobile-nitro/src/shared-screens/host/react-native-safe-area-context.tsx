import type { ReactNode } from "react";

import { useSafeAreaEdges } from "../../ui/safeArea.ts";
import { View, type ViewProps } from "./react-native/View.tsx";

const EDGES = ["top", "right", "bottom", "left"] as const;

export function useSafeAreaInsets() {
  return useSafeAreaEdges(EDGES);
}

export function SafeAreaProvider(props: { readonly children?: ReactNode }) {
  return props.children;
}

export function SafeAreaView(
  props: ViewProps & { readonly edges?: ReadonlyArray<(typeof EDGES)[number]> },
) {
  const { edges, children, ...view } = props;
  const { top, right, bottom, left } = useSafeAreaEdges(edges ?? EDGES);
  return (
    <View {...view}>
      <View
        style={{
          flex: 1,
          alignSelf: "stretch",
          paddingTop: top,
          paddingRight: right,
          paddingBottom: bottom,
          paddingLeft: left,
        }}
        {...(view.className ? { className: inheritedAlignment(view.className) } : {})}
      >
        {children}
      </View>
    </View>
  );
}

/** The content box between the insets keeps how the view lays its children out. */
function inheritedAlignment(className: string): string {
  return className
    .split(/\s+/)
    .filter((name) => /^(?:items|justify|gap)-|^flex-row/.test(name))
    .join(" ");
}
