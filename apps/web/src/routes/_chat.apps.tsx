import { createFileRoute } from "@tanstack/react-router";

import { AppsAndLoginsPage } from "../components/connectedApps/AppsAndLoginsPage";

export const Route = createFileRoute("/_chat/apps")({ component: AppsAndLoginsPage });
