import { toArrayBuffer } from "../../../platform/native.ts";
import { sledKit } from "../sledKit.ts";

let directory: string | undefined;

/** One file per key: the Bots offline records are too large to rewrite together. */
function keyPath(key: string): string {
  directory ??= `${sledKit().documentDirectory()}/kv-store`;
  return `${directory}/${encodeURIComponent(key)}`;
}

const storage = {
  getItemSync: (key: string): string | null => sledKit().readTextFileSync(keyPath(key)) ?? null,
  setItemSync: (key: string, value: string): void =>
    sledKit().writeTextFileSync(keyPath(key), value),
  removeItemSync: (key: string): void => sledKit().deleteFile(keyPath(key)),
  async getItemAsync(key: string): Promise<string | null> {
    const path = keyPath(key);
    if (!sledKit().fileInfo(path).exists) return null;
    return new TextDecoder().decode(await sledKit().readFile(path));
  },
  setItemAsync: (key: string, value: string): Promise<void> =>
    sledKit().writeFile(keyPath(key), toArrayBuffer(new TextEncoder().encode(value))),
  removeItemAsync: async (key: string): Promise<void> => sledKit().deleteFile(keyPath(key)),
};

/** The kv-store's async methods also answer to AsyncStorage's names. */
export const Storage = {
  ...storage,
  getItem: storage.getItemAsync,
  setItem: storage.setItemAsync,
  removeItem: storage.removeItemAsync,
};

export default Storage;
