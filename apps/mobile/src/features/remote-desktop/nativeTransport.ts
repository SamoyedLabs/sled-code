import type { DesktopTransport } from "@t3tools/client-runtime/remote-desktop/session";
import type { RemoteDesktopHandle } from "@t3tools/mobile-remote-desktop-native";

export function createNativeTransport(view: RemoteDesktopHandle | null): DesktopTransport | null {
  if (!view) return null;
  return {
    createOffer: (fingerprint, connectivity) =>
      connectivity
        ? view.createConfiguredNativeOffer(fingerprint, JSON.stringify(connectivity))
        : view.createNativeOffer(fingerprint),
    restart: (connectivity) => view.createNativeRestartOffer(JSON.stringify(connectivity)),
    acceptAnswer: (answer) => view.acceptNativeAnswer(JSON.stringify(answer)),
    close: () => view.closeNativeSession(),
  };
}
