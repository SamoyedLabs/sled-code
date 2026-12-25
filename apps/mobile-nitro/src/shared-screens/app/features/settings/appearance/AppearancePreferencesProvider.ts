import { useAtomValue } from "@effect/atom-react";

import { preferencesAtom } from "../../../../../state/preferences.ts";
import { useAppearanceTypography } from "../../../../../ui/fonts.ts";
import { useTheme } from "../../../../../ui/theme.ts";

/** The part of apps/mobile's appearance context its shared screens read. */
export function useAppearancePreferences() {
  const theme = useTheme();
  const { appearance, fontId, monoFontId, nativeUiFonts, nativeMonoFont } =
    useAppearanceTypography();
  const themeId = useAtomValue(preferencesAtom, (preferences) =>
    theme.appearance === "dark" ? preferences.darkThemeId : preferences.lightThemeId,
  );
  return {
    appearance,
    themeId,
    themeAppearance: theme.appearance,
    themeVariables: theme.variables,
    systemColorsActive: false,
    fontId,
    fontFamilies: nativeUiFonts,
    monoFontId,
    monoFontFamily: nativeMonoFont,
    isReady: true,
  };
}
