import { getLocale, t } from "gt-i18n";
import { getI18nCache } from "gt-i18n/internal";
import { isValidElement, type ReactNode } from "react";

import { m, useLocale, useMessages as useNitroMessages } from "../../i18n/messages.ts";
import { readText, type TextSource } from "./react-native/Text.tsx";

export {
  isMsg,
  mSource,
  msg,
  num,
  ordinal,
  part,
  plural,
  select,
  t,
  type GT,
  type M,
  type Msg,
} from "gt-i18n";
export { useLocale, useMessages } from "../../i18n/messages.ts";

const byLocale = new Map<string, typeof t>();

/** `gt` for the current language: a new function per language, so memoized output follows it. */
export function useGT(): typeof t {
  const locale = useLocale();
  let gt = byLocale.get(locale);
  if (gt === undefined) {
    gt = ((...args: Parameters<typeof t>) => t(...args)) as typeof t;
    byLocale.set(locale, gt);
  }
  return gt;
}

export const getMessages = async () => m;

export function Var(props: { readonly children?: ReactNode }) {
  return <>{props.children}</>;
}

type Piece = string | { readonly i: number; readonly v: "v" };

/** Translates a JSX message made of text and `<Var>`s, the only kind apps/mobile's screens write. */
function translate(children: ReactNode): string {
  const values: ReactNode[] = [];
  const pieces = (Array.isArray(children) ? children : [children]).map(
    (child: ReactNode): Piece => {
      if (!isValidElement<{ readonly children?: ReactNode }>(child)) return String(child ?? "");
      values.push(child.props.children);
      return { i: values.length, v: "v" };
    },
  );
  const content = Array.isArray(children) ? pieces : pieces[0]!;
  const target = (getI18nCache().lookupTranslation(
    getLocale(),
    content as never,
    {
      $format: "JSX",
    } as never,
  ) ?? content) as Piece | readonly Piece[];
  return (Array.isArray(target) ? (target as readonly Piece[]) : [target as Piece])
    .map((piece) => (typeof piece === "string" ? piece : readText(values[piece.i - 1])))
    .join("");
}

export const T: TextSource<{ readonly children?: ReactNode }> = (props) => {
  useNitroMessages();
  return translate(props.children);
};
// Text joins its children into one string, so it reads the translation without rendering this.
T.readText = (props) => translate(props.children);
