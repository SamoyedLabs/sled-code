import * as DateTime from "effect/DateTime";

// oxlint-disable-next-line effecttsgo/global-date -- Cloudflare Worker clock boundary.
export const workerNow = () => Date.now();
// oxlint-disable-next-line effecttsgo/crypto-random-uuid -- Cloudflare Worker entropy boundary.
export const workerUuid = () => crypto.randomUUID();
export const workerIsoDate = (milliseconds?: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(milliseconds ?? workerNow()));
// oxlint-disable-next-line effecttsgo/global-fetch -- Cloudflare Worker HTTP boundary.
export const workerFetch = (input: string | Request, init?: RequestInit) => fetch(input, init);
// oxlint-disable-next-line effecttsgo/global-timers -- Cloudflare Worker timer boundary.
export const workerSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
