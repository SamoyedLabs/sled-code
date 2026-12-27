import { iOS, type HybridObject } from "nitro-core";

export * from "#nitro/BotVoice";

/** The audio call behind a bot's GPT live voice: WebRTC to OpenAI, set up through the bot computer. */
@iOS({ language: "swift", implementation: { className: "HybridBotVoice" } })
export declare class BotVoice extends HybridObject {
  public constructor();

  /**
   * Opens the microphone and resolves the SDP offer. One call at a time. `onState` receives
   * `connected`, `reconnecting`, `failed`, `thinking`, `listening` or `speaking`.
   */
  createOffer(id: string, onState: (state: string) => void): Promise<string>;
  acceptAnswer(id: string, sdp: string): Promise<void>;
  setMuted(id: string, muted: boolean): void;
  /** Silences the current reply, or the next one when none plays yet. */
  interrupt(id: string): void;
  close(id: string): void;
}
