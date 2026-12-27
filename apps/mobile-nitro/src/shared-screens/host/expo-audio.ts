import { getNativeVoice } from "../../state/voice.ts";

export async function requestRecordingPermissionsAsync(): Promise<{ readonly granted: boolean }> {
  const voice = getNativeVoice();
  const status = voice.microphonePermission();
  if (status === "granted" || status === "denied") return { granted: status === "granted" };
  return { granted: await voice.requestMicrophonePermission() };
}
