import { toArrayBuffer } from "../../platform/native.ts";
import { pathToFileUri, sledKit } from "./sledKit.ts";

/** The Mermaid page, the only asset apps/mobile's shared screens open as a file. */
export const Asset = {
  fromModule: (page: string) => ({
    async downloadAsync() {
      const path = `${sledKit().cacheDirectory()}/mermaid-page.html`;
      await sledKit().writeFile(path, toArrayBuffer(new TextEncoder().encode(page)));
      return { localUri: pathToFileUri(path) };
    },
  }),
};
