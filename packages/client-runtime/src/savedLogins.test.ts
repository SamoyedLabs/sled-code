import type { SavedKeyName } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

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
