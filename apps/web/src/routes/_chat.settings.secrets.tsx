import { createFileRoute, Navigate, useLocation } from "@tanstack/react-router";

import type { AppsTab } from "../components/connectedApps/AppsAndLoginsPage";

export const Route = createFileRoute("/_chat/settings/secrets")({
  component: MovedToAppsAndLogins,
});

const TABS: Readonly<Record<string, AppsTab>> = {
  "connected-apps": "apps",
  "synced-machines": "devices",
};

/** Settings search and older links still lead here. */
function MovedToAppsAndLogins() {
  const hash = useLocation({ select: (location) => location.hash });
  return <Navigate to="/apps" search={{ tab: TABS[hash] ?? "passwords" }} replace />;
}
