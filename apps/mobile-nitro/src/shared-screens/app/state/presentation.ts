import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../../../state/environmentCatalog.ts";
import { environmentPresentations } from "../../../state/environments.ts";

export { environmentPresentations };

const NO_PRESENTATION_ATOM = Atom.make<EnvironmentPresentation | null>(null);

export function useEnvironmentPresentation(environmentId: EnvironmentId | null) {
  const isReady = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) => catalog.isReady);
  const presentation = useAtomValue(
    environmentId === null
      ? NO_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(environmentId),
  );
  return { isReady, presentation };
}
