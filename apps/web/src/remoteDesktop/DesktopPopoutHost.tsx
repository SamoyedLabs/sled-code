import { useEffect } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { PortalContainerContext } from "~/components/ui/portal-container";
import { SharedTooltipProvider } from "~/components/ui/shared-tooltip";
import { OwnerWindowContext } from "~/lib/ownerWindow";
import { createPopoutContainer, openPopoutDocument, stylesLoaded } from "~/threadPopoutStore";
import { DesktopScreen, type DesktopView } from "./DesktopScreen";

interface DesktopPopout {
  readonly name: string;
  readonly view: DesktopView;
  readonly window: Window;
  readonly screen: HTMLElement;
  readonly popups: HTMLElement;
  readonly stopMirroringStyles: () => void;
}

const usePopouts = create<{ readonly popouts: readonly DesktopPopout[] }>(() => ({ popouts: [] }));
let opened = 0;

/** Shows a computer, or one app window on it, in its own window. False when none could open. */
export async function openDesktopPopout(view: DesktopView): Promise<boolean> {
  const name = `sled-desktop:${++opened}`;
  const document = await openPopoutDocument(name, "popup,width=1080,height=720");
  if (!document) return false;
  const { window: child, stopMirroringStyles } = document;
  child.addEventListener("pagehide", () => closeDesktopPopout(name));
  await stylesLoaded(child.document);
  if (child.closed) {
    stopMirroringStyles();
    return true;
  }
  const popout: DesktopPopout = {
    name,
    view,
    window: child,
    screen: createPopoutContainer(child.document),
    popups: createPopoutContainer(child.document),
    stopMirroringStyles,
  };
  usePopouts.setState(({ popouts }) => ({ popouts: [...popouts, popout] }));
  return true;
}

function closeDesktopPopout(name: string) {
  const popout = usePopouts.getState().popouts.find((entry) => entry.name === name);
  if (!popout) return;
  usePopouts.setState(({ popouts }) => ({
    popouts: popouts.filter((entry) => entry !== popout),
  }));
  popout.stopMirroringStyles();
  popout.window.close();
}

function closeAll() {
  for (const { name } of usePopouts.getState().popouts) closeDesktopPopout(name);
}

/** Draws each computer opened in its own window. */
export function DesktopPopoutHost() {
  const popouts = usePopouts((state) => state.popouts);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The windows are empty once this page stops drawing into them.
  useEffect(() => {
    window.addEventListener("pagehide", closeAll);
    return () => {
      window.removeEventListener("pagehide", closeAll);
      closeAll();
    };
  }, []);
  return popouts.map(({ name, view, window: child, screen, popups }) =>
    createPortal(
      <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
        <title>{view.label}</title>
        <OwnerWindowContext value={child}>
          <PortalContainerContext value={popups}>
            <SharedTooltipProvider>
              <DesktopScreen view={view} popout onClose={() => closeDesktopPopout(name)} />
            </SharedTooltipProvider>
          </PortalContainerContext>
        </OwnerWindowContext>
      </div>,
      screen,
      name,
    ),
  );
}
