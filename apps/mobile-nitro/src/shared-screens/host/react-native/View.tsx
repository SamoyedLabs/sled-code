import type { ReactNode, Ref } from "react";
import {
  View as NativeView,
  type ViewProps as NativeViewProps,
  type ViewRef,
} from "nitro-ui-renderer";

import { useStyleEnvironment } from "../environment.ts";
import {
  type BorderEdge,
  flattenStyle,
  type FlatStyle,
  hostStyle,
  parseClassName,
  type StyleInput,
} from "../style.ts";
import {
  type AccessibilityProps,
  type LayoutChangeEvent,
  useNativeBindings,
  type ViewInstance,
} from "./bindings.ts";

export type PointerEvents = "auto" | "none" | "box-none" | "box-only";

export interface ViewProps extends AccessibilityProps {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: StyleInput;
  readonly pointerEvents?: PointerEvents;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  /** Nitro UI recognizers, as GestureDetector and Pressable attach them. */
  readonly gestureRecognizers?: NativeViewProps["gestureRecognizers"];
  readonly gesturesSimultaneous?: boolean;
  readonly ref?: Ref<ViewInstance>;
  // React Native props with no effect here.
  readonly collapsable?: boolean;
  readonly importantForAccessibility?: string;
  readonly nativeID?: string;
  readonly testID?: string;
}

/** The flattened style of a class name with inline style over it. */
export function useFlatStyle(
  className: string | undefined,
  style: StyleInput,
  pressed = false,
): FlatStyle {
  const { base, active } = parseClassName(className, useStyleEnvironment());
  return { ...base, ...(pressed ? active : undefined), ...flattenStyle(style) };
}

function edgeLayout(edge: BorderEdge) {
  const along = edge.side === "top" || edge.side === "bottom";
  return {
    position: "absolute" as const,
    ...(edge.side === "bottom" ? {} : { top: 0 }),
    ...(edge.side === "top" ? {} : { bottom: 0 }),
    ...(edge.side === "right" ? {} : { left: 0 }),
    ...(edge.side === "left" ? {} : { right: 0 }),
    ...(along ? { height: edge.width } : { width: edge.width }),
  };
}

export function BorderEdges(props: { readonly edges: ReadonlyArray<BorderEdge> }) {
  return props.edges.map((edge) => (
    <NativeView
      key={edge.side}
      isUserInteractionEnabled={false}
      layout={edgeLayout(edge)}
      style={{ background: edge.color }}
    />
  ));
}

export function View(props: ViewProps) {
  const flat = useFlatStyle(props.className, props.style);
  return <FlatView {...props} flat={flat} />;
}

const reachesOutsideParent = (flat: FlatStyle) =>
  flat.position === "absolute" &&
  [flat.top, flat.right, flat.bottom, flat.left].some(
    (offset) => typeof offset === "number" && offset < 0,
  );

/** A View whose style is already flattened. */
export function FlatView(
  props: Omit<ViewProps, "className" | "style"> & {
    readonly flat: FlatStyle;
    readonly element?: boolean;
    readonly onPressedChange?: (pressed: boolean) => void;
    readonly onAttach?: (view: ViewRef) => () => void;
  },
) {
  const { layout, style, edges, hidden, pointerEvents: stylePointerEvents } = hostStyle(props.flat);
  const pointerEvents = props.pointerEvents ?? stylePointerEvents;
  const ref = useNativeBindings(props, {
    boxNone: pointerEvents === "box-none",
    reachesOutsideParent: reachesOutsideParent(props.flat),
    element: props.element === true,
    gesturesSimultaneous: props.gesturesSimultaneous === true,
    ...(props.onPressedChange ? { onPressedChange: props.onPressedChange } : {}),
    ...(props.onAttach ? { onAttach: props.onAttach } : {}),
  });
  if (hidden) return null;
  return (
    <NativeView
      ref={ref}
      layout={layout}
      style={style}
      isUserInteractionEnabled={pointerEvents !== "none"}
      {...(props.gestureRecognizers ? { gestureRecognizers: props.gestureRecognizers } : {})}
    >
      {props.children}
      {edges.length === 0 ? null : <BorderEdges edges={edges} />}
    </NativeView>
  );
}
