import { useAtomValue } from "@effect/atom-react";
import { AppLockHost } from "mobile:features/app-lock/AppLockHost";
import { BotOutboxSync } from "mobile:features/bots/BotOutboxSync";
import { MermaidRendererHost } from "mobile:features/bots/upstream/openbot-mobile/chat-preview/mermaid-renderer-host";
import { SettingsEnvironmentFilterProvider } from "mobile:features/settings/settings-environment-filter";
import type { ReactNode } from "react";

import { settingsTabActiveAtom } from "../../navigation/rootNavigation.ts";
import { BotsHost } from "./BotsHost.tsx";
import { botsLayerAtom } from "./botsLayer.ts";

/** What apps/mobile mounts once around its stack for Bots and App Lock. */
export function SledServices(props: { readonly children: ReactNode }) {
  const settingsActive = useAtomValue(settingsTabActiveAtom);
  const botsOpen = useAtomValue(botsLayerAtom, (route) => route !== null);
  return (
    <SettingsEnvironmentFilterProvider open={settingsActive || botsOpen}>
      {props.children}
      <BotOutboxSync />
      <BotsHost />
      <MermaidRendererHost />
      <AppLockHost />
    </SettingsEnvironmentFilterProvider>
  );
}
