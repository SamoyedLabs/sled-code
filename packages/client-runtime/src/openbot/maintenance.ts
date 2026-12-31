import type { OpenbotMaintenanceProposal } from "@t3tools/contracts/openbotMaintenance";
import { mSource, msg } from "gt-i18n";

export function openbotMaintenanceProgress(proposal: OpenbotMaintenanceProposal): string {
  switch (proposal.state) {
    case "proposed":
      return mSource(msg("Ready for source review"));
    case "review-queued":
      return mSource(msg("Review launch needs confirmation"));
    case "reviewing":
      return mSource(msg("Review in progress"));
    case "decision-required":
      return mSource(msg("Your decision is needed"));
    case "accepted":
      return mSource(msg("Review accepted"));
    case "rejected":
      return mSource(msg("Release rejected"));
  }
}
