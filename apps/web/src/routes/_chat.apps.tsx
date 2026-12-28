import { createFileRoute } from "@tanstack/react-router";

import {
  APPS_TABS,
  AppsAndLoginsPage,
  type AppsTab,
} from "../components/connectedApps/AppsAndLoginsPage";

export const Route = createFileRoute("/_chat/apps")({
  validateSearch: (raw: Record<string, unknown>): { tab?: AppsTab | undefined } => ({
    tab: APPS_TABS.find((tab) => tab === raw.tab),
  }),
  component: AppsAndLoginsPage,
});
