import type { RemoteDesktopQuality } from "@t3tools/contracts/remoteDesktop";
import { msg } from "gt-i18n";
import type { DesktopSetup } from "./commands.ts";
import type { DesktopFileResult } from "./files.ts";

export const desktopQualities: readonly {
  readonly value: RemoteDesktopQuality;
  readonly label: string;
}[] = [
  { value: "sharp", label: msg("Sharp text") },
  { value: "smooth", label: msg("Smooth motion") },
  { value: "saver", label: msg("Low data") },
];

/** What keeps a computer from being controlled, and how to fix it there. */
export const desktopSetupCopy: Record<
  DesktopSetup,
  { readonly status: string; readonly help: string }
> = {
  access: {
    status: msg("This device can’t control it yet"),
    help: msg(
      "In the Sled app on that computer, create a pairing link with Control desktop under Settings → Devices. Then add it on this device.",
    ),
  },
  off: {
    status: msg("Remote Desktop is off"),
    help: msg(
      "In the Sled app on that computer, turn on Allow Remote Desktop under Settings → Devices.",
    ),
  },
  permissions: {
    status: msg("Needs permission"),
    help: msg(
      "In the Sled app on that Mac, allow Screen Recording and Accessibility under Settings → Devices.",
    ),
  },
  update: {
    status: msg("Needs an update"),
    help: msg("Update the Sled app on that computer."),
  },
};

const clicks = [
  { icon: "click", how: msg("Tap"), does: msg("Click") },
  { icon: "rightClick", how: msg("Tap with two fingers"), does: msg("Right-click") },
] as const;
const moves = [
  { icon: "scroll", how: msg("Slide two fingers"), does: msg("Scroll") },
  { icon: "zoom", how: msg("Pinch"), does: msg("Zoom") },
] as const;

/** The touch gestures, which nothing on screen shows. */
export const desktopGestures = (trackpad: boolean) =>
  trackpad
    ? ([
        { icon: "move", how: msg("Slide"), does: msg("Move the pointer") },
        ...clicks,
        { icon: "drag", how: msg("Hold, then slide"), does: msg("Drag") },
        ...moves,
        { icon: "windows", how: msg("Swipe up with three fingers"), does: msg("See all windows") },
        {
          icon: "desktops",
          how: msg("Swipe sideways with three fingers"),
          does: msg("Change desktops"),
        },
      ] as const)
    : ([...clicks, { icon: "drag", how: msg("Slide"), does: msg("Drag") }, ...moves] as const);

/** How the picture gets here, such as "Direct · 12 ms". */
export const desktopRoute = (path: "direct" | "relayed", trip: number | undefined) =>
  trip === undefined
    ? path === "direct"
      ? msg("Direct connection")
      : msg("Through Sled’s relay")
    : path === "direct"
      ? msg`Direct · ${{ trip }} ms`
      : msg`Sled’s relay · ${{ trip }} ms`;

export const desktopTakenOver = msg("Another device is using this computer");
export const desktopBlocked = msg(
  "The network blocks the connection to this computer. Try another Wi-Fi or a phone hotspot.",
);

/** `virtual` is a display the computer makes to fit this device's screen. */
export function desktopSourceKind(id: string) {
  return id === "virtual" ? "virtual" : id.startsWith("window:") ? "window" : "display";
}

export const desktopClipboardMessage = (done: boolean, direction: "send" | "receive") =>
  !done
    ? msg("Couldn’t copy the text")
    : direction === "send"
      ? msg("Copied to the computer")
      : msg("Copied to this device");

/** What to tell the person when a transfer ends. Null when they already know. */
export function desktopFileMessage(result: DesktopFileResult, direction: "send" | "receive") {
  switch (result) {
    case "done":
      return direction === "send"
        ? msg("Saved in the computer’s Downloads folder")
        : msg("File received");
    case "none":
      return msg("Copy one file on the computer first");
    case "failed":
      return msg(
        "Could not transfer the file. Check that file transfer is on in the computer’s Remote Desktop settings.",
      );
    case "cancelled":
      return null;
  }
}
