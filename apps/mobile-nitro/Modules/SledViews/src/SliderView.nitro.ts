import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/SliderView";

/** A UISlider that moves in steps and reports a value once the finger lifts. */
@iOS({ language: "swift", implementation: { className: "HybridSliderView" } })
export declare class SliderView extends View {
  public constructor();
  minimum: number;
  maximum: number;
  step: number;
  value: number;
  enabled: boolean;
  /** A CSS color. */
  tintColor: string;
  accessibilityTitle: string;
  accessibilityValueText: string;
  setOnCommit(listener: ((value: number) => void) | undefined): void;
}
