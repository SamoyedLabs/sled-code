import { BotSpeech, BotVoice } from "app-sledkit";

import { toArrayBuffer } from "../../platform/native.ts";
import { sledKit } from "./sledKit.ts";

export type NativeModule = object;

const appLock = {
  configure: async (enabled: boolean, watchPhoneLock: boolean) =>
    sledKit().configureAppLock(enabled, watchPhoneLock),
  takeAway: async () => {
    const { awayMs, phoneLocked } = sledKit().takeAppLockAway();
    return { awayMs: awayMs ?? null, phoneLocked };
  },
  derivePin: (pin: string, saltHex: string, iterations: number) =>
    sledKit().derivePin(pin, saltHex, iterations),
  deviceUnlockKind: async () => sledKit().deviceUnlockKind() ?? null,
  authenticate: (reason: string) => sledKit().authenticate(reason),
};

type BotVoiceState = { readonly id: string; readonly state: string };

let botVoiceCall: BotVoice | undefined;
const botVoiceListeners = new Set<(event: BotVoiceState) => void>();
const botVoice = () => (botVoiceCall ??= new BotVoice());

/** apps/mobile keeps bot voice calls in its remote desktop module; here they are SledKit's. */
const remoteDesktop = {
  createBotVoiceOffer: (id: string) =>
    botVoice().createOffer(id, (state) => {
      for (const listener of botVoiceListeners) listener({ id, state });
    }),
  acceptBotVoiceAnswer: (id: string, sdp: string) => botVoice().acceptAnswer(id, sdp),
  setBotVoiceMuted: async (id: string, muted: boolean) => botVoice().setMuted(id, muted),
  interruptBotVoice: async (id: string) => botVoice().interrupt(id),
  closeBotVoice: async (id: string) => botVoice().close(id),
  addListener: (_event: "onBotVoiceState", listener: (event: BotVoiceState) => void) => {
    botVoiceListeners.add(listener);
    return { remove: () => void botVoiceListeners.delete(listener) };
  },
};

type BotSpeechEvents = {
  onSpeechStart: { readonly id: string };
  onSpeechDone: { readonly id: string };
  onSpeechError: { readonly id: string; readonly code: string };
  onCaptureLevel: { readonly level: number; readonly speaking: boolean };
  onCaptureAudio: { readonly pcm: string };
  onCaptureEnd: { readonly error?: string };
};

let botSpeechPlayer: BotSpeech | undefined;
const botSpeechListeners: {
  [Name in keyof BotSpeechEvents]: Set<(event: BotSpeechEvents[Name]) => void>;
} = {
  onSpeechStart: new Set(),
  onSpeechDone: new Set(),
  onSpeechError: new Set(),
  onCaptureLevel: new Set(),
  onCaptureAudio: new Set(),
  onCaptureEnd: new Set(),
};

function emitBotSpeech<Name extends keyof BotSpeechEvents>(
  name: Name,
  event: BotSpeechEvents[Name],
): void {
  for (const listener of botSpeechListeners[name]) listener(event);
}

function botSpeech(): BotSpeech {
  if (botSpeechPlayer === undefined) {
    botSpeechPlayer = new BotSpeech();
    botSpeechPlayer.listen(
      (event, id) => {
        if (event === "start") emitBotSpeech("onSpeechStart", { id });
        else if (event === "done") emitBotSpeech("onSpeechDone", { id });
        else emitBotSpeech("onSpeechError", { id, code: "playback-failed" });
      },
      (level, speaking) => emitBotSpeech("onCaptureLevel", { level, speaking }),
      (pcm) => emitBotSpeech("onCaptureAudio", { pcm }),
      (error) => emitBotSpeech("onCaptureEnd", error === undefined ? {} : { error }),
    );
  }
  return botSpeechPlayer;
}

/** apps/mobile's OpenBotSpeech without its on-device models: reply playback and the microphone. */
const openBotSpeech = {
  playPcm: (id: string, pcm: Uint8Array, sampleRate: number) =>
    botSpeech().playPcm(id, toArrayBuffer(pcm), sampleRate),
  setSpeed: (speed: number) => botSpeech().setSpeed(speed),
  stop: () => botSpeech().stop(),
  startCapture: async (mode: "transcribe" | "stream") => {
    if (mode !== "stream") throw new Error("This app has no speech recognition model.");
    await botSpeech().startCapture();
  },
  finishCapture: () => botSpeech().finishCapture(),
  cancelCapture: () => botSpeech().cancelCapture(),
  // `onCaptureText` comes from the recognition models, so nothing here sends it.
  addListener: <Name extends keyof BotSpeechEvents>(
    name: Name | "onCaptureText",
    listener: (event: BotSpeechEvents[Name]) => void,
  ) => {
    if (name === "onCaptureText") return { remove: () => {} };
    botSpeechListeners[name].add(listener);
    return { remove: () => void botSpeechListeners[name].delete(listener) };
  },
};

const MODULES: Readonly<Record<string, object>> = {
  OpenBotSpeech: openBotSpeech,
  SledAppLock: appLock,
  T3RemoteDesktop: remoteDesktop,
};

/**
 * The native modules apps/mobile's screens ask for by name. Null for the ones this app lacks,
 * such as Expo's developer menu.
 */
export function requireOptionalNativeModule<Module>(name: string): Module | null {
  return (MODULES[name] as Module | undefined) ?? null;
}

export function requireNativeModule<Module>(name: string): Module {
  const module = requireOptionalNativeModule<Module>(name);
  if (module === null) throw new Error(`This app has no native module ${name}.`);
  return module;
}
