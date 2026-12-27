import { createRemoteDesktopCommands } from "@t3tools/client-runtime/remote-desktop/commands";
import { connectionAtomRuntime } from "../../connection/runtime";

export const remoteDesktopCommands = createRemoteDesktopCommands(connectionAtomRuntime);
