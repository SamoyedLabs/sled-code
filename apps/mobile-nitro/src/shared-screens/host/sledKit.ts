import { SledKit } from "app-sledkit";

let instance: SledKit | undefined;

export function sledKit(): SledKit {
  instance ??= new SledKit();
  return instance;
}

export function fileUriToPath(uri: string): string {
  if (!uri.startsWith("file:")) return uri;
  const path = uri.replace(/^file:(?:\/\/(?:localhost)?)?/, "");
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function pathToFileUri(path: string): string {
  return path.startsWith("file:")
    ? path
    : `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}
