import { DatePickerView } from "app-sledkit";
import { type SharedViewProps, registerView, viewPropsSetters } from "nitro-ui-renderer";
import { useLayoutEffect, useRef, useState } from "react";

interface NativeDatePickerProps extends SharedViewProps {
  readonly value: number;
  readonly maximum: number;
  readonly accessibilityTitle: string;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    SledDatePickerView: { view: DatePickerView; props: NativeDatePickerProps };
    SledTimeWheelView: { view: DatePickerView; props: NativeDatePickerProps };
  }
}

const setters = {
  ...viewPropsSetters,
  value: (view: DatePickerView, value: number) => {
    view.value = value;
  },
  maximum: (view: DatePickerView, value: number) => {
    view.maximum = value;
  },
  accessibilityTitle: (view: DatePickerView, value: string) => {
    view.accessibilityTitle = value;
  },
};
const DayPicker = registerView(
  "SledDatePickerView",
  () => new DatePickerView("date", false),
  setters,
);
const TimeWheel = registerView(
  "SledTimeWheelView",
  () => new DatePickerView("time", true),
  setters,
);

/** A compact day picker, or time wheels. */
export function DatePicker(props: {
  readonly mode: "date" | "time";
  readonly value: Date;
  readonly maximum?: Date;
  readonly accessibilityLabel: string;
  readonly layout: SharedViewProps["layout"];
  readonly onChange: (value: Date) => void;
}) {
  const latest = useRef(props.onChange);
  useLayoutEffect(() => {
    latest.current = props.onChange;
  });
  const [attach] = useState(() => (view: DatePickerView | null) => {
    if (view === null) return;
    view.setOnChange((value) => latest.current(new Date(value)));
    return () => view.setOnChange(undefined);
  });
  const Native = props.mode === "time" ? TimeWheel : DayPicker;
  return (
    <Native
      layout={props.layout}
      value={props.value.getTime()}
      maximum={props.maximum?.getTime() ?? 0}
      accessibilityTitle={props.accessibilityLabel}
      ref={attach}
    />
  );
}
