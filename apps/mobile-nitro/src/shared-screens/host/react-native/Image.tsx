import { type Ref, useEffect, useEffectEvent, useMemo } from "react";
import { Image as NativeImage, type ViewRef } from "nitro-ui-renderer";

import { type ImageSource, imageSourceLoader } from "../image.ts";
import { classColor, hostStyle, type StyleInput } from "../style.ts";
import { useStyleEnvironment } from "../environment.ts";
import {
  type AccessibilityProps,
  type LayoutChangeEvent,
  useNativeBindings,
  type ViewInstance,
} from "./bindings.ts";
import { type PointerEvents, useFlatStyle } from "./View.tsx";

export interface ImageProps extends AccessibilityProps {
  readonly source?: ImageSource;
  readonly className?: string;
  readonly style?: StyleInput;
  readonly resizeMode?: "cover" | "contain" | "stretch" | "center";
  /** expo-image's name for `resizeMode`. */
  readonly contentFit?: "cover" | "contain" | "fill" | "none" | "scale-down";
  readonly tintColor?: string;
  readonly tintColorClassName?: string;
  readonly onLoad?: (event: {
    readonly source: { readonly width: number; readonly height: number };
    readonly nativeEvent: {
      readonly source: { readonly width: number; readonly height: number };
    };
  }) => void;
  readonly onError?: (event: { readonly error: string }) => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly pointerEvents?: PointerEvents;
  readonly ref?: Ref<ViewInstance>;
  // Image props with no effect here.
  readonly accessibilityIgnoresInvertColors?: boolean;
  readonly cachePolicy?: string;
  readonly transition?: unknown;
  readonly recyclingKey?: string;
  readonly placeholder?: unknown;
  readonly allowDownscaling?: boolean;
  readonly autoplay?: boolean;
  readonly testID?: string;
}

const RESIZE_MODES = { cover: "cover", contain: "contain", "scale-down": "contain" } as const;

export function Image(props: ImageProps) {
  const flat = useFlatStyle(props.className, props.style);
  const environment = useStyleEnvironment();
  const { layout, style, hidden } = hostStyle(flat);
  const { source } = props;
  const uri =
    typeof source === "object" && source !== null && "uri" in source ? source.uri : source;
  const image = useMemo(
    () => imageSourceLoader(typeof uri === "string" ? { uri } : (uri as ImageSource)),
    [uri],
  );
  const onLoad = useEffectEvent((width: number, height: number) => {
    const size = { width, height };
    props.onLoad?.({ source: size, nativeEvent: { source: size } });
  });
  const onError = useEffectEvent((error: unknown) => props.onError?.({ error: String(error) }));
  const observed = Boolean(props.onLoad ?? props.onError);
  useEffect(() => {
    if (!observed || image === undefined) return;
    let current = true;
    image.loadImage().then(
      (loaded) => {
        if (current) onLoad(loaded.width, loaded.height);
      },
      (error: unknown) => {
        if (current) onError(error);
      },
    );
    return () => {
      current = false;
    };
  }, [image, observed]);
  const attach = useNativeBindings<ViewRef>(props);
  if (hidden || image === undefined) return null;
  const fit = props.contentFit ?? props.resizeMode ?? "cover";
  const tint =
    props.tintColor ??
    (props.tintColorClassName
      ? classColor(props.tintColorClassName.replace(/^accent-/, ""), environment)
      : typeof flat.tintColor === "string"
        ? flat.tintColor
        : undefined);
  const { background: _background, borderColor: _border, boxShadow: _shadow, ...shared } = style;
  return (
    <NativeImage
      ref={attach as Ref<never>}
      image={image}
      resizeMode={RESIZE_MODES[fit as keyof typeof RESIZE_MODES] ?? "stretch"}
      layout={{ overflow: "hidden", ...layout }}
      style={tint === undefined ? shared : { ...shared, tintColor: tint }}
      isUserInteractionEnabled={props.pointerEvents !== "none"}
    />
  );
}
