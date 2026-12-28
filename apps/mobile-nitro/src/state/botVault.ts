import { createOpenbotVaultAtoms } from "@t3tools/client-runtime/openbot/vault-atoms";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const botVault = createOpenbotVaultAtoms(connectionAtomRuntime);
