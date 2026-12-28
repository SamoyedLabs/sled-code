import type { SavedKeyName } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { savedLoginImages, savedLoginSymbol } from "./savedLoginIcon.ts";
import {
  savedLoginDraft,
  savedLoginMatches,
  savedLogins,
  savedLoginSave,
  savedLoginSecrets,
} from "./savedLogins.ts";

const card = {
  kind: "card" as const,
  id: "card",
  label: "Work",
  nameOnCard: "Person",
  expMonth: 12,
  expYear: 2031,
  billingContactId: "home",
  brand: "visa" as const,
  last4: "1234",
  fillSites: ["https://example.com"],
};

it("shows a key that both stores have once, with its secret readable from the vault", () => {
  const rows = savedLogins({
    savedKeys: ["openai-key", "server-ssh"] as Array<SavedKeyName>,
    items: [
      { kind: "apiKey", id: "k", name: "OPENAI_KEY", notes: "Work", hasKey: true },
      {
        kind: "login",
        id: "l",
        website: "https://www.github.com/",
        username: "octo",
        notes: "",
        hasPassword: true,
      },
    ],
  });
  expect(rows.map(({ title, detail, savedKey }) => [title, detail, savedKey])).toEqual([
    ["github.com", "octo", null],
    ["openai-key", "Work", "openai-key"],
    ["server-ssh", "Key", "server-ssh"],
  ]);
  expect(rows.map((row) => savedLoginSecrets(row).length)).toEqual([1, 1, 0]);
});

it("keeps a saved card's number, address and approved sites when only its label changes", () => {
  const [row] = savedLogins({ items: [card], savedKeys: [] });
  expect(savedLoginMatches(row!, "visa")).toBe(true);
  const draft = { ...savedLoginDraft(row!), label: "Travel" };
  expect(savedLoginSave("card", card, draft, card.fillSites)).toMatchObject({
    id: "card",
    label: "Travel",
    number: null,
    securityCode: null,
    expMonth: 12,
    expYear: 2031,
    billingContactId: "home",
    fillSites: ["https://example.com"],
  });
  expect(savedLoginSave("card", null, draft)).toBeNull();
  expect(savedLoginSave("card", card, { ...draft, expiry: "13/31" })).toBeNull();
});

it("finds pictures for logins, keys and cards without sending more than a site's name", () => {
  const login = (website: string) => ({
    kind: "login" as const,
    id: website,
    website,
    username: "octo",
    notes: "",
    hasPassword: true,
  });
  const issuer = { name: "Chase", site: "chase.com", tier: "Signature" };
  const rows = savedLogins({
    savedKeys: ["HUGGING_FACE_TOKEN", "acme-key", "server-ssh"] as Array<SavedKeyName>,
    items: [
      login("https://app.example.com/reset?token=private"),
      login("http://192.168.1.4:8080"),
      { ...card, issuer },
    ],
  });
  const sites = rows.map((row) => [
    row.title,
    savedLoginImages(row).map((url) =>
      url.startsWith("data:") ? "mark" : new URL(url).searchParams.get("url"),
    ),
    savedLoginSymbol(row),
  ]);
  expect(sites.toSorted()).toEqual([
    ["192.168.1.4:8080", [], "login"],
    ["HUGGING_FACE_TOKEN", ["http://huggingface.co"], "key"],
    ["Work", ["http://chase.com", "mark"], "card"],
    ["acme-key", [], "key"],
    [
      "app.example.com/reset?token=private",
      ["http://app.example.com", "http://example.com"],
      "login",
    ],
    ["server-ssh", [], "ssh"],
  ]);
  expect(rows.find(({ kind }) => kind === "card")?.detail).toBe(
    "•••• 1234 · 12/31 · Chase Visa Signature",
  );
});
