import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import {
  OpenbotComputerCapabilities,
  OpenbotComputerSetup,
} from "@t3tools/contracts/openbotComputer";
import { mSource, msg } from "gt-i18n";
const decodeCapabilities = Schema.decodeUnknownResult(OpenbotComputerCapabilities);
const decodeSetup = Schema.decodeUnknownResult(OpenbotComputerSetup);
export function computerCapabilities(value: unknown) {
  const result = decodeCapabilities(value);
  return Result.isSuccess(result) ? result.success : null;
}
export function computerSetup(value: unknown) {
  const result = decodeSetup(value);
  return Result.isSuccess(result) ? result.success : null;
}
export const computerChecks = [
  ["screenRecording", "Screen recording"],
  ["accessibility", "Accessibility"],
  ["service", "Screen sharing"],
  ["displays", "Screens"],
  ["guiSession", "Signed in to the desktop"],
] as const;
export function computerCheckLabel(check: OpenbotComputerSetup["service"]) {
  switch (check) {
    case "allowed":
      return mSource(msg("OK"));
    case "blocked":
      return mSource(msg("Not allowed"));
    case "checking":
      return mSource(msg("Checking…"));
    case "not-checked":
      return mSource(msg("Not checked"));
    case "unavailable":
      return mSource(msg("Not available"));
    case "failed":
      return mSource(msg("Check failed"));
  }
}
export function computerReadiness(
  capabilities: OpenbotComputerCapabilities | null,
  setup: OpenbotComputerSetup | null,
) {
  if (!capabilities) return mSource(msg("Check this computer first."));
  if (!capabilities.ready) return mSource(msg("Screen control is not available on this computer."));
  if (!setup) return mSource(msg("Check the setup before you connect."));
  if (setup.restartRequired)
    return mSource(msg("Restart the app on this computer so the new permissions take effect."));
  const blocked = computerChecks.filter(([key]) => setup[key] !== "allowed");
  if (blocked.length)
    return blocked.map(([key, label]) => `${label}: ${computerCheckLabel(setup[key])}`).join(". ");
  if (!capabilities.displays.length) return mSource(msg("This computer has no screen to show."));
  if (capabilities.activeSessions >= capabilities.maxSessions)
    return mSource(msg("Too many people are viewing this computer. Try again later."));
  return mSource(msg("Ready to view."));
}
