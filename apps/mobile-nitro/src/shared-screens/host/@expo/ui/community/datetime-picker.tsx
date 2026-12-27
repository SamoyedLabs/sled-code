import { DatePicker } from "../../../DatePicker.tsx";
import { flattenStyle, hostStyle, type StyleInput } from "../../../style.ts";

/** apps/mobile only uses the time wheels. */
export default function DateTimePicker(props: {
  readonly value: Date;
  readonly mode: "time";
  readonly display?: string;
  readonly style?: StyleInput;
  readonly accessibilityLabel?: string;
  readonly onValueChange?: (event: undefined, value: Date) => void;
  readonly onDismiss?: () => void;
}) {
  return (
    <DatePicker
      mode={props.mode}
      value={props.value}
      layout={hostStyle(flattenStyle(props.style)).layout}
      accessibilityLabel={props.accessibilityLabel ?? ""}
      onChange={(value) => props.onValueChange?.(undefined, value)}
    />
  );
}
