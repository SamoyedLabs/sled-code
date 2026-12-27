import { createFileRoute } from "@tanstack/react-router";

import { RemoteDesktopPage } from "../remoteDesktop/RemoteDesktopPage";

export const Route = createFileRoute("/_chat/remote-desktop")({ component: RemoteDesktopPage });
