// The apps an Executor has, the ones it could add, and their accounts, over its dashboard API.
import {
  ConnectedAppsError,
  type ConnectedApp,
  type ConnectedAppIcon,
  type ConnectedAppsAddInput,
  type ConnectedAppsAppInput,
  type ConnectedAppsListResult,
  type ConnectedAppsOpenResult,
  type ConnectedAppsSaveKeyInput,
  type ConnectedAppsSearchInput,
  type ConnectedAppsSearchResult,
  type ConnectedAppsSignInInput,
  type ConnectedAppSignInMethod,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ConnectedApps from "./ConnectedApps.ts";

const REQUEST_TIMEOUT = "30 seconds";
/** Adding an app builds it. */
const ADD_TIMEOUT = "3 minutes";
const CATALOG_TTL = Duration.minutes(10);
const SEARCH_LIMIT = 40;
/** The app Executor manages itself with. It cannot be removed. */
const EXECUTOR_OWNER = "executor-local";

/** Google has no way for a program to register itself. */
const GOOGLE_SIGN_IN = "https://accounts.google.com";

const Icon = Schema.Struct({
  src: Schema.String,
  theme: Schema.optionalKey(Schema.String),
});
const CatalogEntry = Schema.Struct({
  id: Schema.String,
  package: Schema.String,
  name: Schema.String,
  description: Schema.String,
  category: Schema.optionalKey(Schema.String),
  icons: Schema.Array(Icon),
});
type CatalogEntry = typeof CatalogEntry.Type;
const Catalog = Schema.Struct({ apps: Schema.Array(CatalogEntry) });

const AuthMethod = Schema.Struct({
  type: Schema.String,
  /** Where to find the service's OAuth server, which most let Executor register with by itself. */
  discover: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(
    Schema.Struct({
      properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      required: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  /** Fields that are not secret, such as an account name. */
  plain: Schema.optionalKey(Schema.Array(Schema.String)),
});
const Requirement = Schema.Struct({
  scope: Schema.Literals(["user", "app"]),
  provider: Schema.String,
  definition: Schema.Struct({
    name: Schema.String,
    auth: Schema.Record(Schema.String, AuthMethod),
  }),
});
type Requirement = typeof Requirement.Type;
const Overview = Schema.Struct({
  apps: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      owner: Schema.String,
      name: Schema.String,
      copiedFrom: Schema.NullOr(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
      requirements: Schema.Struct({
        accounts: Schema.optionalKey(Schema.Record(Schema.String, Requirement)),
        icons: Schema.optionalKey(Schema.Array(Icon)),
      }),
    }),
  ),
  /** The user's accounts, and those an app uses for everyone. */
  links: Schema.Array(Schema.Struct({ app: Schema.String, account: Schema.String })),
  appLinks: Schema.Array(Schema.Struct({ app: Schema.String, account: Schema.String })),
  accounts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      provider: Schema.String,
      label: Schema.String,
      signIn: Schema.Struct({ state: Schema.String }),
      health: Schema.optionalKey(
        Schema.Struct({
          apps: Schema.Array(
            Schema.Struct({ check: Schema.NullOr(Schema.Struct({ status: Schema.String })) }),
          ),
        }),
      ),
    }),
  ),
});
type Overview = typeof Overview.Type;

const REJECTED = "credentials_rejected";

const appIcon = (icons: ReadonlyArray<typeof Icon.Type> | undefined): ConnectedAppIcon | null => {
  const url = icons?.find(({ theme }) => theme !== "dark")?.src ?? icons?.[0]?.src;
  if (url === undefined) return null;
  const darkUrl = icons?.find(({ theme }) => theme === "dark")?.src;
  return darkUrl === undefined || darkUrl === url ? { url } : { url, darkUrl };
};

const signInMethods = (auth: Requirement["definition"]["auth"]) => {
  const methods = Object.entries(auth).flatMap(
    ([method, { type, label, fields, plain }]): ReadonlyArray<ConnectedAppSignInMethod> =>
      type !== "secrets"
        ? []
        : [
            {
              type: "key",
              method,
              label: label ?? null,
              fields: Object.keys(fields?.properties ?? {}).map((name) => ({
                name,
                secret: plain?.includes(name) !== true,
                required: fields?.required?.includes(name) === true,
              })),
            },
          ],
  );
  const oauth = Object.values(auth).filter(({ type }) => type === "oauth2");
  if (oauth.length === 0) return methods;
  const needsClient = oauth.every(
    ({ discover }) => discover === undefined || discover.startsWith(GOOGLE_SIGN_IN),
  );
  const browser = { type: "browser", needsClient } as const;
  // The easier way comes first.
  return needsClient ? [...methods, browser] : [browser, ...methods];
};

const catalogRank = ({ id, name, category, description }: CatalogEntry, query: string) => {
  const title = name.toLowerCase();
  if (title.startsWith(query)) return 0;
  if (title.includes(query) || id.includes(query)) return 1;
  if (category?.includes(query)) return 2;
  return description.toLowerCase().includes(query) ? 3 : null;
};

const added = (overview: Overview) =>
  new Map(overview.apps.map((app) => [app.copiedFrom?.name ?? app.id, app.id]));

export class ConnectedAppsLibrary extends Context.Service<
  ConnectedAppsLibrary,
  {
    readonly list: Effect.Effect<ConnectedAppsListResult, ConnectedAppsError>;
    readonly search: (
      input: ConnectedAppsSearchInput,
    ) => Effect.Effect<ConnectedAppsSearchResult, ConnectedAppsError>;
    readonly add: (
      input: ConnectedAppsAddInput,
    ) => Effect.Effect<ConnectedAppsAppInput, ConnectedAppsError>;
    readonly remove: (app: string) => Effect.Effect<void, ConnectedAppsError>;
    /** A page where the user signs in to one account. */
    readonly signIn: (
      input: ConnectedAppsSignInInput,
    ) => Effect.Effect<ConnectedAppsOpenResult, ConnectedAppsError>;
    readonly saveKey: (input: ConnectedAppsSaveKeyInput) => Effect.Effect<void, ConnectedAppsError>;
    readonly removeAccount: (account: string) => Effect.Effect<void, ConnectedAppsError>;
  }
>()("t3/connectedApps/ConnectedAppsLibrary") {}

const make = Effect.gen(function* () {
  const connectedApps = yield* ConnectedApps.ConnectedApps;
  const httpClient = yield* HttpClient.HttpClient;

  /** `refused` is what an answer that is not a success means for this request. */
  const request = Effect.fn("ConnectedAppsLibrary.request")(function* <S extends Schema.Top>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    answer: S,
    options: {
      readonly body?: unknown;
      readonly refused?: ConnectedAppsError["reason"];
      readonly timeout?: Duration.Input;
    } = {},
  ) {
    const executor = yield* connectedApps.executor;
    const unanswered = (cause: unknown) => new ConnectedAppsError({ reason: "unanswered", cause });
    const base = HttpClientRequest.make(method)(`${executor.url}${path}`).pipe(
      HttpClientRequest.bearerToken(executor.apiKey),
    );
    const response = yield* httpClient
      .execute(
        options.body === undefined
          ? base
          : HttpClientRequest.bodyJsonUnsafe(base, options.body as never),
      )
      .pipe(Effect.timeout(options.timeout ?? REQUEST_TIMEOUT), Effect.mapError(unanswered));
    if (response.status >= 500 || response.status === 401 || response.status === 403) {
      return yield* new ConnectedAppsError({ reason: "unanswered" });
    }
    if (response.status >= 400) {
      return yield* new ConnectedAppsError({ reason: options.refused ?? "unanswered" });
    }
    return yield* HttpClientResponse.schemaBodyJson(answer)(response).pipe(
      Effect.mapError(unanswered),
    );
  });

  const overview = request("GET", "/dashboard/api/overview", Overview);
  // The whole list is close to a megabyte, and it is searched on every keystroke.
  const catalogs = yield* Cache.makeWith(
    (_executor: string) =>
      Effect.map(request("GET", "/dashboard/api/catalog", Catalog), ({ apps }) => apps),
    {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? CATALOG_TTL : Duration.zero),
    },
  );
  const catalog = Effect.flatMap(connectedApps.executor, ({ url }) => Cache.get(catalogs, url));

  const list = Effect.gen(function* () {
    const [{ apps, links, appLinks, accounts }, entries] = yield* Effect.all(
      [overview, Effect.orElseSucceed(catalog, (): ReadonlyArray<CatalogEntry> => [])],
      { concurrency: 2 },
    );
    const entriesByPackage = new Map(entries.map((entry) => [entry.package, entry]));
    const linked = new Set([...links, ...appLinks].map(({ app, account }) => `${app} ${account}`));
    return {
      apps: apps.flatMap((app): ReadonlyArray<ConnectedApp> => {
        if (app.owner === EXECUTOR_OWNER) return [];
        const entry = entriesByPackage.get(app.copiedFrom?.name ?? "");
        return [
          {
            id: app.id,
            name: app.name,
            description: entry?.description ?? null,
            icon: appIcon(entry?.icons ?? app.requirements.icons),
            services: Object.entries(app.requirements.accounts ?? {}).map(
              ([id, { provider, definition }]) => ({
                id,
                name: definition.name,
                methods: signInMethods(definition.auth),
                accounts: accounts.flatMap((account) =>
                  account.provider === provider && linked.has(`${app.id} ${account.id}`)
                    ? [
                        {
                          id: account.id,
                          label: account.label,
                          works:
                            account.signIn.state === "saved" &&
                            account.health?.apps.some(({ check }) => check?.status === REJECTED) !==
                              true,
                        },
                      ]
                    : [],
                ),
              }),
            ),
          },
        ];
      }),
    };
  }).pipe(Effect.withSpan("ConnectedAppsLibrary.list"));

  const search = Effect.fn("ConnectedAppsLibrary.search")(function* (
    input: ConnectedAppsSearchInput,
  ) {
    const [entries, current] = yield* Effect.all([catalog, overview], { concurrency: 2 });
    const query = input.query.trim().toLowerCase();
    const matches =
      query === ""
        ? entries
        : entries
            .flatMap((entry) => {
              const rank = catalogRank(entry, query);
              return rank === null ? [] : [{ entry, rank }];
            })
            .toSorted((left, right) => left.rank - right.rank)
            .map(({ entry }) => entry);
    const present = added(current);
    return {
      apps: matches.slice(0, SEARCH_LIMIT).map((entry) => ({
        id: entry.id,
        name: entry.name,
        description: entry.description,
        icon: appIcon(entry.icons),
        app: present.get(entry.package) ?? null,
      })),
      total: matches.length,
    };
  });

  const add = Effect.fn("ConnectedAppsLibrary.add")(function* ({ id }: ConnectedAppsAddInput) {
    const entry = (yield* catalog).find((candidate) => candidate.id === id);
    if (entry === undefined) return yield* new ConnectedAppsError({ reason: "add_failed" });
    const existing = added(yield* overview).get(entry.package);
    if (existing !== undefined) return { app: existing };
    const app = yield* request(
      "POST",
      "/dashboard/api/catalog/import",
      Schema.Struct({ id: Schema.String }),
      { body: { entry: id, name: entry.name }, refused: "add_failed", timeout: ADD_TIMEOUT },
    );
    return { app: app.id };
  });

  const removeAccount = Effect.fn("ConnectedAppsLibrary.removeAccount")(function* (
    account: string,
  ) {
    yield* request(
      "DELETE",
      `/dashboard/api/accounts/${encodeURIComponent(account)}`,
      Schema.Unknown,
      { refused: "still_used" },
    );
  });

  /** Its accounts go too: Executor would keep them where nothing in Sled shows them. */
  const remove = Effect.fn("ConnectedAppsLibrary.remove")(function* (app: string) {
    const { links, appLinks } = yield* overview;
    const all = [...links, ...appLinks];
    const accounts = new Set(
      all
        .filter((link) => link.app === app)
        .map(({ account }) => account)
        .filter((account) => all.every((link) => link.account !== account || link.app === app)),
    );
    yield* request("DELETE", `/dashboard/api/apps/${encodeURIComponent(app)}`, Schema.Unknown, {
      refused: "still_used",
    });
    yield* Effect.forEach(accounts, removeAccount, { discard: true });
  });

  const signIn = Effect.fn("ConnectedAppsLibrary.signIn")(function* ({
    app,
    service,
    account,
  }: ConnectedAppsSignInInput) {
    const { pageLink } = yield* connectedApps.executor;
    const link = yield* request(
      "POST",
      "/account-connect/api/requests",
      Schema.Struct({ url: Schema.String }),
      { body: { target: { app, requirement: service }, account }, refused: "open_failed" },
    );
    const { pathname, hash } = new URL(link.url);
    return { url: pageLink(pathname, hash) };
  });

  const saveKey = Effect.fn("ConnectedAppsLibrary.saveKey")(function* (
    input: ConnectedAppsSaveKeyInput,
  ) {
    const target = (yield* overview).apps.find(({ id }) => id === input.app)?.requirements
      .accounts?.[input.service];
    if (target === undefined) return yield* new ConnectedAppsError({ reason: "unanswered" });
    const app = `/dashboard/api/apps/${encodeURIComponent(input.app)}`;
    const { method } = input;
    const fields = Object.fromEntries(
      Object.entries(input.fields).flatMap(([name, value]) =>
        value.trim() === "" ? [] : [[name, value.trim()]],
      ),
    );
    const label = input.label?.trim();
    const check = yield* request(
      "POST",
      `${app}/credential-checks`,
      Schema.NullOr(Schema.Struct({ status: Schema.String })),
      { body: { provider: target.provider, method, fields }, refused: "key_refused" },
    ).pipe(
      // Null for an app that has no way to check. The service itself may also be down.
      Effect.catchIf(
        ({ reason }) => reason === "unanswered",
        () => Effect.succeed(null),
      ),
    );
    if (check?.status === REJECTED) return yield* new ConnectedAppsError({ reason: "key_refused" });
    yield* request(
      "POST",
      `${app}/accounts/${target.scope}/${encodeURIComponent(input.service)}/connections`,
      Schema.Unknown,
      {
        body: { method, fields, ...(label ? { label } : {}) },
        refused: "key_refused",
      },
    );
  });

  return ConnectedAppsLibrary.of({ list, search, add, remove, signIn, saveKey, removeAccount });
});

export const layer = Layer.effect(ConnectedAppsLibrary, make);
