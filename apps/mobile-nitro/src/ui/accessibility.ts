import type { ViewTools } from "app-sledkit";
import { Platform } from "nitro-ui-core";
import type { View } from "nitro-ui-renderer/hybrids";
import { type RefObject, useLayoutEffect } from "react";

import { viewTools } from "../shared-screens/host/tools.ts";

/** `ViewTools` is iOS only. */
export function iosViewTools(): ViewTools | null {
  return Platform.OS === "ios" ? viewTools() : null;
}

export interface ControlAccessibility {
  /** Without one, VoiceOver reads the text inside. */
  readonly label?: string | undefined;
  /** Spoken after the label, such as a switch's On or Off. */
  readonly value?: string | undefined;
  readonly selected?: boolean | undefined;
  readonly disabled?: boolean | undefined;
}

/** Announces a view and everything in it as one button. `null` leaves the view as it is. */
export function useControlAccessibility(
  ref: RefObject<View | null>,
  control: ControlAccessibility | null,
): void {
  const described = control !== null;
  const label = control?.label ?? "";
  const value = control?.value ?? "";
  const selected = control?.selected === true;
  const disabled = control?.disabled === true;
  useLayoutEffect(() => {
    if (!described || ref.current === null) return;
    iosViewTools()?.setAccessibility(ref.current, {
      isElement: true,
      label,
      hint: "",
      value,
      traits: ["button", ...(selected ? ["selected"] : []), ...(disabled ? ["notEnabled"] : [])],
      hidden: false,
      modal: false,
    });
  }, [described, disabled, label, ref, selected, value]);
}
