import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/DatePickerView";

/** A UIDatePicker for a day or a time of day, in the phone's own time zone. */
@iOS({ language: "swift", implementation: { className: "HybridDatePickerView" } })
export declare class DatePickerView extends View {
  /** `date` or `time`; `wheels` spins in place, otherwise a tap opens the picker. */
  public constructor(mode: string, wheels: boolean);
  /** Milliseconds since 1970. */
  value: number;
  /** The latest moment that can be picked; 0 is no limit. */
  maximum: number;
  accessibilityTitle: string;
  setOnChange(listener: ((value: number) => void) | undefined): void;
}
