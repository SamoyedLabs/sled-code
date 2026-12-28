import { useGT } from "gt-react";
import type { BotWorkspaceView } from "./BotWorkspaceChrome";

export function useBotToolLabels(): Record<Exclude<BotWorkspaceView, "Chat" | "Tasks">, string> {
  const gt = useGT();
  return {
    Memory: gt`Memory`,
    Routines: gt`Routines`,
    Files: gt`Files`,
    Browser: gt`Browser`,
    Computer: gt`Computer`,
    Data: gt`Data`,
    Vault: gt`Passwords`,
    Settings: gt`Settings`,
  };
}
