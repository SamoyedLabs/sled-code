import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";

export function useBotDictation(
  environmentId: EnvironmentId,
  ownerKey: string,
  text: string,
  commit: (text: string) => void,
) {
  const readDraft = useStableCallback(() => ({
    text,
    selection: { start: text.length, end: text.length },
  }));
  const commitDraft = useStableCallback((nextText: string) => {
    commit(nextText);
  });
  const speech = useEnvironmentSpeechInput({
    environmentId,
    ownerKey,
    readDraft,
    commitDraft,
    offerSetup: true,
    readsActivity: false,
  });
  return {
    ...speech,
    busy: speech.blocksSubmission,
  };
}
