import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ClientCapabilities from "../platform/capabilities.ts";
import type { ConnectionRoute } from "./catalog.ts";

/** Lets the platform's network stack accept these routes' own certificates. Call before connecting. */
export const trustCertificates = Effect.fnUntraced(function* (
  routes: ReadonlyArray<Pick<ConnectionRoute, "profile">>,
) {
  const pinning = yield* ClientCapabilities.CertificatePinning;
  if (pinning === null) return;
  for (const route of routes) {
    const profile = Option.getOrNull(route.profile);
    if (profile?._tag !== "BearerConnectionProfile") continue;
    if (profile.certificateFingerprint === undefined) continue;
    yield* pinning.trust({
      httpBaseUrl: profile.httpBaseUrl,
      owner: profile.environmentId,
      fingerprint: profile.certificateFingerprint,
    });
  }
});
