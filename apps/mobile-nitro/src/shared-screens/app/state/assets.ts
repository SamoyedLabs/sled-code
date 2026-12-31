import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { msg } from "gt-i18n";

import { m } from "../../../i18n/messages.ts";
import {
  assetEnvironment,
  refreshAssetUrl as mintAssetUrl,
  useAssetUrl,
} from "../../../state/assets.ts";
import { environmentCatalog } from "../../../state/environmentCatalog.ts";
import { appAtomRegistry } from "../../../state/registry.ts";

export { assetEnvironment, useAssetUrl };

export interface AuthorizedAssetUrl {
  readonly url: string;
  readonly authorizedAt: number;
}

export async function refreshAssetUrl(
  environmentId: EnvironmentId,
  resource: AssetResource,
  signal?: AbortSignal,
): Promise<string | null> {
  const url = await mintAssetUrl(environmentId, resource);
  signal?.throwIfAborted();
  return url;
}

class AssetUrlUnavailableError extends Schema.TaggedError<AssetUrlUnavailableError>()(
  "AssetUrlUnavailableError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

interface FreshAssetUrlKey {
  readonly environmentId: EnvironmentId;
  readonly resource: AssetResource;
  readonly revision: number;
}

const freshAssetUrlFamily = Atom.family((key: FreshAssetUrlKey) =>
  Atom.make(
    Effect.tryPromise({
      try: (signal) => refreshAssetUrl(key.environmentId, key.resource, signal),
      catch: (cause) => new AssetUrlUnavailableError({ message: String(cause), cause }),
    }).pipe(
      Effect.orElseSucceed(() => null),
      Effect.flatMap((url) =>
        url === null
          ? Effect.fail(
              new AssetUrlUnavailableError({
                message: m(msg("Reconnect to this environment and try again.")),
              }),
            )
          : Effect.map(Clock.currentTimeMillis, (authorizedAt): AuthorizedAssetUrl => ({
              url,
              authorizedAt,
            })),
      ),
    ),
  ),
);

const NO_URL_ATOM = Atom.make(AsyncResult.initial<AuthorizedAssetUrl, AssetUrlUnavailableError>());
const NO_GENERATION_ATOM = Atom.make(0);

/** A signed URL minted when the reader mounts and after a failed one's host reconnects. */
export function useFreshAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision: number,
): AsyncResult.AsyncResult<AuthorizedAssetUrl, Error> {
  const atom =
    environmentId === null || resource === null
      ? NO_URL_ATOM
      : freshAssetUrlFamily({ environmentId, resource, revision });
  const generation =
    environmentId === null
      ? NO_GENERATION_ATOM
      : environmentCatalog.sessionGenerationAtom(environmentId);
  useAtomMount(generation);
  useAtomSubscribe(generation, () => {
    if (AsyncResult.isFailure(appAtomRegistry.get(atom))) appAtomRegistry.refresh(atom);
  });
  return useAtomValue(atom);
}
