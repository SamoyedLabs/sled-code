import { createFileRoute, Navigate, useLocation } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/secrets")({
  component: MovedToAppsAndLogins,
});

/** Settings search and older links still lead here. */
function MovedToAppsAndLogins() {
  const hash = useLocation({ select: (location) => location.hash });
  return <Navigate to="/apps" hash={hash} hashScrollIntoView={false} replace />;
}
