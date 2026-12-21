import type { OpenbotHostStatus } from "@t3tools/contracts";
import { mSource, msg } from "gt-i18n";

export function botHostRecoveryDescription(status: OpenbotHostStatus): string {
  if (status.desiredRunning === undefined)
    return mSource(
      msg(
        "This server controls the engine for the current session. Update its Sled server to enable automatic startup and recovery.",
      ),
    );
  if (status.recovery?.state === "preference-error")
    return mSource(
      msg(
        "The startup preference could not be saved or loaded. Check this machine's storage before relying on automatic startup; Stop may only apply to this session.",
      ),
    );
  if (status.recovery?.state === "exhausted")
    return mSource(
      msg(
        "Automatic recovery paused after six attempts. Check the startup error, then choose Retry engine or Stop to disable automatic startup.",
      ),
    );
  if (status.recovery?.state === "backoff")
    return mSource(
      msg`The engine will retry after a short delay (attempt ${{ attempt: status.recovery.attempt }} of 6). Stop cancels recovery and automatic startup.`,
    );
  if (status.recovery?.state === "switching")
    return mSource(msg("The engine runtime is switching. Stop also disables automatic startup."));
  return status.desiredRunning
    ? mSource(
        msg(
          "Automatic startup is enabled. This engine starts with Sled and recovers from unexpected exits while Sled is running.",
        ),
      )
    : mSource(
        msg(
          "Starting the engine enables automatic startup and crash recovery on this machine. Stop turns both off.",
        ),
      );
}
