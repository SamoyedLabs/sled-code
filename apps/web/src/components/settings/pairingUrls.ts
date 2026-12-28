import { buildHostedPairingUrl } from "../../hostedPairing";
import type { ServerDirectEndpoint } from "@t3tools/contracts";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

/** `setPairingTokenOnUrl` with the host's own key, when the host answers at this address itself. */
export function setPairingOnUrl(
  url: URL,
  credential: string,
  directEndpoints: ReadonlyArray<ServerDirectEndpoint> | undefined,
): string {
  const direct = directEndpoints?.find(
    (endpoint) => new URL(endpoint.httpBaseUrl).origin === url.origin,
  );
  return setPairingTokenOnUrl(url, credential, direct?.certificateFingerprint).toString();
}

export function resolveDesktopPairingUrl(
  endpointUrl: string,
  credential: string,
  directEndpoints?: ReadonlyArray<ServerDirectEndpoint>,
): string {
  const url = new URL(endpointUrl);
  url.pathname = "/pair";
  return setPairingOnUrl(url, credential, directEndpoints);
}

export function resolveHostedPairingUrl(endpointUrl: string, credential: string): string | null {
  const url = new URL(endpointUrl);
  if (url.protocol !== "https:") {
    return null;
  }

  return buildHostedPairingUrl({
    host: endpointUrl,
    token: credential,
  });
}
