// The one list of what agents sign in with: the keys Sled saves and the logins, cards and contact
// info in the vault of the machine's bots. The server keeps keys the same in both.
import {
  vaultKeyName,
  type OpenbotHostStatus,
  type OpenbotVaultItem,
  type OpenbotVaultRequest,
  type OpenbotVaultSave,
  type SavedKeyName,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

export type SavedLoginKind = OpenbotVaultItem["kind"];

export interface SavedLogin {
  readonly id: string;
  readonly kind: SavedLoginKind;
  readonly title: string;
  readonly detail: string;
  /** Null for a key on a machine that runs no bots. */
  readonly item: OpenbotVaultItem | null;
  /** Null for everything but keys, and for a key only the bots' vault has. */
  readonly savedKey: SavedKeyName | null;
}

const BRANDS = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
} as const;

const expiryText = (month: number, year: number) =>
  `${String(month).padStart(2, "0")}/${String(year % 100).padStart(2, "0")}`;

const bareSite = (website: string) =>
  website
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "")
    .replace(/^www\./iu, "")
    .replace(/\/$/u, "");

export const contactAddress = (item: Extract<OpenbotVaultItem, { kind: "contact" }>) =>
  [item.address, item.address2, item.city, item.region, item.postalCode, item.country]
    .filter((part) => part.trim() !== "")
    .join(", ");

export function savedLogins(
  {
    items,
    savedKeys,
  }: {
    readonly items: ReadonlyArray<OpenbotVaultItem>;
    /** Null on a server that has no saved keys of its own. */
    readonly savedKeys: ReadonlyArray<SavedKeyName> | null;
  },
  resolve: M = mSource,
): ReadonlyArray<SavedLogin> {
  const vaultKeys = new Map(
    items.flatMap((item) => (item.kind === "apiKey" ? [[item.name, item] as const] : [])),
  );
  const keys = (savedKeys ?? [...vaultKeys.keys()]).map((name): SavedLogin => {
    const item = vaultKeys.get(savedKeys === null ? name : vaultKeyName(name)) ?? null;
    return {
      id: `key:${name}`,
      kind: "apiKey",
      title: name,
      detail: item?.notes || resolve(msg("Key")),
      item,
      savedKey: savedKeys === null ? null : (name as SavedKeyName),
    };
  });
  const rest = items.flatMap((item): ReadonlyArray<SavedLogin> => {
    const row = { id: item.id, kind: item.kind, item, savedKey: null };
    if (item.kind === "login") {
      return [
        {
          ...row,
          title: bareSite(item.website) || resolve(msg("Untitled login")),
          detail: item.username || resolve(msg("No username")),
        },
      ];
    }
    if (item.kind === "card") {
      const network = item.brand === null ? undefined : BRANDS[item.brand];
      const name =
        [item.issuer?.name, network, item.issuer?.tier].filter(Boolean).join(" ") ||
        resolve(msg("Card"));
      return [
        {
          ...row,
          title: item.label || name,
          detail: [
            `•••• ${item.last4}`,
            expiryText(item.expMonth, item.expYear),
            ...(item.label === "" ? [] : [name]),
          ].join(" · "),
        },
      ];
    }
    if (item.kind === "contact") {
      return [
        {
          ...row,
          title: item.label || item.fullName || resolve(msg("Contact info")),
          detail: contactAddress(item) || item.email || item.phone,
        },
      ];
    }
    return [];
  });
  return [...keys, ...rest].sort((left, right) => left.title.localeCompare(right.title));
}

/** The machine that types logins into pages. Some installs come without it. */
export function savedLoginHost(status: OpenbotHostStatus | null) {
  return {
    hostId: status?.state === "ready" ? (status.hostId ?? null) : null,
    bots:
      status === null || status.state === "disabled" || status.reason === "disabled"
        ? ("unavailable" as const)
        : status.state,
  };
}

/** Saves a key on a server that has only its bots' vault to keep it in. */
export function vaultKeySave(
  items: ReadonlyArray<OpenbotVaultItem>,
  savedName: SavedKeyName,
  key: string,
): OpenbotVaultSave {
  const name = vaultKeyName(savedName);
  const held = items.find((item) => item.kind === "apiKey" && item.name === name);
  return {
    kind: "apiKey",
    id: held?.id ?? null,
    name,
    notes: held?.kind === "apiKey" ? held.notes : "",
    key,
  };
}

export function savedLoginMatches({ title, detail, item }: SavedLogin, query: string) {
  const text = query.trim().toLowerCase();
  return [title, detail, item?.kind === "login" ? item.notes : ""].some((value) =>
    value.toLowerCase().includes(text),
  );
}

export const SAVED_LOGIN_KINDS: Record<
  SavedLoginKind,
  { readonly one: string; readonly many: string; readonly add: string; readonly edit: string }
> = {
  login: {
    one: msg("Login"),
    many: msg("Logins"),
    add: msg("New login"),
    edit: msg("Edit login"),
  },
  apiKey: {
    one: msg("API or SSH key"),
    many: msg("Keys"),
    add: msg("New key"),
    edit: msg("Edit key"),
  },
  card: { one: msg("Card"), many: msg("Cards"), add: msg("New card"), edit: msg("Edit card") },
  contact: {
    one: msg("Contact info"),
    many: msg("Contact info"),
    add: msg("New contact info"),
    edit: msg("Edit contact info"),
  },
};

export type SavedLoginSecret = "password" | "number" | "securityCode" | "key";

/** What a row can copy without showing it, with the label for doing so. */
export function savedLoginSecrets({ item }: SavedLogin) {
  if (item?.kind === "login" && item.hasPassword) {
    return [{ field: "password", copy: msg("Copy password"), show: msg("Show password") }] as const;
  }
  if (item?.kind === "apiKey" && item.hasKey) {
    return [{ field: "key", copy: msg("Copy key"), show: msg("Show key") }] as const;
  }
  if (item?.kind === "card") {
    return [
      { field: "number", copy: msg("Copy card number"), show: msg("Show card number") },
      { field: "securityCode", copy: msg("Copy security code"), show: msg("Show security code") },
    ] as const;
  }
  return [];
}

export interface SavedLoginField {
  readonly name: string;
  readonly label: string;
  readonly placeholder?: string;
  /** Half as wide as the form where there is room. */
  readonly half?: true;
  readonly input?: "secret" | "notes" | "digits" | "email" | "phone" | "country";
  readonly maxLength: number;
}

const NOTES: SavedLoginField = {
  name: "notes",
  label: msg("Notes"),
  input: "notes",
  maxLength: 4096,
};

export const SAVED_LOGIN_FIELDS: Record<SavedLoginKind, ReadonlyArray<SavedLoginField>> = {
  login: [
    { name: "website", label: msg("Website"), placeholder: "example.com", maxLength: 512 },
    {
      name: "username",
      label: msg("Username or email"),
      placeholder: "name@example.com",
      maxLength: 512,
    },
    { name: "password", label: msg("Password"), input: "secret", maxLength: 1024 },
    NOTES,
  ],
  apiKey: [
    { name: "name", label: msg("Name"), placeholder: "github-token", maxLength: 64 },
    {
      name: "key",
      label: msg("Key"),
      placeholder: msg("API key, token or private SSH key"),
      input: "secret",
      maxLength: 32_768,
    },
  ],
  card: [
    { name: "label", label: msg("Label"), placeholder: msg("Company card"), maxLength: 512 },
    { name: "nameOnCard", label: msg("Name on card"), maxLength: 512 },
    { name: "number", label: msg("Card number"), input: "secret", maxLength: 23 },
    {
      name: "expiry",
      label: msg("Expiry"),
      placeholder: msg("MM/YY"),
      input: "digits",
      half: true,
      maxLength: 7,
    },
    {
      name: "securityCode",
      label: msg("Security code"),
      input: "secret",
      half: true,
      maxLength: 4,
    },
  ],
  contact: [
    { name: "fullName", label: msg("Full name"), maxLength: 512 },
    { name: "email", label: msg("Email"), input: "email", half: true, maxLength: 512 },
    { name: "phone", label: msg("Phone"), input: "phone", half: true, maxLength: 512 },
    { name: "address", label: msg("Address"), maxLength: 512 },
    { name: "address2", label: msg("Address line 2"), maxLength: 512 },
    { name: "city", label: msg("City"), half: true, maxLength: 512 },
    { name: "region", label: msg("State or region"), half: true, maxLength: 512 },
    { name: "postalCode", label: msg("ZIP or postal code"), half: true, maxLength: 512 },
    { name: "country", label: msg("Country"), input: "country", half: true, maxLength: 512 },
    { name: "label", label: msg("Label"), placeholder: msg("Home"), maxLength: 512 },
  ],
};

/** The countries that a contact form offers, as ISO 3166-1 alpha-2 codes. */
export const SAVED_LOGIN_COUNTRIES = [
  "AT",
  "AU",
  "BE",
  "CA",
  "CH",
  "DE",
  "DK",
  "ES",
  "FR",
  "GB",
  "IE",
  "IT",
  "JP",
  "NL",
  "PL",
  "SE",
  "US",
] as const;

export type SavedLoginDraft = Readonly<Record<string, string>>;

/** Secrets start empty: an empty one keeps the saved value. */
export function savedLoginDraft(login: SavedLogin | null): SavedLoginDraft {
  if (login === null) return {};
  if (login.kind === "apiKey") return { name: login.title };
  const { item } = login;
  if (item === null) return {};
  const draft = Object.fromEntries(
    Object.entries(item).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value]] : [],
    ),
  );
  return item.kind === "card"
    ? { ...draft, expiry: expiryText(item.expMonth, item.expYear) }
    : draft;
}

/** `MM/YY` or `MM/YYYY`. */
function parseExpiry(text: string) {
  const match = /^\s*(\d{1,2})\s*\/\s*(\d{2}|\d{4})\s*$/u.exec(text);
  if (match === null) return null;
  const month = Number(match[1]);
  const year = match[2]!.length === 2 ? 2000 + Number(match[2]) : Number(match[2]);
  return month >= 1 && month <= 12 ? { month, year } : null;
}

/** What to send for a draft, or null while something it needs is missing. */
export function savedLoginSave(
  kind: Exclude<SavedLoginKind, "apiKey">,
  saved: OpenbotVaultItem | null,
  draft: SavedLoginDraft,
  /** The sites that still may fill a card without asking. */
  fillSites?: ReadonlyArray<string>,
): OpenbotVaultSave | null {
  const id = saved?.id ?? null;
  const text = (name: string) => (draft[name] ?? "").trim();
  if (kind === "login") {
    const password = draft.password ?? "";
    if (text("website") === "") return null;
    if (password === "" && !(saved?.kind === "login" && saved.hasPassword)) return null;
    return {
      kind,
      id,
      website: text("website"),
      username: text("username"),
      notes: draft.notes ?? "",
      password: password === "" ? null : password,
    };
  }
  if (kind === "card") {
    const number = text("number").replaceAll(/\D/gu, "");
    const securityCode = text("securityCode");
    const expiry = parseExpiry(text("expiry"));
    if (expiry === null || (number === "" ? id === null : number.length < 12)) return null;
    if (securityCode !== "" && !/^\d{3,4}$/u.test(securityCode)) return null;
    return {
      kind,
      id,
      label: text("label"),
      nameOnCard: text("nameOnCard"),
      expMonth: expiry.month,
      expYear: expiry.year,
      billingContactId: text("billingContactId") || null,
      number: number === "" ? null : number,
      securityCode: securityCode === "" ? null : securityCode,
      ...(fillSites === undefined ? {} : { fillSites }),
    };
  }
  if (["fullName", "address", "phone", "email"].every((name) => text(name) === "")) return null;
  return {
    kind,
    id,
    label: text("label"),
    fullName: text("fullName"),
    address: text("address"),
    address2: text("address2"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postalCode"),
    country: text("country").toUpperCase(),
    phone: text("phone"),
    email: text("email"),
  };
}

/** The password managers bots can read, by the name of their vault operations. */
export type BotPasswordManager = "bitwarden" | "onepassword";

/** What bots sign in to a password manager with. They keep their own session, apart from agents. */
export const BOT_MANAGER_FIELDS: Record<BotPasswordManager, ReadonlyArray<SavedLoginField>> = {
  bitwarden: [
    {
      name: "serverUrl",
      label: msg("Server address"),
      placeholder: "https://vault.bitwarden.com",
      maxLength: 2048,
    },
    { name: "clientId", label: msg("API key client ID"), placeholder: "user.…", maxLength: 256 },
    {
      name: "clientSecret",
      label: msg("API key client secret"),
      input: "secret",
      maxLength: 256,
    },
    { name: "masterPassword", label: msg("Master password"), input: "secret", maxLength: 1024 },
  ],
  onepassword: [
    {
      name: "token",
      label: msg("Service account token"),
      placeholder: "ops_…",
      input: "secret",
      maxLength: 4096,
    },
  ],
};

export const BOT_MANAGER_STEPS: Record<BotPasswordManager, string> = {
  bitwarden: msg(
    "Put the logins bots may use in a Bitwarden folder named “Shared with OpenBot”. Your API key is in the web vault under Settings, Security, Keys.",
  ),
  onepassword: msg(
    "On 1Password.com, create a service account that can read only the vault bots may use, and paste its token.",
  ),
};

/** The request that connects bots, or null while something is missing. */
export function botManagerConnect(
  manager: BotPasswordManager,
  draft: SavedLoginDraft,
): OpenbotVaultRequest | null {
  const read = (name: string) => (draft[name] ?? "").trim();
  if (manager === "onepassword") {
    const token = read("token");
    return token === "" ? null : { operation: "vault.onepassword.connect", token };
  }
  const clientId = read("clientId");
  const clientSecret = read("clientSecret");
  const masterPassword = draft.masterPassword ?? "";
  if (clientId === "" || clientSecret === "" || masterPassword === "") return null;
  return {
    operation: "vault.bitwarden.connect",
    serverUrl: read("serverUrl") || "https://vault.bitwarden.com",
    clientId,
    clientSecret,
    masterPassword,
  };
}
