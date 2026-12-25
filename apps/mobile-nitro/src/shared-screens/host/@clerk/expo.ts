import { useAtomValue } from "@effect/atom-react";

import { cloudAccountAtom, cloudAccountLoadedAtom } from "../../../state/cloud.ts";

export function useAuth(_options?: { readonly treatPendingAsSignedOut?: boolean }) {
  const isLoaded = useAtomValue(cloudAccountLoadedAtom);
  const account = useAtomValue(cloudAccountAtom);
  return { isLoaded, userId: account?.userId ?? null };
}
