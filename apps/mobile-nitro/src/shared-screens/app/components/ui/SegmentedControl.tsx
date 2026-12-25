import { SegmentedControl as CardSegmentedControl } from "mobile:components/ui/SegmentedControl.shared";

import { SegmentedControl as NativeSegmentedControl } from "../../../../ui/SegmentedControl.tsx";
import { View } from "../../../host/react-native/View.tsx";

export interface SegmentedControlProps<Value extends number | string> {
  readonly options: readonly {
    readonly value: Value;
    readonly label: string;
    readonly accessibilityLabel?: string;
  }[];
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
  readonly size?: "default" | "compact";
  readonly variant?: "standalone" | "card";
  readonly role?: "tab" | "button";
  readonly className?: string;
}

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  if (props.variant === "card") return <CardSegmentedControl {...props} />;
  return (
    <View {...(props.className === undefined ? {} : { className: props.className })}>
      <NativeSegmentedControl
        options={props.options}
        selected={props.selected}
        onSelect={props.onSelect}
        compact={props.size === "compact"}
      />
    </View>
  );
}
