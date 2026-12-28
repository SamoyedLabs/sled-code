import { useAtomValue } from "@effect/atom-react";
import {
  savedLoginImages,
  savedLoginSymbol,
  type SavedLoginSymbol,
} from "@t3tools/client-runtime/saved-login-icon";
import type { SavedLogin } from "@t3tools/client-runtime/saved-logins";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { Image, Text } from "nitro-ui-renderer";
import { ImageLoader } from "nitro-ui-renderer/hybrids";

import { decodeInlineSvgDataUrl, isInlineSvgDataUrl } from "../../ui/dataImageUri.ts";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { rasterizeSvg } from "../../ui/uikit.ts";
import { Tile } from "./EntryRow.tsx";

const SVG_PIXELS = 160;
const IMAGE = 26;

const SYMBOLS: Record<SavedLoginSymbol, string> = {
  login: "globe",
  key: "key",
  ssh: "terminal",
  card: "creditcard",
  contact: "person",
};

async function loadImage(url: string, signal: AbortSignal) {
  if (isInlineSvgDataUrl(url)) return rasterizeSvg(decodeInlineSvgDataUrl(url) ?? "", SVG_PIXELS);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Image request failed with ${response.status}`);
  return (response.headers.get("content-type") ?? "").includes("svg")
    ? rasterizeSvg(await response.text(), SVG_PIXELS)
    : response.arrayBuffer();
}

/** A PNG's width in pixels. Some sites have only a tiny icon, which must not be stretched. */
function pngWidth(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  return bytes.byteLength > 24 && view.getUint32(0) === 0x89504e47 ? view.getUint32(16) : IMAGE;
}

/** The first of these images that loads, by their URLs with a space between them. */
const firstImage = Atom.family((urls: string) =>
  Atom.make(
    Effect.firstSuccessOf(
      urls.split(" ").map((url) =>
        Effect.tryPromise({
          try: (signal) => loadImage(url, signal),
          catch: () => "unavailable" as const,
        }),
      ),
    ).pipe(
      Effect.map((bytes) => ({
        loader: new ImageLoader(async () => bytes, { allowCaching: true }),
        size: Math.min(IMAGE, pngWidth(bytes)),
      })),
    ),
  ).pipe(Atom.setIdleTTL(60 * 60_000), Atom.withLabel("saved-login-image")),
);

export function SavedLoginIcon({ login }: { readonly login: SavedLogin }) {
  const images = savedLoginImages(login);
  return images.length === 0 ? (
    <LoginSymbol login={login} />
  ) : (
    <LoginImage login={login} urls={images.join(" ")} />
  );
}

function LoginImage({ login, urls }: { readonly login: SavedLogin; readonly urls: string }) {
  const image = useAtomValue(firstImage(urls));
  if (!AsyncResult.isSuccess(image)) return <LoginSymbol login={login} />;
  const { loader, size } = image.value;
  return (
    <Tile background="#ffffff">
      <Image image={loader} resizeMode="contain" layout={{ width: size, height: size }} />
    </Tile>
  );
}

function LoginSymbol({ login }: { readonly login: SavedLogin }) {
  const theme = useTheme();
  const letter =
    login.kind === "login" ? /[\p{L}\p{N}]/u.exec(login.title)?.[0]?.toUpperCase() : undefined;
  return (
    <Tile>
      {letter === undefined ? (
        <Icon name={SYMBOLS[savedLoginSymbol(login)]} size={20} color={theme.icon} />
      ) : (
        <Text fontSize={18} fontWeight="semibold" color={theme.muted}>
          {letter}
        </Text>
      )}
    </Tile>
  );
}
