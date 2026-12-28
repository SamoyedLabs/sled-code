import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { OpenbotAdminRequest, SavedKeyName } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SavedKeys from "../machineSync/SavedKeys.ts";
import * as SavedSiteLogins from "../secrets/SavedSiteLogins.ts";
import * as BotVault from "./BotVault.ts";

const key = (name: string) => name as SavedKeyName;

/** Real saved keys beside a fake bots' vault. */
function fixture() {
  const vault = new Map<string, { id: string; value: string }>();
  let ids = 0;
  const answer = (request: OpenbotAdminRequest) => {
    if (request.operation === "vault.list") {
      const login = { kind: "login", id: "login", notes: "", hasPassword: true };
      return {
        status: "ready",
        items: [
          { ...login, website: "https://www.acme.test/login", username: "qa@acme.test" },
          ...[...vault].map(([name, { id }]) => ({
            kind: "apiKey",
            id,
            name,
            notes: "",
            hasKey: true,
          })),
        ],
      };
    }
    if (request.operation === "vault.reveal") {
      if (request.id === "world") return { value: "5178 0500 0000 0000" };
      const found = [...vault.values()].find(({ id }) => id === request.id);
      return { value: found?.value ?? "hunter2" };
    }
    if (request.operation === "vault.save" && request.input.kind === "apiKey") {
      ids += 1;
      vault.set(request.input.name, { id: `key-${ids}`, value: request.input.key ?? "" });
    }
    if (request.operation === "vault.delete") {
      for (const [name, { id }] of vault) if (id === request.id) vault.delete(name);
    }
    return {};
  };
  const layer = BotVault.layerFor({
    readyHostId: Effect.succeed("host"),
    readyChanges: Stream.empty,
    apiAdminToHost: (_hostId, request) => Effect.sync(() => answer(request) as never),
  }).pipe(
    Layer.provideMerge(Layer.merge(SavedKeys.layer, SavedSiteLogins.layer)),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-bot-vault-" })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const inVault = () =>
    Object.fromEntries([...vault].map(([name, { value }]) => [name, value] as const));
  return { layer, vault, inVault };
}

it.effect("shares keys both ways, including changes and removals", () => {
  const { layer, vault, inVault } = fixture();
  return Effect.gen(function* () {
    const savedKeys = yield* SavedKeys.SavedKeys;
    const { shareKeys } = yield* BotVault.BotVault;
    vault.set("FROM_BOTS", { id: "a", value: "bots" });
    yield* savedKeys.set({ name: key("openai-key"), value: "mine" });
    yield* shareKeys();
    assert.deepEqual(yield* savedKeys.all, { "openai-key": "mine", FROM_BOTS: "bots" });
    assert.deepEqual(inVault(), { FROM_BOTS: "bots", OPENAI_KEY: "mine" });

    vault.set("OPENAI_KEY", { id: "b", value: "rotated" });
    yield* savedKeys.remove(key("FROM_BOTS"));
    yield* shareKeys();
    assert.deepEqual(yield* savedKeys.all, { "openai-key": "rotated" });
    assert.deepEqual(inVault(), { OPENAI_KEY: "rotated" });

    vault.delete("OPENAI_KEY");
    yield* shareKeys();
    assert.deepEqual(yield* savedKeys.all, {});
  }).pipe(Effect.provide(layer));
});

it.effect("never loses a key to a clash or a vault reset", () => {
  const { layer, vault, inVault } = fixture();
  return Effect.gen(function* () {
    const savedKeys = yield* SavedKeys.SavedKeys;
    const { shareKeys } = yield* BotVault.BotVault;
    vault.set("TOKEN", { id: "a", value: "bots" });
    yield* savedKeys.set({ name: key("token"), value: "mine" });
    yield* shareKeys();
    yield* shareKeys();
    const both = { token: "mine", "token-bots": "bots" };
    assert.deepEqual(yield* savedKeys.all, both);

    vault.clear();
    yield* shareKeys({ reset: true });
    assert.deepEqual(yield* savedKeys.all, both);
    assert.deepEqual(inVault(), { TOKEN: "mine", TOKEN_BOTS: "bots" });
  }).pipe(Effect.provide(layer));
});

it.effect("finds the vault's login for a site and its subdomains", () => {
  const { layer } = fixture();
  return Effect.gen(function* () {
    const { find } = yield* SavedSiteLogins.SavedSiteLogins;
    const [found] = yield* find("app.acme.test");
    assert.strictEqual(found?.username, "qa@acme.test");
    assert.strictEqual(found?.password, "hunter2");
    assert.deepEqual(yield* find("notacme.test"), []);
  }).pipe(Effect.provide(layer));
});

it.effect("names a card's bank and leaves its number out", () => {
  const { layer } = fixture();
  const card = {
    kind: "card" as const,
    id: "card",
    label: "",
    nameOnCard: "Person",
    expMonth: 12,
    expYear: 2031,
    billingContactId: null,
    brand: "mastercard" as const,
    last4: "0000",
    fillSites: [],
  };
  return Effect.gen(function* () {
    const { nameIssuers } = yield* BotVault.BotVault;
    const list = { status: "ready", items: [card] };
    // A number that no bank has, then one of Capital One's.
    assert.deepEqual(yield* nameIssuers("host", list), list);
    assert.deepEqual(yield* nameIssuers("host", { ...list, items: [{ ...card, id: "world" }] }), {
      status: "ready",
      items: [
        {
          ...card,
          id: "world",
          issuer: { name: "Capital One", site: "capitalone.com", tier: "World" },
        },
      ],
    });
  }).pipe(Effect.provide(layer));
});
