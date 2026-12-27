import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { useDictation } from "../../../../features/thread/dictation.ts";

interface Selection {
  readonly start: number;
  readonly end: number;
}

export function useVoiceInputController(input: {
  readonly ownerKey: string;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: Selection;
  readonly disabled?: boolean;
  readonly onChangeDraftMessage: (value: string, selection: Selection) => void;
  readonly onChangeSelection: (selection: Selection) => void;
}) {
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  const dictation = useDictation({
    ownerKey: input.ownerKey,
    label: input.label,
    disabled: input.disabled === true,
    recordingHandler: null,
    readDraft: () => {
      const text = latest.current.readDraftMessage();
      return text === null
        ? null
        : { ownerKey: input.ownerKey, text, selection: latest.current.selection };
    },
    commitDraft: (text, selection) => {
      latest.current.onChangeDraftMessage(text, selection);
      latest.current.onChangeSelection(selection);
    },
  });
  const queuedSend = useRef<(() => void) | null>(null);
  const send = useEffectEvent(() => {
    if (dictation.takeQueuedSend()) queuedSend.current?.();
    queuedSend.current = null;
  });
  // The transcript reaches the draft from the app-wide voice session, after the tap that queued this send.
  useEffect(() => {
    if (dictation.sendReady) send();
  }, [dictation.sendReady]);
  const isBusy = voiceInputBlocksSubmission(dictation.state);
  return {
    state: dictation.state,
    isAvailable: dictation.isAvailable,
    isBusy,
    audioLevels: dictation.levels,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    start: dictation.start,
    stop: dictation.stop,
    cancel: dictation.cancel,
    sendPending: dictation.sendQueued,
    queueSend: (next: () => void) => {
      if (!dictation.queueSend()) return false;
      queuedSend.current = next;
      return true;
    },
  };
}
