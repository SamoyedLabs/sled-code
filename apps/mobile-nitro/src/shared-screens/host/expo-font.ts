import type { FontAsset } from "nitro-ui-renderer";
import { useState } from "react";

import { registerFont } from "./fontRegistry.ts";

/** A `require`d font is its module, whose default export is the asset. */
type RequiredFont = FontAsset | { readonly default: FontAsset };

export function useFonts(fonts: Readonly<Record<string, RequiredFont>>): readonly [boolean] {
  // Bundled fonts load at once, so the first frame already draws with them.
  useState(() => {
    for (const [family, font] of Object.entries(fonts)) {
      registerFont(family, typeof font === "string" ? font : font.default);
    }
  });
  return [true];
}
