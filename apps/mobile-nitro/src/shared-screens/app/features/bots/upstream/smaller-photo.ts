import { randomUUID } from "../../../../../platform/native.ts";
import { fileUriToPath, pathToFileUri, sledKit } from "../../../../host/sledKit.ts";

const PHOTO_LONG_EDGE = 2048;
const PHOTO_QUALITY = 0.8;
const SMALL_PHOTO_BYTES = 1024 * 1024;
const PHOTO_NAME = /\.(jpe?g|heic|heif)$/iu;

/** apps/mobile's photo reduction in one native pass, off the main thread. */
export async function smallerBotPhoto(uri: string, name: string) {
  const original = { uri, name };
  const source = fileUriToPath(uri);
  if (!PHOTO_NAME.test(name)) return original;
  const { size } = sledKit().fileInfo(source);
  if (size <= SMALL_PHOTO_BYTES) return original;
  const target = `${sledKit().cacheDirectory()}/bot-photos/${randomUUID()}.jpg`;
  try {
    await sledKit().resizeImage(source, target, PHOTO_LONG_EDGE, PHOTO_QUALITY);
  } catch {
    return original;
  }
  if (sledKit().fileInfo(target).size >= size) {
    sledKit().deleteFile(target);
    return original;
  }
  return { uri: pathToFileUri(target), name: `${name.replace(PHOTO_NAME, "")}.jpg` };
}
