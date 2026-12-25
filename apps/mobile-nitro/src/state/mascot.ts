import { createMascotActivityAtom } from "@t3tools/client-runtime/state/mascot-activity";

import { environmentCatalog } from "./environmentCatalog.ts";
import { environmentThreadShells } from "./threads.ts";

export const mascotActivityAtom = createMascotActivityAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionStateAtom: environmentCatalog.stateAtom,
  threadShellsAtom: environmentThreadShells.visibleThreadShellsAtom,
});
