import { type Ref, useLayoutEffect, useRef, useState } from "react";
import type { ViewSpec } from "nitro-ui-renderer";

import { viewTools } from "../tools.ts";

export interface LayoutChangeEvent {
  readonly nativeEvent: {
    readonly layout: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  };
}

export interface AccessibilityProps {
  readonly accessible?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly accessibilityRole?: string;
  readonly accessibilityState?: {
    readonly disabled?: boolean;
    readonly selected?: boolean;
    readonly checked?: boolean | "mixed";
    readonly expanded?: boolean;
    readonly busy?: boolean;
  };
  readonly accessibilityValue?: {
    readonly text?: string;
    readonly now?: number;
    readonly min?: number;
    readonly max?: number;
  };
  readonly accessibilityLiveRegion?: "none" | "polite" | "assertive";
  readonly accessibilityElementsHidden?: boolean;
  readonly accessibilityViewIsModal?: boolean;
  readonly accessibilityActions?: ReadonlyArray<{ readonly name: string; readonly label?: string }>;
  readonly onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  readonly onAccessibilityEscape?: () => void;
}

const TRAITS: Readonly<Record<string, string>> = {
  button: "button",
  link: "link",
  header: "header",
  image: "image",
  imagebutton: "button",
  adjustable: "adjustable",
  switch: "button",
  radio: "button",
  checkbox: "button",
  tab: "button",
  menuitem: "button",
  timer: "updatesFrequently",
};

/** Undoes an earlier description, such as `accessibilityElementsHidden` turning false. */
const UNDESCRIBED = {
  isElement: false,
  label: "",
  hint: "",
  value: "",
  traits: [],
  hidden: false,
  modal: false,
};

/** The VoiceOver description of a view, as one string so unchanged ones never reach native. */
function describeAccessibility(props: AccessibilityProps, element: boolean): string | null {
  const { accessibilityState: state, accessibilityValue: value } = props;
  const isElement = props.accessible ?? (element || props.accessibilityLabel !== undefined);
  const hidden = props.accessibilityElementsHidden === true;
  const modal = props.accessibilityViewIsModal === true;
  if (!isElement && !hidden && !modal) return null;
  const traits: string[] = [];
  const role = TRAITS[props.accessibilityRole ?? ""];
  if (role !== undefined) traits.push(role);
  if (state?.selected === true || state?.checked === true) traits.push("selected");
  if (state?.disabled === true) traits.push("notEnabled");
  return JSON.stringify({
    isElement,
    label: props.accessibilityLabel ?? "",
    hint: props.accessibilityHint ?? "",
    value:
      value?.text ??
      (value?.now === undefined
        ? ""
        : value.max === undefined
          ? String(value.now)
          : `${Math.round(((value.now - (value.min ?? 0)) / (value.max - (value.min ?? 0))) * 100)}%`),
    traits,
    hidden,
    modal,
  });
}

/** What a ref to a React Native view gives apps/mobile's screens. */
export class ViewInstance {
  constructor(readonly native: ViewSpec) {}

  getBoundingClientRect() {
    const { x, y, width, height } = this.native.getFrameInWindow();
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  }
}

function assignRef<A>(ref: Ref<A> | undefined, value: A | null): (() => void) | undefined {
  if (typeof ref === "function") {
    const cleanup = ref(value);
    return typeof cleanup === "function" ? cleanup : undefined;
  }
  if (ref) ref.current = value;
  return undefined;
}

/**
 * Attaches what React Native takes as props and Nitro UI does not: layout events, VoiceOver
 * descriptions, touch rules and a passive pressed state. Returns the view's ref callback.
 */
export function useNativeBindings<View extends ViewSpec>(
  props: AccessibilityProps & {
    readonly ref?: Ref<ViewInstance>;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
  },
  options: {
    readonly boxNone?: boolean;
    readonly reachesOutsideParent?: boolean;
    readonly element?: boolean;
    /** Announced when it changes, for `accessibilityLiveRegion` text. */
    readonly liveText?: string;
    readonly onPressedChange?: (pressed: boolean) => void;
    /** The gestures on this view run together with those around it, such as a list's scrolling. */
    readonly gesturesSimultaneous?: boolean;
    readonly onAttach?: (view: View) => () => void;
  } = {},
): (view: View | null) => () => void {
  const native = useRef<View | null>(null);
  const latest = useRef({ props, options });
  useLayoutEffect(() => {
    latest.current = { props, options };
  });
  const [attach] = useState(() => (view: View | null) => {
    if (view === null) return () => {};
    native.current = view;
    const { ref } = latest.current.props;
    const cleanup = ref ? assignRef(ref, new ViewInstance(view)) : undefined;
    const detach = latest.current.options.onAttach?.(view);
    return () => {
      detach?.();
      native.current = null;
      if (cleanup) cleanup();
      else assignRef(latest.current.props.ref, null);
    };
  });

  const observesLayout = props.onLayout !== undefined;
  useLayoutEffect(() => {
    const view = native.current;
    if (!observesLayout || view === null) return;
    const subscription = viewTools().observeFrame(view, (x, y, width, height) => {
      latest.current.props.onLayout?.({ nativeEvent: { layout: { x, y, width, height } } });
    });
    return () => subscription.remove();
  }, [observesLayout]);

  const observesPress = options.onPressedChange !== undefined;
  useLayoutEffect(() => {
    const view = native.current;
    if (!observesPress || view === null) return;
    const subscription = viewTools().observePress(view, (pressed) =>
      latest.current.options.onPressedChange?.(pressed),
    );
    return () => subscription.remove();
  }, [observesPress]);

  const boxNone = options.boxNone === true;
  useLayoutEffect(() => {
    const view = native.current;
    if (!boxNone || view === null) return;
    viewTools().setBoxNone(view, true);
    return () => viewTools().setBoxNone(view, false);
  }, [boxNone]);

  const reachesOutside = options.reachesOutsideParent === true;
  useLayoutEffect(() => {
    const view = native.current;
    if (!reachesOutside || view === null) return;
    viewTools().setReachesOutsideParent(view, true);
    return () => viewTools().setReachesOutsideParent(view, false);
  }, [reachesOutside]);

  const simultaneous = options.gesturesSimultaneous === true;
  useLayoutEffect(() => {
    if (simultaneous && native.current) viewTools().setGesturesSimultaneous(native.current, true);
  }, [simultaneous]);

  const accessibility = describeAccessibility(props, options.element === true);
  const described = useRef(false);
  useLayoutEffect(() => {
    if (native.current === null || (accessibility === null && !described.current)) return;
    described.current = accessibility !== null;
    viewTools().setAccessibility(
      native.current,
      accessibility === null ? UNDESCRIBED : JSON.parse(accessibility),
    );
  }, [accessibility]);

  const names = [
    ...(props.accessibilityActions ?? []).map((action) => action.name),
    ...(props.onAccessibilityEscape ? ["escape"] : []),
  ].join("\n");
  const labels = (props.accessibilityActions ?? []).map((action) => action.label ?? "").join("\n");
  useLayoutEffect(() => {
    const view = native.current;
    if (names === "" || view === null) return;
    const actionNames = names.split("\n");
    const actionLabels = labels.split("\n");
    viewTools().setAccessibilityActions(
      view,
      actionNames,
      actionNames.map((_, index) => actionLabels[index] ?? ""),
      (actionName) => {
        const current = latest.current.props;
        if (actionName === "escape" && current.onAccessibilityEscape)
          current.onAccessibilityEscape();
        else current.onAccessibilityAction?.({ nativeEvent: { actionName } });
      },
    );
    return () => viewTools().setAccessibilityActions(view, [], [], undefined);
  }, [names, labels]);

  const live = props.accessibilityLiveRegion;
  const announced =
    live === "polite" || live === "assertive"
      ? (options.liveText ?? props.accessibilityLabel)
      : undefined;
  // Live regions speak through VoiceOver's announcement API.
  useLayoutEffect(() => {
    if (announced) viewTools().announce(announced);
  }, [announced]);

  return attach;
}
