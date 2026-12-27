import {
  defaultDesktopPreferences,
  readDesktopPreferences,
  type DesktopPreferences,
} from "@t3tools/client-runtime/remote-desktop/preferences";
import Storage from "expo-sqlite/kv-store";
import { useState } from "react";

const KEY = "remote-desktop";

function read(): DesktopPreferences {
  try {
    return readDesktopPreferences(JSON.parse(Storage.getItemSync(KEY) ?? "null"));
  } catch {
    return defaultDesktopPreferences;
  }
}

export function useRemoteDesktopPreferences() {
  const [preferences, setPreferences] = useState(read);
  return [
    preferences,
    (patch: Partial<DesktopPreferences>) => {
      const next = { ...preferences, ...patch };
      setPreferences(next);
      try {
        Storage.setItemSync(KEY, JSON.stringify(next));
      } catch {
        // This session still uses the choice when it can't be saved.
      }
    },
  ] as const;
}
