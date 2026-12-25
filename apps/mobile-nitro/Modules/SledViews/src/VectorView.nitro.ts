import { iOS } from "nitro-core";
import type { ImageLoader, View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/VectorView";

/**
 * Draws a small vector scene with Core Graphics, for the SVG elements apps/mobile's screens use.
 *
 * The scene is JSON: `{ "viewBox": [x, y, w, h] | null, "nodes": Node[] }`. Each node may carry
 * `m` (an affine matrix `[a, b, c, d, e, f]`) and `o` (opacity, applied to the node as a group):
 * - `{ "t": "g", "clip"?: string, "c": Node[] }`, where `clip` is SVG path data in the group's space.
 * - `{ "t": "p", "d": string, "fill"?: Paint, "fillRule"?: "evenodd", "stroke"?: Paint, "width"?: number, "cap"?: string, "join"?: string, "dash"?: number[], "dashOffset"?: number }`,
 *   with any SVG path data, including arcs and relative commands.
 * - `{ "t": "i", "src": string, "x", "y", "w", "h", "fit": "none" | "meet" }`, where `src` names a
 *   picture given to `setImage`. `none` stretches.
 * A Paint is a CSS color, or `{ "x1", "y1", "x2", "y2", "stops": [offset, cssColor][] }` with
 * points as fractions of the shape's bounding box.
 *
 * A viewBox scales to fit and centers, like SVG's default `xMidYMid meet`. Redraws only when the
 * scene, a picture or the size changes. It never takes touches.
 */
@iOS({ language: "swift", implementation: { className: "HybridVectorView" } })
export declare class VectorView extends View {
  public constructor();
  setScene(json: string): void;
  setImage(name: string, image: ImageLoader): void;
  /** Draws outside the bounds too, as `overflow: visible` does. */
  overflowVisible: boolean;
}
