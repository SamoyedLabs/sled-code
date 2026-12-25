import { flattenThemeColor, themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import type { ColorValue, FontWeight, StyleProps, TextProps, ViewProps } from "nitro-ui-renderer";

import { MONO_FONT_ASSETS } from "../../ui/fonts.ts";
import { registeredFont } from "./fontRegistry.ts";

/** A flattened React Native style. Values stay untyped: they come from apps/mobile's own styles. */
export type FlatStyle = Record<string, unknown>;
export type StyleInput = object | false | null | undefined | "" | 0 | ReadonlyArray<StyleInput>;

export interface StyleEnvironment {
  readonly variables: Readonly<Record<string, string>>;
  /** Appearance's text size over the default one. */
  readonly textScale: number;
}

type Layout = NonNullable<ViewProps["layout"]>;

export interface BorderEdge {
  readonly side: "top" | "right" | "bottom" | "left";
  readonly width: number;
  readonly color: string;
}

export interface HostStyle {
  readonly layout: Layout;
  readonly style: StyleProps;
  /** Nitro UI draws one uniform border, so single edges are drawn as lines inside the view. */
  readonly edges: ReadonlyArray<BorderEdge>;
  readonly hidden: boolean;
  readonly pointerEvents: string | undefined;
}

export type HostTextStyle = Pick<
  TextProps,
  "color" | "font" | "fontSize" | "fontWeight" | "lineHeight" | "textAlign"
>;

// apps/mobile's rem is 14 pt on iOS (metro.config.js), so one spacing unit is 3.5 pt.
const REM = 14;
const UNIT = REM / 4;
const RADIUS: Readonly<Record<string, number>> = {
  none: 0,
  xs: 0.125,
  sm: 0.25,
  "": 0.25,
  md: 0.375,
  lg: 0.5,
  xl: 0.75,
  "2xl": 1,
  "3xl": 1.5,
  "4xl": 2,
};
const TEXT_SIZES: Readonly<Record<string, readonly [size: number, lineHeight: number]>> = {
  "3xs": [11, 14],
  "2xs": [12, 16],
  xs: [13, 17],
  sm: [14, 19],
  base: [16, 23],
  lg: [18, 23],
  xl: [21, 28],
  "2xl": [26, 32],
  "3xl": [30, 36],
};
const FONT_WEIGHTS: Readonly<Record<string, string>> = {
  "t3-regular": "400",
  "t3-medium": "500",
  "t3-semibold": "600",
  "t3-bold": "700",
  "t3-extrabold": "700",
  sans: "400",
  normal: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
};
const PALETTE: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
  transparent: "rgba(0, 0, 0, 0)",
  "red-500": "#fb2c36",
  "red-600": "#e7000b",
  "red-700": "#c10007",
  "green-500": "#00c950",
  "green-600": "#00a63e",
  "amber-500": "#fe9a00",
};
const ALIGN: Readonly<Record<string, string>> = {
  start: "flex-start",
  end: "flex-end",
  center: "center",
  stretch: "stretch",
  baseline: "baseline",
  between: "space-between",
  around: "space-around",
  evenly: "space-evenly",
  auto: "auto",
};
const KEYWORDS: Readonly<Record<string, FlatStyle>> = {
  absolute: { position: "absolute" },
  relative: { position: "relative" },
  hidden: { display: "none" },
  flex: { display: "flex" },
  "flex-1": { flex: 1, flexShrink: 1 },
  "flex-none": { flexGrow: 0, flexShrink: 0 },
  "flex-auto": { flexGrow: 1, flexShrink: 1 },
  "flex-row": { flexDirection: "row" },
  "flex-row-reverse": { flexDirection: "row-reverse" },
  "flex-col": { flexDirection: "column" },
  "flex-col-reverse": { flexDirection: "column-reverse" },
  "flex-wrap": { flexWrap: "wrap" },
  "flex-nowrap": { flexWrap: "nowrap" },
  grow: { flexGrow: 1 },
  "grow-0": { flexGrow: 0 },
  shrink: { flexShrink: 1 },
  "shrink-0": { flexShrink: 0 },
  "overflow-hidden": { overflow: "hidden" },
  "overflow-visible": { overflow: "visible" },
  "border-continuous": { borderCurve: "continuous" },
  "aspect-square": { aspectRatio: 1 },
  "text-left": { textAlign: "left" },
  "text-start": { textAlign: "left" },
  "text-center": { textAlign: "center" },
  "text-right": { textAlign: "right" },
  "text-end": { textAlign: "right" },
  uppercase: { textTransform: "uppercase" },
  capitalize: { textTransform: "capitalize" },
};
/** Classes with no Nitro UI counterpart that change nothing a reader would miss. */
const IGNORED =
  /^(?:tabular-nums|tracking-|line-through|underline|italic|z-|border-dashed|border-solid)/;
const SPACING_KEYS: Readonly<Record<string, readonly string[]>> = {
  p: ["padding"],
  px: ["paddingHorizontal"],
  py: ["paddingVertical"],
  pt: ["paddingTop"],
  pb: ["paddingBottom"],
  pl: ["paddingLeft"],
  pr: ["paddingRight"],
  ps: ["paddingLeft"],
  pe: ["paddingRight"],
  m: ["margin"],
  mx: ["marginHorizontal"],
  my: ["marginVertical"],
  mt: ["marginTop"],
  mb: ["marginBottom"],
  ml: ["marginLeft"],
  mr: ["marginRight"],
  ms: ["marginLeft"],
  me: ["marginRight"],
  gap: ["gap"],
  "gap-x": ["columnGap"],
  "gap-y": ["rowGap"],
  w: ["width"],
  h: ["height"],
  size: ["width", "height"],
  "min-w": ["minWidth"],
  "max-w": ["maxWidth"],
  "min-h": ["minHeight"],
  "max-h": ["maxHeight"],
  top: ["top"],
  bottom: ["bottom"],
  left: ["left"],
  right: ["right"],
  start: ["left"],
  end: ["right"],
  inset: ["top", "right", "bottom", "left"],
  "inset-x": ["left", "right"],
  "inset-y": ["top", "bottom"],
};
const SPACING =
  /^(-?)(gap-x|gap-y|min-w|max-w|min-h|max-h|inset-x|inset-y|inset|size|gap|top|bottom|left|right|start|end|p[xytblrse]?|m[xytblrse]?|w|h)-(.+)$/;

function length(value: string): number | string | undefined {
  if (value === "px") return 1;
  if (value === "full") return "100%";
  if (value === "auto") return "auto";
  const fraction = /^(\d+)\/(\d+)$/.exec(value);
  if (fraction) return `${(Number(fraction[1]) / Number(fraction[2])) * 100}%`;
  const custom = /^\[(-?[\d.]+)(px|rem|%)?\]$/.exec(value);
  if (custom) {
    const amount = Number(custom[1]);
    return custom[2] === "%" ? `${amount}%` : custom[2] === "rem" ? amount * REM : amount;
  }
  return /^[\d.]+$/.test(value) ? Number(value) * UNIT : undefined;
}

/** A theme or palette color by its class name, with an optional `/30` or `/[0.3]` alpha. */
export function classColor(name: string, env: StyleEnvironment): string | undefined {
  const [base = "", alpha] = name.split("/");
  const custom = /^\[(.+)\]$/.exec(base);
  const color = custom ? custom[1] : (env.variables[`--color-${base}`] ?? PALETTE[base]);
  if (color === undefined || alpha === undefined) return color;
  const amount = Number(alpha.replace(/^\[|\]$/g, ""));
  return themeColorWithAlpha(color, alpha.startsWith("[") ? amount : amount / 100);
}

function classStyle(token: string, env: StyleEnvironment): FlatStyle | undefined {
  const keyword = KEYWORDS[token];
  if (keyword) return keyword;
  const spacing = SPACING.exec(token);
  if (spacing) {
    const value = length(spacing[3]!);
    if (value !== undefined) {
      const signed = spacing[1] === "-" && typeof value === "number" ? -value : value;
      return Object.fromEntries(SPACING_KEYS[spacing[2]!]!.map((key) => [key, signed]));
    }
  }
  const split = token.indexOf("-");
  const kind = split === -1 ? token : token.slice(0, split);
  const value = split === -1 ? "" : token.slice(split + 1);
  switch (kind) {
    case "text": {
      const role = TEXT_SIZES[value];
      if (role) {
        const fontSize = Math.max(8, Math.round(role[0] * env.textScale));
        return { fontSize, lineHeight: Math.round(role[1] * env.textScale) };
      }
      const custom = /^\[([\d.]+)px\]$/.exec(value);
      if (custom) return { fontSize: Number(custom[1]) * env.textScale };
      const color = classColor(value, env);
      return color === undefined ? undefined : { color };
    }
    case "leading": {
      const custom = /^\[([\d.]+)px\]$/.exec(value);
      if (custom) return { lineHeight: Number(custom[1]) };
      return value === "none" ? {} : undefined;
    }
    case "font":
      if (value === "mono") return { fontFamily: "monospace" };
      return FONT_WEIGHTS[value] === undefined ? undefined : { fontWeight: FONT_WEIGHTS[value] };
    case "bg": {
      const backgroundColor = classColor(value, env);
      return backgroundColor === undefined ? undefined : { backgroundColor };
    }
    case "accent": {
      const accentColor = classColor(value, env);
      return accentColor === undefined ? undefined : { accentColor };
    }
    case "opacity": {
      const custom = /^\[([\d.]+)\]$/.exec(value);
      return { opacity: custom ? Number(custom[1]) : Number(value) / 100 };
    }
    case "items":
      return { alignItems: ALIGN[value] };
    case "self":
      return { alignSelf: ALIGN[value] };
    case "justify":
      return { justifyContent: ALIGN[value] };
    case "rounded": {
      const [, corners, size = ""] = /^(?:(t|b|l|r|tl|tr|bl|br)(?:-|$))?(.*)$/.exec(value) ?? [];
      const custom = /^\[([\d.]+)px\]$/.exec(size);
      const radius =
        size === "full" ? 9999 : custom ? Number(custom[1]) : (RADIUS[size] ?? Number.NaN) * REM;
      if (Number.isNaN(radius)) return undefined;
      if (!corners) return { borderRadius: radius };
      const vertical = { t: "Top", b: "Bottom" };
      const horizontal = { l: "Left", r: "Right" };
      const style: FlatStyle = {};
      for (const [v, top] of Object.entries(vertical)) {
        for (const [h, left] of Object.entries(horizontal)) {
          if ([v, h, v + h].includes(corners)) style[`border${top}${left}Radius`] = radius;
        }
      }
      return style;
    }
    case "border": {
      const [, side, amount] = /^(?:(t|b|l|r)(?:-|$))?(\d+|\[[\d.]+px\])?$/.exec(value) ?? [];
      if (side !== undefined || amount !== undefined || value === "") {
        const width = amount === undefined ? 1 : Number(amount.replace(/^\[|px\]$/g, ""));
        const edge = { t: "Top", b: "Bottom", l: "Left", r: "Right" }[side ?? ""] ?? "";
        return { [`border${edge}Width`]: width };
      }
      const borderColor = classColor(value, env);
      return borderColor === undefined ? undefined : { borderColor };
    }
    default:
      return undefined;
  }
}

interface ParsedClasses {
  readonly base: FlatStyle;
  /** The `active:` classes, merged in while the element is pressed. */
  readonly active: FlatStyle | undefined;
}

const NO_CLASSES: ParsedClasses = { base: {}, active: undefined };
const parsed = new WeakMap<StyleEnvironment, Map<string, ParsedClasses>>();
const unknownClasses = new Set<string>();

/** The style apps/mobile's Tailwind classes stand for on iOS, in the current theme. */
export function parseClassName(
  className: string | undefined,
  env: StyleEnvironment,
): ParsedClasses {
  if (!className) return NO_CLASSES;
  let cache = parsed.get(env);
  if (cache === undefined) parsed.set(env, (cache = new Map()));
  const cached = cache.get(className);
  if (cached) return cached;
  const base: FlatStyle = {};
  let active: FlatStyle | undefined;
  for (const raw of className.split(/\s+/)) {
    let token = raw;
    let target = base;
    let applies = token !== "";
    for (let variant = /^(\w+):/.exec(token); variant; variant = /^(\w+):/.exec(token)) {
      token = token.slice(variant[0].length);
      if (variant[1] === "active") target = active ??= {};
      else if (variant[1] !== "ios" && variant[1] !== "native") applies = false;
    }
    if (!applies || IGNORED.test(token)) continue;
    const style = classStyle(token, env);
    if (style) Object.assign(target, style);
    else if (__DEV__ && !unknownClasses.has(token)) {
      unknownClasses.add(token);
      console.warn(`[shared-screens] unknown class "${token}"`);
    }
  }
  const result = { base, active };
  cache.set(className, result);
  return result;
}

/** React Native's StyleSheet.flatten. */
export function flattenStyle(style: StyleInput): FlatStyle {
  if (!style) return {};
  if (!Array.isArray(style)) return style as FlatStyle;
  const result: FlatStyle = {};
  for (const part of style as ReadonlyArray<StyleInput>) {
    const flat = flattenStyle(part);
    for (const key in flat) if (flat[key] !== undefined) result[key] = flat[key];
  }
  return result;
}

const LAYOUT_KEYS = new Set(
  (
    "position top right bottom left flexDirection flexWrap gap rowGap columnGap flexShrink flexGrow " +
    "justifyContent alignItems alignSelf width height aspectRatio minWidth maxWidth minHeight maxHeight " +
    "margin marginHorizontal marginVertical marginTop marginBottom marginLeft marginRight padding " +
    "paddingTop paddingBottom paddingLeft paddingRight paddingHorizontal paddingVertical overflow"
  ).split(" "),
);
const LOGICAL_KEYS: Readonly<Record<string, string>> = {
  start: "left",
  end: "right",
  marginStart: "marginLeft",
  marginEnd: "marginRight",
  paddingStart: "paddingLeft",
  paddingEnd: "paddingRight",
};
const CORNERS = [
  ["borderTopLeftRadius", "topLeft"],
  ["borderTopRightRadius", "topRight"],
  ["borderBottomLeftRadius", "bottomLeft"],
  ["borderBottomRightRadius", "bottomRight"],
] as const;
const EDGES = [
  ["Top", "top"],
  ["Right", "right"],
  ["Bottom", "bottom"],
  ["Left", "left"],
] as const;

const number = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

function degrees(value: unknown): number {
  if (typeof value === "number") return value;
  const amount = Number.parseFloat(String(value));
  return String(value).endsWith("rad") ? (amount * 180) / Math.PI : amount;
}

function percentOf(value: unknown, size: number | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const amount = Number.parseFloat(String(value));
  return Number.isFinite(amount) && size !== undefined ? (amount / 100) * size : 0;
}

function applyTransform(transform: unknown, flat: FlatStyle, style: StyleProps): void {
  if (!Array.isArray(transform)) return;
  for (const step of transform as ReadonlyArray<Record<string, unknown>>) {
    for (const [key, value] of Object.entries(step)) {
      if (key === "translateX") {
        style.translateX = (style.translateX ?? 0) + percentOf(value, number(flat.width));
      } else if (key === "translateY") {
        style.translateY = (style.translateY ?? 0) + percentOf(value, number(flat.height));
      } else if (key === "scale") style.scale = (style.scale ?? 1) * Number(value);
      else if (key === "scaleX") style.scaleX = Number(value);
      else if (key === "scaleY") style.scaleY = Number(value);
      else if (key === "rotate" || key === "rotateZ") {
        style.rotate = (style.rotate ?? 0) + degrees(value);
      }
    }
  }
}

/** UIKit turns a view around its center; this moves it so it turns around a side instead. */
function applyTransformOrigin(flat: FlatStyle, style: StyleProps): void {
  const width = number(flat.width);
  const side = flat.transformOrigin === "left" ? -1 : flat.transformOrigin === "right" ? 1 : 0;
  if (side === 0 || width === undefined) return;
  const pivot = (side * width) / 2;
  const angle = ((style.rotate ?? 0) * Math.PI) / 180;
  const scale = style.scaleX ?? style.scale ?? 1;
  style.translateX = (style.translateX ?? 0) + pivot - pivot * scale * Math.cos(angle);
  style.translateY = (style.translateY ?? 0) - pivot * scale * Math.sin(angle);
}

/** Reads the CSS box-shadow strings and objects apps/mobile writes. */
function boxShadows(value: unknown): StyleProps["boxShadow"] {
  const parts =
    typeof value === "string"
      ? value.split(/,(?![^(]*\))/).map((source) => {
          const color = /(#[\da-f]+|rgba?\([^)]*\))/i.exec(source)?.[0];
          const sizes = source
            .replace(color ?? "", "")
            .match(/-?[\d.]+/g)
            ?.map(Number);
          return {
            offsetX: sizes?.[0],
            offsetY: sizes?.[1],
            blurRadius: sizes?.[2],
            spreadDistance: sizes?.[3],
            color,
            inset: source.includes("inset"),
          };
        })
      : Array.isArray(value)
        ? (value as ReadonlyArray<Record<string, unknown>>)
        : [];
  return parts.map((part) => ({
    offsetX: Number(part.offsetX ?? 0),
    offsetY: Number(part.offsetY ?? 0),
    blurRadius: Number(part.blurRadius ?? 0),
    spreadDistance: Number(part.spreadDistance ?? 0),
    color: text(part.color) ?? "rgba(0, 0, 0, 1)",
    inset: part.inset === true,
  }));
}

/** Reads the `linear-gradient(...)` strings apps/mobile gives experimental_backgroundImage. */
function gradient(value: unknown): StyleProps["background"] | undefined {
  const source = /^\s*linear-gradient\((.*)\)\s*$/s.exec(text(value) ?? "")?.[1];
  if (source === undefined) return undefined;
  const parts = source.split(/,(?![^(]*\))/).map((part) => part.trim());
  const angle = /^(?:(-?[\d.]+)deg|to (\w+))$/.exec(parts[0] ?? "");
  if (angle) parts.shift();
  const radians =
    angle?.[1] === undefined
      ? { top: 0, right: Math.PI / 2, bottom: Math.PI, left: -Math.PI / 2 }[
          (angle?.[2] ?? "bottom") as "top"
        ]
      : (Number(angle[1]) * Math.PI) / 180;
  const x = Math.sin(radians) / 2;
  const y = -Math.cos(radians) / 2;
  const stops = parts.map((part) => {
    const stop = /^(.*?)(?:\s+([\d.]+)%)?$/.exec(part);
    return { color: stop?.[1] ?? part, at: stop?.[2] === undefined ? null : Number(stop[2]) / 100 };
  });
  if (stops.length < 2) return undefined;
  return {
    type: "linear-gradient",
    colors: stops.map((stop) => stop.color),
    locations: stops.map((stop, index) => stop.at ?? index / (stops.length - 1)),
    start: { x: 0.5 - x, y: 0.5 - y },
    end: { x: 0.5 + x, y: 0.5 + y },
  };
}

/** Splits a flattened React Native style into Nitro UI's layout and style props. */
/** Native views other than View take plain background colors only, so a gradient is left out. */
export function solidStyle({ background, ...style }: StyleProps): StyleProps<ColorValue> {
  if (background === undefined || (typeof background === "object" && "colors" in background)) {
    return style;
  }
  return { ...style, background };
}

export function hostStyle(flat: FlatStyle): HostStyle {
  const layout: Record<string, unknown> = {};
  const style: StyleProps = {};
  for (const key in flat) {
    const value = flat[key];
    const name = LOGICAL_KEYS[key] ?? key;
    if (LAYOUT_KEYS.has(name) && value !== undefined && value !== null) layout[name] = value;
  }
  const flex = number(flat.flex);
  if (flex !== undefined) layout.flex = flex;
  // Yoga's basis has no counterpart; as a floor it still makes wrapped rows break where they should.
  const basis = flat.flexBasis;
  if (basis !== undefined && basis !== "auto" && basis !== 0 && layout.minWidth === undefined) {
    layout.minWidth = basis;
  }
  const background = gradient(flat.experimental_backgroundImage) ?? text(flat.backgroundColor);
  if (background !== undefined) style.background = background;
  const opacity = number(flat.opacity);
  if (opacity !== undefined) style.opacity = opacity;
  if (flat.borderCurve === "continuous") style.cornerCurve = "continuous";

  const radius = number(flat.borderRadius);
  const corners = CORNERS.filter(([key]) => number(flat[key]) !== undefined);
  if (corners.length > 0) {
    // One radius for the rounded corners: the largest, with square corners masked out.
    const sizes = CORNERS.map(([key, corner]) => ({
      corner,
      size: number(flat[key]) ?? radius ?? 0,
    }));
    style.cornerRadius = Math.max(...sizes.map(({ size }) => size));
    style.maskedCorners = sizes.filter(({ size }) => size > 0).map(({ corner }) => corner);
  } else if (radius !== undefined) style.cornerRadius = radius;
  // UIKit draws a radius past half the view as a lens, so a pill takes its real half when known.
  if (style.cornerRadius !== undefined && style.cornerRadius > 500) {
    const known = [flat.height, flat.width, flat.minHeight]
      .map(number)
      .filter((size) => size !== undefined);
    if (known.length > 0) style.cornerRadius = Math.min(...known) / 2;
  }

  const borderColor = text(flat.borderColor);
  const width = number(flat.borderWidth);
  const edges: BorderEdge[] = [];
  if (width) {
    layout.borderWidth = width;
    style.borderColor = borderColor ?? "#000000";
  }
  for (const [name, side] of EDGES) {
    const edge = number(flat[`border${name}Width`]);
    if (edge) {
      edges.push({
        side,
        width: edge,
        color: text(flat[`border${name}Color`]) ?? borderColor ?? "#000000",
      });
    }
  }
  applyTransform(flat.transform, flat, style);
  if (flat.transformOrigin !== undefined) applyTransformOrigin(flat, style);
  if (flat.boxShadow !== undefined) style.boxShadow = boxShadows(flat.boxShadow);
  else if (number(flat.shadowOpacity)) {
    const offset = flat.shadowOffset as { width?: number; height?: number } | undefined;
    style.boxShadow = [
      {
        offsetX: offset?.width ?? 0,
        offsetY: offset?.height ?? 0,
        // UIKit's shadowRadius is a standard deviation; box shadows blur over twice that.
        blurRadius: (number(flat.shadowRadius) ?? 3) * 2,
        color: themeColorWithAlpha(
          flattenThemeColor(text(flat.shadowColor) ?? "#000000", "#000000"),
          number(flat.shadowOpacity) ?? 0,
        ),
      },
    ];
  }
  return {
    layout: layout as Layout,
    style,
    edges,
    hidden: flat.display === "none",
    pointerEvents: text(flat.pointerEvents),
  };
}

function fontWeight(flat: FlatStyle): FontWeight | undefined {
  const weight =
    flat.fontWeight === "bold" ? 700 : flat.fontWeight === "normal" ? 400 : Number(flat.fontWeight);
  if (Number.isFinite(weight)) {
    return weight >= 700
      ? "bold"
      : weight >= 600
        ? "semibold"
        : weight >= 500
          ? "medium"
          : "regular";
  }
  const family = text(flat.fontFamily) ?? "";
  if (/bold/i.test(family)) return /semi/i.test(family) ? "semibold" : "bold";
  return /medium/i.test(family) ? "medium" : undefined;
}

/** The text props of a flattened style, on top of React Native's 14 pt default. */
export function hostTextStyle(flat: FlatStyle): HostTextStyle {
  const result: HostTextStyle = {
    color: text(flat.color) ?? "#000000",
    fontSize: number(flat.fontSize) ?? 14,
  };
  const lineHeight = number(flat.lineHeight);
  if (lineHeight !== undefined) result.lineHeight = lineHeight;
  const family = text(flat.fontFamily) ?? "";
  const font = registeredFont(family);
  const weight = fontWeight(flat);
  if (font !== undefined) result.font = font;
  else if (weight !== undefined) result.fontWeight = weight;
  const align = flat.textAlign;
  if (align === "center" || align === "justify") result.textAlign = align;
  else if (align === "right" || align === "end") result.textAlign = "end";
  else if (align === "left" || align === "start") result.textAlign = "start";
  if (font === undefined && /mono|menlo|courier/i.test(family))
    result.font = MONO_FONT_ASSETS.meslo;
  return result;
}

export function transformText(value: string, flat: FlatStyle): string {
  if (flat.textTransform === "uppercase") return value.toLocaleUpperCase();
  if (flat.textTransform === "lowercase") return value.toLocaleLowerCase();
  if (flat.textTransform === "capitalize") {
    return value.replace(
      /(^|\s)(\p{L})/gu,
      (_, space: string, letter: string) => space + letter.toLocaleUpperCase(),
    );
  }
  return value;
}
