import { mSource, msg } from "gt-i18n";

/** A run's or step's state in words. An unknown state shows as the computer sent it. */
export function runStatusText(status: string) {
  switch (status) {
    case "scheduled":
      return mSource(msg("Scheduled"));
    case "queued":
      return mSource(msg("Waiting"));
    case "running":
      return mSource(msg("Running"));
    case "stopping":
      return mSource(msg("Stopping"));
    case "needs-attention":
    case "approval":
      return mSource(msg("Needs you"));
    case "done":
    case "succeeded":
    case "completed":
      return mSource(msg("Done"));
    case "failed":
      return mSource(msg("Failed"));
    case "interrupted":
    case "cancelled":
    case "stopped":
      return mSource(msg("Stopped"));
    case "skipped":
      return mSource(msg("Skipped"));
    case "paused":
      return mSource(msg("Paused"));
    default:
      return status;
  }
}
