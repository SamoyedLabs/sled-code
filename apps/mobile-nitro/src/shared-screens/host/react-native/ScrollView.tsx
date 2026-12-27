import { ScrollDriver, type ScrollMetrics } from "app-sledkit";
import {
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  List,
  ListDataSource,
  type ListRenderers,
  ScrollView as NativeScrollView,
  ScrollViewContent,
  View as NativeView,
  type ViewSpec,
} from "nitro-ui-renderer";

import { KeyboardInset } from "../../../ui/KeyboardInset.tsx";
import { type FlatStyle, hostStyle, type StyleInput } from "../style.ts";
import type { AccessibilityProps, LayoutChangeEvent } from "./bindings.ts";
import { FlatView, type PointerEvents, useFlatStyle, View, type ViewProps } from "./View.tsx";

export interface NativeScrollEvent {
  readonly contentOffset: { readonly x: number; readonly y: number };
  readonly contentSize: { readonly width: number; readonly height: number };
  readonly layoutMeasurement: { readonly width: number; readonly height: number };
  readonly velocity: { readonly x: number; readonly y: number };
}
export interface ScrollEvent {
  readonly nativeEvent: NativeScrollEvent;
}
type ScrollHandler = (event: ScrollEvent) => void;

/** A handler for each phase, as Reanimated's `useAnimatedScrollHandler` takes them. */
export interface ScrollHandlers {
  readonly onScroll?: ScrollHandler;
  readonly onScrollBeginDrag?: ScrollHandler;
  readonly onScrollEndDrag?: ScrollHandler;
  readonly onMomentumScrollBegin?: ScrollHandler;
  readonly onMomentumScrollEnd?: ScrollHandler;
}

export interface ScrollViewInstance {
  scrollTo(target?: {
    readonly x?: number;
    readonly y?: number;
    readonly animated?: boolean;
  }): void;
  scrollToEnd(options?: { readonly animated?: boolean }): void;
  scrollToOffset(target: { readonly offset: number; readonly animated?: boolean }): void;
  flashScrollIndicators(): void;
}

interface EdgeInsets {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface RefreshControlProps {
  readonly refreshing: boolean;
  readonly onRefresh?: () => void;
  readonly tintColor?: string;
  readonly progressViewOffset?: number;
  readonly enabled?: boolean;
  readonly tintColorClassName?: string;
}

/** Read by the scroll view it is given to; draws nothing itself. */
export function RefreshControl(_props: RefreshControlProps) {
  return null;
}

export interface ScrollViewProps extends AccessibilityProps, Omit<ScrollHandlers, "onScroll"> {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: StyleInput;
  readonly contentContainerClassName?: string;
  readonly contentContainerStyle?: StyleInput;
  readonly horizontal?: boolean | null;
  readonly onScroll?: ScrollHandler | ScrollHandlers;
  readonly onContentSizeChange?: (width: number, height: number) => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly scrollEnabled?: boolean;
  readonly bounces?: boolean;
  readonly pagingEnabled?: boolean;
  readonly snapToInterval?: number;
  readonly contentInset?: EdgeInsets;
  readonly contentOffset?: { readonly x: number; readonly y: number };
  readonly contentInsetAdjustmentBehavior?: "automatic" | "scrollableAxes" | "never" | "always";
  readonly keyboardDismissMode?: "none" | "on-drag" | "interactive";
  readonly showsVerticalScrollIndicator?: boolean;
  readonly showsHorizontalScrollIndicator?: boolean;
  readonly refreshControl?: ReactElement;
  readonly pointerEvents?: PointerEvents;
  readonly gestureRecognizers?: ViewProps["gestureRecognizers"];
  readonly ref?: Ref<ScrollViewInstance>;
  /** Lifts the content above the keyboard. */
  readonly automaticallyAdjustKeyboardInsets?: boolean;
  // React Native props with no effect here.
  readonly keyboardShouldPersistTaps?: boolean | "always" | "never" | "handled";
  readonly scrollEventThrottle?: number;
  readonly scrollIndicatorInsets?: EdgeInsets;
  readonly nestedScrollEnabled?: boolean;
  readonly directionalLockEnabled?: boolean;
  readonly alwaysBounceVertical?: boolean;
  readonly alwaysBounceHorizontal?: boolean;
  readonly decelerationRate?: unknown;
  readonly maintainVisibleContentPosition?: unknown;
  readonly removeClippedSubviews?: boolean;
  readonly minimumZoomScale?: number;
  readonly maximumZoomScale?: number;
  readonly centerContent?: boolean;
  readonly testID?: string;
}

const END = 1e9;

const scrollEvent = (metrics: ScrollMetrics): ScrollEvent => ({
  nativeEvent: {
    contentOffset: { x: metrics.x, y: metrics.y },
    contentSize: { width: metrics.contentWidth, height: metrics.contentHeight },
    layoutMeasurement: { width: metrics.viewportWidth, height: metrics.viewportHeight },
    velocity: { x: metrics.velocityX, y: metrics.velocityY },
  },
});

const HANDLER_BY_KIND = {
  scroll: "onScroll",
  beginDrag: "onScrollBeginDrag",
  endDrag: "onScrollEndDrag",
  momentumBegin: "onMomentumScrollBegin",
  momentumEnd: "onMomentumScrollEnd",
} as const;

function refreshProps(control: ReactElement | undefined): RefreshControlProps | null {
  if (!isValidElement<RefreshControlProps>(control)) return null;
  return control.props.onRefresh ? control.props : null;
}

/** Gives a Nitro UI scroller React Native's imperative handle, events and native options. */
export function useScrollDriver(
  props: ScrollViewProps,
): (view: ViewSpec | null) => (() => void) | undefined {
  const driver = useRef<ScrollDriver | null>(null);
  const latest = useRef(props);
  const contentSize = useRef({ width: -1, height: -1 });
  useLayoutEffect(() => {
    latest.current = props;
  });
  const horizontal = props.horizontal === true;
  const [attach] = useState(() => (view: ViewSpec | null) => {
    if (view === null) return undefined;
    const next = new ScrollDriver(view);
    driver.current = next;
    let placed = false;
    const dispatch = (kind: string, metrics: ScrollMetrics) => {
      const current = latest.current;
      if (kind === "contentSize") {
        const { width, height } = contentSize.current;
        if (width !== metrics.contentWidth || height !== metrics.contentHeight) {
          contentSize.current = { width: metrics.contentWidth, height: metrics.contentHeight };
          current.onContentSizeChange?.(metrics.contentWidth, metrics.contentHeight);
        }
        // Content that fits never scrolls, so its first layout reports where it starts.
        if (!placed && metrics.viewportHeight > 0 && metrics.contentHeight > 0) {
          placed = true;
          dispatch("scroll", next.getMetrics());
        }
        return;
      }
      const name = HANDLER_BY_KIND[kind as keyof typeof HANDLER_BY_KIND];
      if (name === undefined) return;
      const phases = typeof current.onScroll === "object" ? current.onScroll : undefined;
      const handler = phases?.[name] ?? current[name];
      if (typeof handler === "function") handler(scrollEvent(metrics));
    };
    next.setOnEvent(dispatch);
    const offset = latest.current.contentOffset;
    if (offset) next.scrollTo(offset.x, offset.y, false);
    return () => {
      driver.current = null;
      next.detach();
    };
  });

  useImperativeHandle(
    props.ref,
    (): ScrollViewInstance => ({
      scrollTo: (target) =>
        driver.current?.scrollTo(target?.x ?? 0, target?.y ?? 0, target?.animated !== false),
      scrollToEnd: (options) =>
        driver.current?.scrollTo(
          horizontal ? END : 0,
          horizontal ? 0 : END,
          options?.animated !== false,
        ),
      scrollToOffset: ({ offset, animated }) =>
        driver.current?.scrollTo(
          horizontal ? offset : 0,
          horizontal ? 0 : offset,
          animated !== false,
        ),
      flashScrollIndicators: () => {},
    }),
    [horizontal],
  );

  const { scrollEnabled, bounces, pagingEnabled, snapToInterval, keyboardDismissMode } = props;
  useLayoutEffect(() => {
    driver.current?.setScrollEnabled(scrollEnabled !== false);
  }, [scrollEnabled]);
  useLayoutEffect(() => {
    if (bounces !== undefined) driver.current?.setBounces(bounces);
  }, [bounces]);
  useLayoutEffect(() => {
    if (pagingEnabled !== undefined) driver.current?.setPagingEnabled(pagingEnabled);
  }, [pagingEnabled]);
  useLayoutEffect(() => {
    if (snapToInterval !== undefined) driver.current?.setSnapInterval(snapToInterval);
  }, [snapToInterval]);
  useLayoutEffect(() => {
    if (keyboardDismissMode) driver.current?.setKeyboardDismissMode(keyboardDismissMode);
  }, [keyboardDismissMode]);
  const { top = 0, right = 0, bottom = 0, left = 0 } = props.contentInset ?? {};
  const inset = props.contentInset !== undefined;
  useLayoutEffect(() => {
    if (inset) driver.current?.setContentInsets(top, right, bottom, left);
  }, [inset, top, right, bottom, left]);
  const refresh = refreshProps(props.refreshControl);
  const canRefresh = refresh !== null && refresh.enabled !== false;
  const refreshing = refresh?.refreshing === true;
  const tint = refresh?.tintColor ?? "";
  useLayoutEffect(() => {
    if (!canRefresh) return;
    driver.current?.setRefresh(
      () => refreshProps(latest.current.refreshControl)?.onRefresh?.(),
      refreshing,
      tint,
    );
  }, [canRefresh, refreshing, tint]);
  useLayoutEffect(
    () => () => {
      if (canRefresh) driver.current?.setRefresh(undefined, false, "");
    },
    [canRefresh],
  );
  return attach;
}

/** The outer box: React Native scroll views fill the space they are given. */
function scrollerStyle(flat: FlatStyle): FlatStyle {
  const sized = ["flex", "flexGrow", "height", "maxHeight"].some((key) => flat[key] !== undefined);
  return sized ? flat : { flexGrow: 1, flexShrink: 1, flex: 1, ...flat };
}

export function ScrollView(props: ScrollViewProps) {
  return props.horizontal === true ? (
    <HorizontalScrollView {...props} />
  ) : (
    <VerticalScrollView {...props} />
  );
}

function VerticalScrollView(props: ScrollViewProps) {
  const flat = scrollerStyle(useFlatStyle(props.className, props.style));
  const content = hostStyle(
    useFlatStyle(props.contentContainerClassName, props.contentContainerStyle),
  );
  const attach = useScrollDriver(props);
  const [viewport, setViewport] = useState(0);
  // UIKit gives a scroll view's content no height to grow into, so `flexGrow` takes the viewport's.
  const grows = Number(content.layout.flexGrow ?? content.layout.flex ?? 0) > 0;
  const { flex: _flex, flexGrow: _grow, flexShrink: _shrink, ...contentLayout } = content.layout;
  const fitsContent = flat.maxHeight !== undefined && flat.height === undefined;
  const scroller = (
    <NativeScrollView
      ref={attach as Ref<never>}
      layout={fitsContent ? { flex: 0, flexShrink: 1 } : { flex: 1 }}
      contentInsetAdjustmentBehavior={props.contentInsetAdjustmentBehavior ?? "never"}
      showsVerticalScrollIndicator={props.showsVerticalScrollIndicator ?? true}
      {...(props.gestureRecognizers ? { gestureRecognizers: props.gestureRecognizers } : {})}
    >
      <ScrollViewContent layout={grows ? { ...contentLayout, minHeight: viewport } : contentLayout}>
        {props.children}
      </ScrollViewContent>
    </NativeScrollView>
  );
  const { onLayout } = props;
  const box: AccessibilityProps & ViewProps = {
    ...(props.pointerEvents ? { pointerEvents: props.pointerEvents } : {}),
    ...(onLayout || grows
      ? {
          onLayout: (event) => {
            if (grows) setViewport(event.nativeEvent.layout.height);
            onLayout?.(event);
          },
        }
      : {}),
  };
  if (fitsContent || props.automaticallyAdjustKeyboardInsets !== true) {
    return (
      <FlatView {...box} flat={flat}>
        {scroller}
      </FlatView>
    );
  }
  return (
    <FlatView {...box} flat={flat}>
      <KeyboardInset layout={{ flex: 1 }}>
        {scroller}
        {/* KeyboardInset rides its last child on the keyboard; an empty one leaves only the inset. */}
        <NativeView layout={{ height: 0 }} />
      </KeyboardInset>
    </FlatView>
  );
}

type Row = { row: { readonly content: ReactNode } };
const rowRenderers: ListRenderers<Row> = { row: ({ item }) => <>{item.data.content}</> };

// Nitro UI's layout holds a ScrollView's content to the viewport's width, so a sideways scroller is
// a native List with one cell, which is measured without a limit along its axis.
// A cell cannot measure taller than its List, so the List is taller than any row and gets clipped.
const MEASURING_HEIGHT = 1000;

function HorizontalScrollView(props: ScrollViewProps) {
  const flat = useFlatStyle(props.className, props.style);
  const contentStyle = useFlatStyle(props.contentContainerClassName, props.contentContainerStyle);
  const attach = useScrollDriver(props);
  const [height, setHeight] = useState<number | null>(null);
  const [rows] = useState(() => new ListDataSource<Row>());
  const knownHeight = [flat.height, flat.minHeight, contentStyle.height].find(
    (value): value is number => typeof value === "number",
  );
  // The native List owns its cell outside React, so each render hands it the current children.
  useEffect(() => {
    rows.replaceData([
      {
        type: "row",
        key: "content",
        data: {
          content: (
            <View
              style={[{ flexDirection: "row", alignSelf: "flex-start" }, contentStyle]}
              {...(knownHeight === undefined
                ? {
                    onLayout: (event: LayoutChangeEvent) =>
                      setHeight(event.nativeEvent.layout.height),
                  }
                : {})}
            >
              {props.children}
            </View>
          ),
        },
      },
    ]);
  });
  return (
    <FlatView
      {...(props.onLayout ? { onLayout: props.onLayout } : {})}
      {...(props.pointerEvents ? { pointerEvents: props.pointerEvents } : {})}
      flat={
        flat.flex === undefined
          ? { height: knownHeight ?? height ?? 1, overflow: "hidden", ...flat }
          : flat
      }
    >
      <NativeView
        ref={attach}
        layout={
          flat.flex === undefined && knownHeight === undefined
            ? { height: MEASURING_HEIGHT, flexShrink: 0 }
            : { flex: 1 }
        }
      >
        <List
          horizontal
          dataSource={rows}
          renderers={rowRenderers}
          showsHorizontalScrollIndicator={props.showsHorizontalScrollIndicator ?? true}
          layout={{ flex: 1 }}
          {...(props.gestureRecognizers ? { gestureRecognizers: props.gestureRecognizers } : {})}
        />
      </NativeView>
    </FlatView>
  );
}

export interface FlatListInstance<Item = unknown> extends ScrollViewInstance {
  scrollToIndex(target: { readonly index: number; readonly animated?: boolean }): void;
  readonly items?: ReadonlyArray<Item>;
}

export interface FlatListProps<Item> extends Omit<ScrollViewProps, "children" | "ref"> {
  readonly data: ReadonlyArray<Item> | null | undefined;
  readonly renderItem: (info: { readonly item: Item; readonly index: number }) => ReactNode;
  readonly keyExtractor?: (item: Item, index: number) => string;
  readonly getItemLayout?: (
    data: ReadonlyArray<Item> | null | undefined,
    index: number,
  ) => { readonly length: number; readonly offset: number };
  readonly initialScrollIndex?: number;
  readonly ListHeaderComponent?: ReactNode;
  readonly ListFooterComponent?: ReactNode;
  readonly ListEmptyComponent?: ReactNode;
  readonly ref?: Ref<FlatListInstance<Item>>;
  readonly initialNumToRender?: number;
  readonly windowSize?: number;
  readonly maxToRenderPerBatch?: number;
  readonly extraData?: unknown;
}

/** Renders every item: apps/mobile's shared screens page their data before a FlatList sees it. */
export function FlatList<Item>(props: FlatListProps<Item>) {
  const scroll = useRef<ScrollViewInstance>(null);
  const { data, getItemLayout, initialScrollIndex, renderItem, keyExtractor, ref, ...rest } = props;
  const latest = useRef({ data, getItemLayout });
  useLayoutEffect(() => {
    latest.current = { data, getItemLayout };
  });
  useImperativeHandle(
    ref,
    (): FlatListInstance<Item> => ({
      scrollTo: (target) => scroll.current?.scrollTo(target),
      scrollToEnd: (options) => scroll.current?.scrollToEnd(options),
      scrollToOffset: (target) => scroll.current?.scrollToOffset(target),
      flashScrollIndicators: () => {},
      scrollToIndex: ({ index, animated }) => {
        const layout = latest.current.getItemLayout?.(latest.current.data, index);
        if (layout) {
          scroll.current?.scrollToOffset({
            offset: layout.offset,
            ...(animated === undefined ? {} : { animated }),
          });
        }
      },
    }),
    [],
  );
  const initial =
    initialScrollIndex && getItemLayout
      ? getItemLayout(data, initialScrollIndex).offset
      : undefined;
  const started = useRef(false);
  return (
    <ScrollView
      {...rest}
      ref={scroll}
      onContentSizeChange={(width, height) => {
        if (!started.current && initial !== undefined) {
          started.current = true;
          scroll.current?.scrollToOffset({ offset: initial, animated: false });
        }
        props.onContentSizeChange?.(width, height);
      }}
    >
      {props.ListHeaderComponent}
      {data?.length
        ? data.map((item, index) => (
            <View key={keyExtractor?.(item, index) ?? String(index)}>
              {renderItem({ item, index })}
            </View>
          ))
        : props.ListEmptyComponent}
      {props.ListFooterComponent}
    </ScrollView>
  );
}
