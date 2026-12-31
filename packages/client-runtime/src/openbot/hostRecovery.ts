import type { OpenbotHostStatus } from "@t3tools/contracts/openbot";
import { mSource, msg } from "gt-i18n";

/** What went wrong and what to do about it, or null while bots run normally or are off. */
export function botHostNotice(status: OpenbotHostStatus): string | null {
  switch (status.recovery?.state) {
    case "preference-error":
      return mSource(
        msg(
          "Sled couldn’t save this choice, so it may change back after a restart. Check that this computer’s disk isn’t full.",
        ),
      );
    case "exhausted":
      return mSource(msg("Bots stopped starting after six tries. Try again, or turn them off."));
    case "backoff":
      return mSource(
        msg`Trying again soon (try ${{ attempt: status.recovery.attempt }} of 6). Turn bots off to stop.`,
      );
    case "switching":
      return mSource(msg("Changing the bot engine version…"));
  }
  if (status.state === "ready" && status.desiredRunning === undefined)
    return mSource(msg("Update Sled on this computer so bots come back after a restart."));
  if (status.state !== "failed") return null;
  switch (status.reason) {
    case "filesystem":
      return mSource(msg("Sled couldn’t read or write its bot files on this computer."));
    case "exited":
      return mSource(msg("The bot engine stopped unexpectedly."));
    case "configuration":
    case "disabled":
      return mSource(msg("This computer isn’t set up to run bots."));
    default:
      return mSource(msg("The bot engine didn’t start."));
  }
}
