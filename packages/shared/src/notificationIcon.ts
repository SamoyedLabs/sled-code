import type { ProjectIconOverride } from "@t3tools/contracts/project";

import { PROJECT_ICON_COLORS } from "./mobileTheme.ts";
import { projectMonogram, projectMonogramColor } from "./projectMonogram.ts";

/** An icon the iPhone's notification extension can draw without a picture. */
export type NotificationIcon =
  | { readonly text: string; readonly color?: string }
  | { readonly symbol: string; readonly color: string };

/** The icon someone chose for a project, or null when its favicon or initials stand for it. */
export function chosenNotificationIcon(
  title: string,
  icon: ProjectIconOverride | null | undefined,
): NotificationIcon | null {
  switch (icon?.kind) {
    case "emoji":
      return { text: icon.emoji };
    case "monogram":
      return { text: icon.text, color: PROJECT_ICON_COLORS[icon.color] };
    case "lucide": {
      const color = PROJECT_ICON_COLORS[icon.color];
      // The apps draw every other symbol as initials too.
      return icon.name === "message-square-dashed"
        ? { symbol: "text.bubble", color }
        : { text: projectMonogram(title), color };
    }
    case undefined:
      return null;
  }
}

export function initialsNotificationIcon(title: string): NotificationIcon {
  return {
    text: projectMonogram(title),
    color: PROJECT_ICON_COLORS[projectMonogramColor(title)],
  };
}
