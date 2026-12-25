import { iOS, type HybridObject } from "nitro-core";

export * from "#nitro/BotSpeech";

/** Plays bot replies from ElevenLabs or a voice server, and streams the microphone to them. */
@iOS({ language: "swift", implementation: { className: "HybridBotSpeech" } })
export declare class BotSpeech extends HybridObject {
  public constructor();

  /** `onPlayback` receives `start`, `done` or `error` with the part's id. */
  listen(
    onPlayback: (event: string, id: string) => void,
    onLevel: (level: number, speaking: boolean) => void,
    /** 100 ms of 16 kHz little-endian 16-bit mono PCM, as base64. */
    onAudio: (pcm: string) => void,
    onCaptureEnd: (error?: string) => void,
  ): void;

  /** Plays little-endian 16-bit mono PCM after the parts before it. */
  playPcm(id: string, pcm: ArrayBuffer, sampleRate: number): void;
  setSpeed(speed: number): void;
  /** Stops the part that plays and drops the parts that wait. */
  stop(): void;

  /** Opens the microphone. The permission must be granted first. */
  startCapture(): Promise<void>;
  /** Closes the microphone and sends the audio that is left, then `onCaptureEnd`. */
  finishCapture(): void;
  /** Closes the microphone. No callback follows. */
  cancelCapture(): void;
}
