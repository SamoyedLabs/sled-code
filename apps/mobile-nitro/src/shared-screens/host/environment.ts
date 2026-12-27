import { DEFAULT_BASE_FONT_SIZE, normalizeBaseFontSize } from "../../state/preferences.logic.ts";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { type Theme, useTheme } from "../../ui/theme.ts";
import type { StyleEnvironment } from "./style.ts";

const environments = new WeakMap<Theme, Map<number, StyleEnvironment>>();

/** The theme and text size apps/mobile's class names resolve against. One object per pair. */
export function useStyleEnvironment(): StyleEnvironment {
  const theme = useTheme();
  const { appearance } = useAppearanceTypography();
  const textScale = normalizeBaseFontSize(appearance.baseFontSize) / DEFAULT_BASE_FONT_SIZE;
  let byScale = environments.get(theme);
  if (byScale === undefined) environments.set(theme, (byScale = new Map()));
  let environment = byScale.get(textScale);
  if (environment === undefined) {
    environment = { variables: theme.variables, textScale };
    byScale.set(textScale, environment);
  }
  return environment;
}
