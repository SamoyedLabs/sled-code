import { createAgentActivityPublishing } from "@t3tools/client-runtime/state/agent-activity-publishing";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { environmentServerConfigsAtom } from "./threadList.ts";

export const agentActivityPublishing = createAgentActivityPublishing(
  connectionAtomRuntime,
  environmentServerConfigsAtom,
);
