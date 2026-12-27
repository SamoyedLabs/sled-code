import { useAtomValue } from "@effect/atom-react";

import { preferencesAtom } from "../../../state/preferences.ts";

export function useMobileProjectGroupingSettings() {
  return {
    sidebarProjectGroupingMode: useAtomValue(
      preferencesAtom,
      (preferences) => preferences.projectGroupingMode,
    ),
    sidebarProjectGroupingOverrides: {},
  };
}
