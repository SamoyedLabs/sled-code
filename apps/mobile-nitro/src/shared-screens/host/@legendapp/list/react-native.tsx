import { type ComponentType, useState } from "react";

import { FlatList, type FlatListProps, type ScrollEvent } from "../../react-native/ScrollView.tsx";

const PAGE = 20;
const AHEAD = 1.5;

/** Renders the first items and adds more as the end comes near, keeping those already drawn. */
export function LegendList<Item>(
  props: FlatListProps<Item> & {
    readonly estimatedItemSize?: number;
    readonly renderScrollComponent?: ComponentType<never>;
  },
) {
  const {
    data,
    onScroll,
    estimatedItemSize: _size,
    renderScrollComponent: _component,
    ...rest
  } = props;
  const [count, setCount] = useState(PAGE);
  const total = data?.length ?? 0;
  return (
    <FlatList<Item>
      {...rest}
      data={data?.slice(0, count)}
      onScroll={(event: ScrollEvent) => {
        if (typeof onScroll === "function") onScroll(event);
        const { contentOffset, contentSize, layoutMeasurement: viewport } = event.nativeEvent;
        const left = contentSize.height - contentOffset.y - viewport.height;
        if (count < total && left < viewport.height * AHEAD) setCount(count + PAGE);
      }}
    />
  );
}
