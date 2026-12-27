import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/DesktopStreamView";

@iOS({ language: "swift", implementation: { className: "HybridDesktopStreamView" } })
export declare class DesktopStreamView extends View {
  public constructor();
  streamRequest(json: string): Promise<string>;
  setOnState(listener: ((state: string) => void) | undefined): void;
}
