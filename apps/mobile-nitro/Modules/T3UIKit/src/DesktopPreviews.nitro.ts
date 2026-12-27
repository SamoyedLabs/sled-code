import { iOS, type HybridObject } from "nitro-core";

export * from "#nitro/DesktopPreviews";

/** The last picture of each computer, which DesktopStreamView keeps on this device. */
@iOS({ language: "swift", implementation: { className: "HybridDesktopPreviews" } })
export declare class DesktopPreviews extends HybridObject {
  public constructor();
  /** Rejects when there is none. */
  load(computer: string): Promise<ArrayBuffer>;
  remove(computer: string): void;
}
