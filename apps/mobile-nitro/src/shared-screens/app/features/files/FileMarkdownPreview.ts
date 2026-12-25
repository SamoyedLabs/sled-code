import { resolveNativeMarkdownTypography } from "mobile:lib/appearancePreferences";

import { useAppearanceTypography } from "../../../../ui/fonts.ts";
import { useTheme } from "../../../../ui/theme.ts";

/** The text style apps/mobile's bot messages start from. */
export function useMarkdownPreviewStyles() {
  const { appearance, nativeUiFonts, nativeMonoFont } = useAppearanceTypography();
  const { variables } = useTheme();
  const { fontSize, lineHeight } = resolveNativeMarkdownTypography(appearance.baseFontSize);
  return {
    nativeTextStyle: {
      color: variables["--color-md-body"],
      strongColor: variables["--color-md-strong"],
      linkColor: variables["--color-md-link"],
      fontSize,
      lineHeight,
      fontFamily: nativeUiFonts.regular,
      boldFontFamily: nativeUiFonts.bold,
      monoFontFamily: nativeMonoFont,
    },
  };
}
