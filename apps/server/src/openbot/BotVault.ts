// Makes the bots' vault and Sled's saved keys one set: a key saved in either is usable by coding
// agents and bots, and coding agents can sign in with the vault's logins. Bots only read their own
// vault, so keys are copied into it; everything else is read from it when needed.
import {
  type OpenbotApiResponse,
  OpenbotVaultSecret,
  OpenbotVaultState,
  SavedKeyName,
  vaultKeyName,
  type OpenbotVaultItem,
} from "@t3tools/contracts";
import type { StoredLogin } from "@t3tools/secret-provider-core/server/driver";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SavedKeys from "../machineSync/SavedKeys.ts";
import * as SavedSiteLogins from "../secrets/SavedSiteLogins.ts";
import { cardIssuer, type CardIssuer } from "./cardIssuers.ts";
import * as Integration from "./Integration.ts";

const STATE_STORE = "bot-vault-keys";
/** The vault takes no longer key. */
const KEY_LIMIT = 8192;

const State = Schema.fromJsonString(
  Schema.Struct({
    hostId: Schema.String,
    /** By name in the vault: the saved key's name, and the value last seen on both sides. */
    keys: Schema.Record(Schema.String, Schema.Struct({ name: SavedKeyName, hash: Schema.String })),
  }),
);
const encodeState = Schema.encodeEffect(State);
const decodeState = Schema.decodeUnknownOption(State);
const decodeAnswer = Schema.decodeUnknownEffect(Schema.Json);
const readVault = Schema.decodeUnknownOption(OpenbotVaultState);
const decodeVault = Schema.decodeUnknownEffect(OpenbotVaultState);
const decodeSecret = Schema.decodeUnknownEffect(OpenbotVaultSecret);
const decodeKeyName = Schema.decodeUnknownOption(SavedKeyName);

type VaultAnswer = typeof OpenbotApiResponse.Type;
type VaultCard = Extract<OpenbotVaultItem, { kind: "card" }>;
type VaultKey = Extract<OpenbotVaultItem, { kind: "apiKey" }>;

/** A vault login names its site as the user typed it, such as `github.com` or a full address. */
function loginHost(website: string): string | undefined {
  const address = /^[a-z][a-z0-9+.-]*:\/\//iu.test(website) ? website : `https://${website}`;
  if (!URL.canParse(address)) return undefined;
  const host = new URL(address).hostname.replace(/^www\./u, "");
  return host === "" ? undefined : host;
}

export class BotVault extends Context.Service<
  BotVault,
  {
    /** Makes both sides hold the same keys. After a reset the vault is filled again, not the saved keys emptied. */
    readonly shareKeys: (change?: { readonly reset: boolean }) => Effect.Effect<void>;
    /** Adds each card's bank to a list of the vault. The card's number stays on this machine. */
    readonly nameIssuers: (hostId: string, list: VaultAnswer) => Effect.Effect<VaultAnswer>;
  }
>()("t3/openbot/BotVault") {}

/** What this needs from the bots' app. */
export type VaultHost = Pick<
  Integration.Integration["Service"],
  "readyHostId" | "readyChanges" | "apiAdminToHost"
>;

const make = Effect.fn("BotVault.make")(function* (integration: VaultHost) {
  const savedKeys = yield* SavedKeys.SavedKeys;
  const siteLogins = yield* SavedSiteLogins.SavedSiteLogins;
  const store = yield* ServerSecretStore.ServerSecretStore;
  const digest = yield* Digest.Digest;
  const lock = yield* Semaphore.make(1);

  const hashOf = (value: string) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(value));
  const items = Effect.fn("BotVault.items")(function* (hostId: string) {
    const vault = yield* integration
      .apiAdminToHost(hostId, { operation: "vault.list", version: "v2" })
      .pipe(Effect.flatMap(decodeVault));
    return vault.status === "ready" ? vault.items : undefined;
  });
  const reveal = (hostId: string, id: string, field: "key" | "password" | "number") =>
    integration
      .apiAdminToHost(hostId, { operation: "vault.reveal", version: "v2", id, field })
      .pipe(
        Effect.flatMap(decodeSecret),
        Effect.map(({ value }) => value),
      );

  const share = Effect.fn("BotVault.shareKeys")(function* (reset: boolean) {
    const hostId = yield* integration.readyHostId;
    if (hostId === null) return;
    const held = yield* items(hostId);
    if (held === undefined) return;
    const stored = Option.flatMap(yield* store.get(STATE_STORE), (bytes) =>
      decodeState(new TextDecoder().decode(bytes)),
    );
    const before =
      !reset && Option.isSome(stored) && stored.value.hostId === hostId ? stored.value.keys : {};

    const inVault = new Map<string, { readonly item: VaultKey; readonly value: string }>();
    for (const item of held) {
      if (item.kind !== "apiKey" || !item.hasKey) continue;
      inVault.set(item.name, { item, value: (yield* reveal(hostId, item.id, "key")).trim() });
    }
    const saved = new Map<string, { readonly name: SavedKeyName; readonly value: string }>();
    const tooLong = new Set<string>();
    for (const [name, value] of Object.entries(yield* savedKeys.all).toSorted()) {
      const key = vaultKeyName(name);
      if (value.length > KEY_LIMIT) tooLong.add(key);
      else if (!saved.has(key)) saved.set(key, { name: name as SavedKeyName, value });
    }

    const after: Record<string, { readonly name: SavedKeyName; readonly hash: string }> = {};
    for (const key of new Set([...saved.keys(), ...inVault.keys(), ...Object.keys(before)])) {
      if (tooLong.has(key)) continue;
      const mine = saved.get(key);
      const theirs = inVault.get(key);
      const last = before[key];
      const name =
        mine?.name ?? last?.name ?? Option.getOrUndefined(decodeKeyName(theirs?.item.name));
      if (name === undefined) continue;
      if (mine?.value.trim() !== theirs?.value) {
        const unchangedHere =
          mine === undefined
            ? last === undefined
            : (yield* hashOf(mine.value.trim())) === last?.hash;
        if (unchangedHere) {
          if (theirs === undefined) {
            yield* savedKeys.remove(name);
            continue;
          }
          yield* savedKeys.set({ name, value: theirs.value });
          after[key] = { name, hash: yield* hashOf(theirs.value) };
          continue;
        }
        if (mine === undefined) {
          if (theirs !== undefined) {
            yield* integration.apiAdminToHost(hostId, {
              operation: "vault.delete",
              version: "v2",
              id: theirs.item.id,
            });
          }
          continue;
        }
        // Two different keys under one name, before the sides ever agreed: keep both.
        const kept = Option.getOrUndefined(decodeKeyName(`${name.slice(0, 59)}-bots`));
        if (theirs !== undefined && last === undefined && kept !== undefined) {
          yield* savedKeys.set({ name: kept, value: theirs.value });
        }
        yield* integration.apiAdminToHost(hostId, {
          operation: "vault.save",
          version: "v2",
          input: {
            kind: "apiKey",
            id: theirs?.item.id ?? null,
            name: key,
            notes: theirs?.item.notes ?? "",
            key: mine.value,
          },
        });
      }
      if (mine !== undefined) after[key] = { name, hash: yield* hashOf(mine.value.trim()) };
    }
    const encoded = yield* encodeState({ hostId, keys: after });
    yield* store.set(STATE_STORE, new TextEncoder().encode(encoded));
  }, lock.withPermits(1));

  const shareKeys: BotVault["Service"]["shareKeys"] = (change) =>
    share(change?.reset === true).pipe(
      Effect.catch((error) =>
        // The next change or restart tries again. The error could name a key, so only its tag.
        Effect.logWarning("Could not share saved keys with bots", { error: error._tag }),
      ),
    );

  /** Logins saved for a site, or none while this machine runs no bots. */
  const loginsFor = Effect.fn("BotVault.loginsFor")(
    function* (site: string) {
      const hostId = yield* integration.readyHostId;
      if (hostId === null) return [];
      const logins = ((yield* items(hostId)) ?? []).flatMap((item) => {
        const host = item.kind === "login" ? loginHost(item.website) : undefined;
        return item.kind === "login" &&
          host !== undefined &&
          (site === host || (host.includes(".") && site.endsWith(`.${host}`)))
          ? [{ item, host }]
          : [];
      });
      return yield* Effect.forEach(logins, ({ item, host }) =>
        Effect.gen(function* () {
          return {
            sites: [{ host, exact: false }],
            account: item.username,
            username: item.username === "" ? undefined : item.username,
            password: item.hasPassword ? yield* reveal(hostId, item.id, "password") : undefined,
            totp: undefined,
          } satisfies StoredLogin;
        }),
      );
    },
    Effect.catch((error) =>
      Effect.logWarning("Could not read the bots’ vault", { error: error._tag }).pipe(
        Effect.as([]),
      ),
    ),
  );

  const issuers = new Map<string, CardIssuer | null>();
  const issuerOf = Effect.fn("BotVault.issuerOf")(function* (hostId: string, card: VaultCard) {
    // A card edited to another number nearly always changes one of these.
    const key = [hostId, card.id, card.last4, card.expMonth, card.expYear].join("\n");
    const known = issuers.get(key);
    if (known !== undefined) return known;
    const issuer = cardIssuer(yield* reveal(hostId, card.id, "number"));
    issuers.set(key, issuer);
    return issuer;
  });
  const nameIssuers = Effect.fn("BotVault.nameIssuers")(function* (
    hostId: string,
    list: VaultAnswer,
  ) {
    const vault = Option.getOrUndefined(readVault(list));
    if (vault === undefined || !vault.items.some(({ kind }) => kind === "card")) return list;
    const items = yield* Effect.forEach(vault.items, (item) =>
      // The other networks issue their own cards.
      item.kind !== "card" || item.brand === "amex" || item.brand === "discover"
        ? Effect.succeed(item)
        : issuerOf(hostId, item).pipe(
            Effect.map((issuer) => (issuer === null ? item : { ...item, issuer })),
            Effect.orElseSucceed(() => item),
          ),
    );
    return yield* decodeAnswer({ ...vault, items }).pipe(Effect.orElseSucceed(() => list));
  });

  yield* Stream.merge(integration.readyChanges, savedKeys.changes).pipe(
    Stream.runForEach(() => shareKeys()),
    Effect.forkScoped,
  );

  yield* siteLogins.readFrom(loginsFor);

  return BotVault.of({ shareKeys, nameIssuers });
});

export const layerFor = (host: VaultHost) =>
  Layer.effect(BotVault, make(host)).pipe(
    Layer.provide(Layer.merge(SavedKeys.layer, SavedSiteLogins.layer)),
  );

export const layer = Layer.unwrap(Effect.map(Integration.Integration, layerFor));
