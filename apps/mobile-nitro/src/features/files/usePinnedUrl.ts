import { useState } from "react";

/**
 * The first signed URL a preview gets. The server signs a fresh one from time to time, and loading
 * that would reload the file and lose the reader's place. `repin` takes the newest, for a retry.
 */
export function usePinnedUrl(url: string | null) {
  const [pinned, setPinned] = useState(url);
  if (pinned === null && url !== null) setPinned(url);
  return { url: pinned ?? url, repin: () => setPinned(url) };
}
