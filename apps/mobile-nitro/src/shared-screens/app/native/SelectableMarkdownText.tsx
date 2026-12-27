import { Markdown } from "../../../features/markdown/Markdown.tsx";
import { markdownLinkPill } from "../../../features/markdown/markdownDocument.ts";
import type { MarkdownTextStyle } from "../../../features/markdown/markdownStyle.ts";

export type NativeMarkdownTextStyle = MarkdownTextStyle;

interface LinkCustomization {
  readonly label?: string;
  readonly color?: string;
  readonly chip?: { readonly accent?: string; readonly tintsIcon: boolean };
}

export interface SelectableMarkdownTextProps {
  readonly markdown: string;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly selectable?: boolean;
  readonly onLinkPress?: (href: string) => void;
  readonly linkCustomization?: (href: string) => LinkCustomization | undefined;
}

const LINK_TARGET = /\]\(\s*<?([^\s)>]+)/g;
// The renderer finds fonts by PostScript name; apps/mobile's Bots name Inter's faces its own way.
const FONT_NAMES: Readonly<Record<string, string>> = {
  Inter: "Inter-Regular",
};
const fontName = (family: string) => FONT_NAMES[family] ?? family;

/** Links the caller draws its own way, as the renderer's `linksJson`. */
function customLinks(props: SelectableMarkdownTextProps): string {
  const { linkCustomization } = props;
  if (linkCustomization === undefined || !props.markdown.includes("](")) return "";
  const urls = new Set(Array.from(props.markdown.matchAll(LINK_TARGET), (match) => match[1]!));
  const entries = [...urls].flatMap((url) => {
    const link = linkCustomization(url);
    if (link === undefined) return [];
    return [
      {
        url,
        color: link.color ?? link.chip?.accent ?? props.textStyle.linkColor,
        ...(link.chip ? { pill: markdownLinkPill(link.label ?? url) } : {}),
      },
    ];
  });
  return entries.length === 0 ? "" : JSON.stringify(entries);
}

export function SelectableMarkdownText(props: SelectableMarkdownTextProps) {
  const { color, strongColor, linkColor, fontSize, lineHeight, fontFamily, boldFontFamily } =
    props.textStyle;
  return (
    <Markdown
      text={props.markdown}
      textStyle={{
        color,
        strongColor,
        linkColor,
        fontSize,
        lineHeight,
        fontFamily: fontName(fontFamily),
        boldFontFamily: fontName(boldFontFamily),
      }}
      linksJson={customLinks(props)}
      selectable={props.selectable ?? true}
      {...(props.onLinkPress ? { onLinkPress: props.onLinkPress } : {})}
    />
  );
}
