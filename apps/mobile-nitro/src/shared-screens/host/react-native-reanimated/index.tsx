import {
  type ComponentType,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { type StyleProps, viewPropsSetters, type ViewRef } from "nitro-ui-renderer";

import { makeSharedValue, type SharedValue, watch } from "../animation.ts";
import { type AnimatedProps, AnimatedStyle, resolveAnimated } from "../animated.ts";
import { useReduceMotionSetting } from "../react-native/apis.ts";
import { Image } from "../react-native/Image.tsx";
import {
  FlatList,
  type FlatListProps,
  ScrollView,
  type ScrollHandlers,
  type ScrollEvent,
  type NativeScrollEvent,
} from "../react-native/ScrollView.tsx";
import { Text } from "../react-native/Text.tsx";
import { FlatView, useFlatStyle, type ViewProps } from "../react-native/View.tsx";
import { flattenStyle, type FlatStyle, hostStyle, solidStyle, type StyleInput } from "../style.ts";

export {
  cancelAnimation,
  cubicBezier,
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  makeSharedValue as makeMutable,
  ReduceMotion,
  type SharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "../animation.ts";

export const useReducedMotion = useReduceMotionSetting;

export function useSharedValue<A>(initial: A): SharedValue<A> {
  const [value] = useState(() => makeSharedValue(initial));
  return value;
}

export function useDerivedValue<A>(compute: () => A): SharedValue<A> {
  const [source] = useState(() => new AnimatedStyle(compute));
  const [value] = useState(() => makeSharedValue(compute()));
  useLayoutEffect(() => source.update(compute));
  useLayoutEffect(() => watch(() => value.set(source.read())), [source, value]);
  return value;
}

function useWorklet<A extends object>(compute: () => A): AnimatedStyle<A> {
  const [handle] = useState(() => new AnimatedStyle(compute));
  // A new closure may hold new props, so whoever draws this handle reads it again.
  useLayoutEffect(() => handle.update(compute));
  return handle;
}

export const useAnimatedStyle: (compute: () => FlatStyle) => StyleInput = useWorklet;
export const useAnimatedProps: (compute: () => FlatStyle) => AnimatedProps = useWorklet;

type WorkletScrollHandler = (event: NativeScrollEvent) => void;
export function useAnimatedScrollHandler(
  handlers:
    | WorkletScrollHandler
    | {
        readonly onScroll?: WorkletScrollHandler;
        readonly onBeginDrag?: WorkletScrollHandler;
        readonly onEndDrag?: WorkletScrollHandler;
        readonly onMomentumBegin?: WorkletScrollHandler;
        readonly onMomentumEnd?: WorkletScrollHandler;
      },
): ScrollHandlers {
  const phases = typeof handlers === "function" ? { onScroll: handlers } : handlers;
  const adapt = (handler: WorkletScrollHandler | undefined) =>
    handler ? { run: (event: ScrollEvent) => handler(event.nativeEvent) } : undefined;
  const scroll = adapt(phases.onScroll);
  const beginDrag = adapt(phases.onBeginDrag);
  const endDrag = adapt(phases.onEndDrag);
  const momentumBegin = adapt(phases.onMomentumBegin);
  const momentumEnd = adapt(phases.onMomentumEnd);
  return {
    ...(scroll ? { onScroll: scroll.run } : {}),
    ...(beginDrag ? { onScrollBeginDrag: beginDrag.run } : {}),
    ...(endDrag ? { onScrollEndDrag: endDrag.run } : {}),
    ...(momentumBegin ? { onMomentumScrollBegin: momentumBegin.run } : {}),
    ...(momentumEnd ? { onMomentumScrollEnd: momentumEnd.run } : {}),
  };
}

/** Style keys UIKit can change without laying the screen out again. */
const DIRECT_KEYS = new Set(["opacity", "transform", "backgroundColor", "borderRadius"]);

function needsLayout(from: FlatStyle, to: FlatStyle): boolean {
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (Object.is(from[key], to[key]) || DIRECT_KEYS.has(key)) continue;
    if (JSON.stringify(from[key]) !== JSON.stringify(to[key])) return true;
  }
  return false;
}

export interface AnimatedViewProps extends ViewProps {
  // Layout animations have no counterpart: these views appear, move and leave at once.
  readonly entering?: unknown;
  readonly exiting?: unknown;
  readonly layout?: unknown;
}

function AnimatedView(props: AnimatedViewProps) {
  const [version, rerender] = useReducer((count: number) => count + 1, 0);
  const className = useFlatStyle(props.className, undefined);
  const { style } = props;
  const flat = resolveStyle(className, style, version);
  const native = useRef<ViewRef | null>(null);
  // What the native view shows, which runs ahead of React while a value animates.
  const shown = useRef<StyleProps>({});
  const onAttach = useCallback((view: ViewRef) => {
    native.current = view;
    return () => {
      native.current = null;
    };
  }, []);
  const rendered = useRef<StyleProps>({});
  useLayoutEffect(() => {
    const next = hostStyle(flat).style;
    // React set only what changed since its own last render; the rest kept its animated value.
    const view = native.current;
    const merged: Record<string, unknown> = { ...shown.current };
    const before = rendered.current as Record<string, unknown>;
    for (const key of new Set([...Object.keys(before), ...Object.keys(next)])) {
      const value = (next as Record<string, unknown>)[key];
      if (!Object.is(before[key], value)) merged[key] = value;
    }
    rendered.current = next;
    shown.current = merged as StyleProps;
    return watch(() => {
      const current = resolveStyle(className, style, 0);
      if (needsLayout(flat, current)) return rerender();
      const target = hostStyle(current).style;
      if (view === null) return;
      viewPropsSetters.style?.(view, solidStyle(target), solidStyle(shown.current));
      shown.current = target;
    });
  }, [flat, className, style]);
  return <FlatView {...props} flat={flat} onAttach={onAttach} />;
}

/** `version` stands for the shared values read here, which React cannot see change. */
function resolveStyle(className: FlatStyle, style: StyleInput, _version: number): FlatStyle {
  return { ...className, ...flattenStyle(resolveAnimated(style)) };
}

interface AnimatableProps {
  readonly style?: StyleInput;
  readonly animatedProps?: AnimatedProps;
}

/** A component that takes animated styles and props, re-rendered as they change. */
function createAnimatedComponent<Props extends object>(
  Component: ComponentType<Props> & { readonly drawsAnimatedProps?: boolean },
): ComponentType<Props & AnimatableProps> {
  if (Component.drawsAnimatedProps === true) {
    return Component as ComponentType<Props & AnimatableProps>;
  }
  return function AnimatedComponent(props: Props & AnimatableProps) {
    const [version, rerender] = useReducer((count: number) => count + 1, 0);
    const { animatedProps, style } = props;
    const resolved = resolveProps(style, animatedProps, version);
    const key = JSON.stringify(resolved);
    useEffect(
      () =>
        watch(() => {
          if (JSON.stringify(resolveProps(style, animatedProps, 0)) !== key) rerender();
        }),
      [style, animatedProps, key],
    );
    return (
      <Component
        {...props}
        {...resolved.props}
        {...(resolved.style === undefined ? {} : { style: resolved.style })}
      />
    );
  };
}

function resolveProps(
  style: StyleInput,
  animatedProps: AnimatedProps | undefined,
  _version: number,
) {
  return {
    style: style === undefined ? undefined : flattenStyle(resolveAnimated(style)),
    props: animatedProps instanceof AnimatedStyle ? (animatedProps.read() as FlatStyle) : {},
  };
}

class LayoutAnimation {
  duration = () => this;
  delay = () => this;
  easing = () => this;
  springify = () => this;
  reduceMotion = () => this;
  withCallback = () => this;
}
export const LinearTransition = new LayoutAnimation();
export const SlideOutUp = new LayoutAnimation();
export const FadeIn = new LayoutAnimation();
export const FadeOut = new LayoutAnimation();

export function useAnimatedRef<A>(): Ref<A> {
  return useRef<A>(null);
}

const Animated = {
  View: AnimatedView,
  Text: createAnimatedComponent(Text),
  Image: createAnimatedComponent(Image),
  ScrollView: createAnimatedComponent(ScrollView),
  FlatList: FlatList as <Item>(props: FlatListProps<Item>) => ReturnType<typeof FlatList<Item>>,
  createAnimatedComponent,
};
export default Animated;
