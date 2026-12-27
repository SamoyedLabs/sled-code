import { ImageLoader } from "nitro-ui-renderer/hybrids";

import { imageLoaderFor } from "../../ui/RemoteImage.tsx";
import { fileUriToPath, sledKit } from "./sledKit.ts";

/** What React Native's and expo-image's `source` hold. Bundled pictures arrive as their loader. */
export type ImageSource =
  | string
  | number
  | ImageLoader
  | { readonly default: ImageLoader }
  | { readonly uri?: string }
  | ReadonlyArray<ImageSource>
  | null
  | undefined;

const fileLoaders = new Map<string, ImageLoader>();

function loaderForUri(uri: string): ImageLoader {
  if (!uri.startsWith("file:")) return imageLoaderFor(uri);
  let loader = fileLoaders.get(uri);
  if (loader === undefined) {
    if (fileLoaders.size > 100) fileLoaders.delete(fileLoaders.keys().next().value!);
    loader = new ImageLoader(() => sledKit().readFile(fileUriToPath(uri)), { allowCaching: true });
    fileLoaders.set(uri, loader);
  }
  return loader;
}

export function imageSourceLoader(source: ImageSource): ImageLoader | undefined {
  if (source === null || source === undefined || typeof source === "number") return undefined;
  if (typeof source === "string") return source === "" ? undefined : loaderForUri(source);
  if (Array.isArray(source)) return imageSourceLoader(source[0] as ImageSource);
  if ("default" in source) return source.default;
  if ("loadImage" in source) return source;
  const uri = (source as { readonly uri?: string }).uri;
  return uri ? loaderForUri(uri) : undefined;
}
