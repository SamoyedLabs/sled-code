import type { FontAsset } from "nitro-ui-renderer";

import { t3Platform } from "../../platform/native.ts";

const fonts = new Map<string, FontAsset>();

/** Lets styles name `family`; native text views find the same face by its PostScript name. */
export function registerFont(family: string, asset: FontAsset): void {
  if (fonts.has(family)) return;
  fonts.set(family, asset);
  t3Platform().registerFontAsset(asset);
}

export const registeredFont = (family: string): FontAsset | undefined => fonts.get(family);
