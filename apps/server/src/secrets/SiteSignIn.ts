// Signs an agent's Ardia tab in from the user's password manager: a passkey goes to a virtual
// authenticator in that one tab, a password is typed into its focused field. Only the site and
// account reach the thread.
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import type {
  SecretProviderDriver,
  SecretProviderDriverServices,
  StoredLogin,
  StoredPasskey,
} from "@t3tools/secret-provider-core/server/driver";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { parseTwoStepKey, twoStepCode, type ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess } from "effect/process";

import * as Settings from "../serverSettings.ts";
import * as SavedSiteLogins from "./SavedSiteLogins.ts";
import { BUILT_IN_SECRET_PROVIDER_DRIVER_LIST } from "./secretProviderDefinitions.ts";

const ARDIA_BINARY = "ardia";
const COMMAND_TIMEOUT = Duration.seconds(15);
/** How long the approved passkey stays in the tab. */
const PASSKEY_LIFETIME = Duration.minutes(1);
/** How long an approved login can fill more fields: sites ask for its parts on separate pages. */
const LOGIN_APPROVAL_MS = 10 * 60 * 1000;
const LOAD_ATTEMPTS = 5;
const SETTLE_TIME = Duration.millis(500);

const SITE_SIGN_IN_MESSAGES = {
  no_vault:
    "No login for this site is saved here. The user can save one, or add Bitwarden, in Apps & logins.",
  vault_unreadable: "Could not read the password manager. Check its folder and login.",
  no_tab:
    "That Ardia session has no web page open. Open the site's sign-in page in it first, then ask again.",
  no_passkey: "The password manager has no passkey for this site.",
  no_login: "The password manager has no login saved for this site.",
  account_needed: "There are several accounts for this site. Ask again with one `account`.",
  no_value: "The saved login has no such value.",
  not_focused:
    "Nothing was filled. Click the field it belongs in first; a password only goes in a password field.",
  counter:
    "This passkey counts its uses, so using it here could lock the user out of it elsewhere.",
  tab_moved: "The tab moved to another site while the card was open, so nothing was signed in.",
  load_failed: "Ardia did not keep the passkey in the tab. Reload the page and ask again.",
} as const;

export class SiteSignInError extends Schema.TaggedError<SiteSignInError>()("SiteSignInError", {
  reason: Schema.Literals(
    Object.keys(SITE_SIGN_IN_MESSAGES) as Array<keyof typeof SITE_SIGN_IN_MESSAGES>,
  ),
  detail: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message() {
    const message = SITE_SIGN_IN_MESSAGES[this.reason];
    return this.detail === undefined ? message : `${message} ${this.detail}`;
  }
}

export interface FoundPasskey {
  readonly site: string;
  readonly passkey: StoredPasskey;
}

export type LoginField = "username" | "password" | "code";

export interface FoundLogin {
  readonly site: string;
  readonly login: StoredLogin;
  /** The user approved this login for this thread within `LOGIN_APPROVAL_MS`. */
  readonly approved: boolean;
}

export class SiteSignIn extends Context.Service<
  SiteSignIn,
  {
    /** The passkey for the site the session's tab is on now. */
    readonly findPasskey: (input: {
      readonly session: string;
      readonly account: string | undefined;
    }) => Effect.Effect<FoundPasskey, SiteSignInError>;
    /** Loads it into the tab for `PASSKEY_LIFETIME`, if the tab is still on that site. */
    readonly loadPasskey: (
      input: FoundPasskey & { readonly session: string },
    ) => Effect.Effect<void, SiteSignInError>;
    /** The saved login for the site the session's tab is on now, if it has a value for `field`. */
    readonly findLogin: (input: {
      readonly threadId: ThreadId;
      readonly session: string;
      readonly account: string | undefined;
      readonly field: LoginField;
    }) => Effect.Effect<FoundLogin, SiteSignInError>;
    /** Types one of its values into the tab's focused field, if the tab is still on that site. */
    readonly fillLogin: (
      input: Pick<FoundLogin, "site" | "login"> & {
        readonly threadId: ThreadId;
        readonly session: string;
        readonly field: LoginField;
      },
    ) => Effect.Effect<void, SiteSignInError>;
  }
>()("t3/secrets/SiteSignIn") {}

/** The host of a page worth signing in to: HTTPS, or localhost. */
function signInSite(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")
    ? url.hostname
    : undefined;
}
/** A passkey works on its own domain and that domain's subdomains. */
const passkeyMatchesSite = (passkey: Pick<StoredPasskey, "rpId">, site: string) =>
  site === passkey.rpId || (passkey.rpId.includes(".") && site.endsWith(`.${passkey.rpId}`));

/** A login works where it was saved and on that host's subdomains, unless saved for the exact host. */
const loginMatchesSite = (login: StoredLogin, site: string) =>
  login.sites.some(
    ({ host, exact }) =>
      site === host || (!exact && host.includes(".") && site.endsWith(`.${host}`)),
  );

/**
 * Runs in the page. Checks the site and types in one step, so the page cannot change between the
 * two; `location` is the one thing here a page cannot replace. Codes go in one character at a
 * time, because many sites use a box per digit and move the focus on.
 */
const FILL_FOCUSED_FIELD = `async (site, field, value) => {
  if (location.hostname !== site) return "moved";
  const focused = () => {
    let element = document.activeElement;
    for (;;) {
      const inner =
        element?.shadowRoot?.activeElement ?? element?.contentDocument?.activeElement;
      if (!inner) return element;
      element = inner;
    }
  };
  const input = focused();
  const types =
    field === "password" ? ["password"] : ["text", "email", "tel", "number", "password", "search"];
  if (input?.tagName !== "INPUT" || !types.includes(input.type)) return "not_focused";
  input.select();
  for (const part of field === "code" ? value : [value]) {
    focused().ownerDocument.execCommand("insertText", false, part);
    if (field === "code") await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return "filled";
}`;

const decodeReply = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      success: Schema.Boolean,
      data: Schema.NullOr(Schema.Struct({ result: Schema.Unknown })),
    }),
  ),
);
const encodeParams = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeFillArguments = Schema.encodeSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);
const decodeFillResult = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({ value: Schema.Literals(["moved", "not_focused", "filled"]) }),
  }),
);
const decodeHistory = Schema.decodeUnknownOption(
  Schema.Struct({
    currentIndex: Schema.Number,
    entries: Schema.Array(Schema.Struct({ url: Schema.String })),
  }),
);
const decodeAuthenticator = Schema.decodeUnknownOption(
  Schema.Struct({ authenticatorId: Schema.String }),
);
const decodeCredentials = Schema.decodeUnknownOption(
  Schema.Struct({ credentials: Schema.Array(Schema.Struct({ credentialId: Schema.String })) }),
);

const make = Effect.gen(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const savedLogins = yield* SavedSiteLogins.SavedSiteLogins;
  const context = yield* Effect.context<SecretProviderDriverServices>();
  const scope = yield* Effect.scope;

  // The params go through stdin: an argument would show the private key in the process list.
  const sendToTab = Effect.fn("SiteSignIn.sendToTab")(function* (
    session: string,
    method: string,
    params: Readonly<Record<string, unknown>>,
  ) {
    const spawnCommand = yield* resolveSpawnCommand(ARDIA_BINARY, [
      "browse",
      "--session",
      session,
      "cdp",
      method,
      "--params",
      "-",
      "--json",
    ]);
    const { stdout } = yield* spawnAndCollect(
      ARDIA_BINARY,
      ChildProcess.make(spawnCommand.command, spawnCommand.args, {
        shell: spawnCommand.shell,
        stdin: Stream.make(new TextEncoder().encode(yield* encodeParams(params))),
      }),
    );
    const reply = Option.getOrUndefined(decodeReply(stdout));
    return reply?.success === true ? reply.data?.result : undefined;
  });
  /** The command's result, or `undefined` when Ardia refused it or could not be reached. */
  const devTools = (
    session: string,
    method: string,
    params: Readonly<Record<string, unknown>> = {},
  ) =>
    sendToTab(session, method, params).pipe(
      Effect.timeout(COMMAND_TIMEOUT),
      Effect.catch((error) =>
        Effect.logWarning("Could not reach Ardia", { method, error: error._tag }).pipe(
          Effect.as(undefined),
        ),
      ),
      Effect.provideContext(context),
    );

  // The browser's own history, which the page cannot forge.
  const tabSite = Effect.fn("SiteSignIn.tabSite")(function* (session: string) {
    const history = Option.getOrUndefined(
      decodeHistory(yield* devTools(session, "Page.getNavigationHistory")),
    );
    const address = history?.entries[history.currentIndex]?.url;
    return address === undefined ? undefined : signInSite(address);
  });

  /** What every configured password manager that offers `read` holds. */
  const readVaults = Effect.fn("SiteSignIn.readVaults")(function* <A>(
    read: (
      driver: SecretProviderDriver,
      config: unknown,
    ) =>
      | Effect.Effect<ReadonlyArray<A> | undefined, never, SecretProviderDriverServices>
      | undefined,
  ) {
    const { secretProviders } = yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new SiteSignInError({ reason: "vault_unreadable", cause })),
    );
    const vaults = Object.values(secretProviders).flatMap((provider) => {
      const driver = BUILT_IN_SECRET_PROVIDER_DRIVER_LIST.find(
        ({ kind }) => kind === provider.kind,
      );
      const vault = driver === undefined ? undefined : read(driver, provider.config);
      return vault === undefined ? [] : [vault];
    });
    if (vaults.length === 0) return yield* new SiteSignInError({ reason: "no_vault" });
    const answers = yield* Effect.all(vaults, { concurrency: "unbounded" }).pipe(
      Effect.provideContext(context),
    );
    const readable = answers.filter((answer) => answer !== undefined);
    if (readable.length === 0) return yield* new SiteSignInError({ reason: "vault_unreadable" });
    return readable.flat();
  });

  /** The one candidate for the site, or for the site and account when it has several. */
  const pickAccount = Effect.fn("SiteSignIn.pickAccount")(function* <
    A extends { readonly account: string },
  >(
    candidates: ReadonlyArray<A>,
    input: { readonly site: string; readonly account: string | undefined },
    missing: "no_passkey" | "no_login",
  ) {
    const wanted =
      input.account === undefined
        ? candidates
        : candidates.filter(({ account }) => account === input.account);
    const [found, another] = wanted;
    if (found === undefined) {
      return yield* new SiteSignInError({ reason: missing, detail: `Site: ${input.site}.` });
    }
    if (another !== undefined) {
      return yield* new SiteSignInError({
        reason: "account_needed",
        detail: `Accounts: ${wanted.map(({ account }) => account).join(", ")}.`,
      });
    }
    return found;
  });

  const findPasskey: SiteSignIn["Service"]["findPasskey"] = Effect.fn("SiteSignIn.findPasskey")(
    function* ({ session, account }) {
      const site = yield* tabSite(session);
      if (site === undefined) return yield* new SiteSignInError({ reason: "no_tab" });
      const passkeys = yield* readVaults((driver, config) => driver.passkeys?.(config));
      const passkey = yield* pickAccount(
        passkeys.filter((candidate) => passkeyMatchesSite(candidate, site)),
        { site, account },
        "no_passkey",
      );
      if (passkey.counter > 0) return yield* new SiteSignInError({ reason: "counter" });
      return { site, passkey };
    },
  );

  const loadOnce = Effect.fn("SiteSignIn.loadOnce")(function* (
    session: string,
    passkey: StoredPasskey,
  ) {
    yield* devTools(session, "WebAuthn.disable");
    yield* devTools(session, "WebAuthn.enable", { enableUI: false });
    const added = Option.getOrUndefined(
      decodeAuthenticator(
        yield* devTools(session, "WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            ctap2Version: "ctap2_1",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        }),
      ),
    );
    if (added === undefined) return false;
    yield* devTools(session, "WebAuthn.addCredential", {
      authenticatorId: added.authenticatorId,
      credential: {
        credentialId: passkey.credentialId,
        isResidentCredential: passkey.discoverable,
        rpId: passkey.rpId,
        privateKey: passkey.privateKey,
        ...(passkey.userHandle === undefined ? {} : { userHandle: passkey.userHandle }),
        // Chromium adds one per use. Synced passkeys always report 0, and a site that has seen a
        // higher count refuses them, so start one below: the site receives 0.
        signCount: -1,
        backupEligibility: true,
        backupState: true,
      },
    });
    // Ardia drops a new tab's authenticator once, shortly after the tab opens.
    yield* Effect.sleep(SETTLE_TIME);
    const kept = Option.getOrUndefined(
      decodeCredentials(
        yield* devTools(session, "WebAuthn.getCredentials", {
          authenticatorId: added.authenticatorId,
        }),
      ),
    );
    return kept?.credentials.length === 1;
  });

  const loadPasskey: SiteSignIn["Service"]["loadPasskey"] = Effect.fn("SiteSignIn.loadPasskey")(
    function* ({ session, site, passkey }) {
      if ((yield* tabSite(session)) !== site) {
        return yield* new SiteSignInError({ reason: "tab_moved" });
      }
      const unload = devTools(session, "WebAuthn.disable");
      let loaded = false;
      for (let attempt = 0; attempt < LOAD_ATTEMPTS && !loaded; attempt += 1) {
        loaded = yield* loadOnce(session, passkey).pipe(Effect.onInterrupt(() => unload));
      }
      if (!loaded) {
        yield* unload;
        return yield* new SiteSignInError({ reason: "load_failed" });
      }
      yield* Effect.sleep(PASSKEY_LIFETIME).pipe(Effect.ensuring(unload), Effect.forkIn(scope));
    },
  );

  // Kept in memory with its values, so the next field needs neither the user nor the vault.
  const approvedLogins = new Map<
    ThreadId,
    ReadonlyArray<{ readonly login: StoredLogin; readonly until: number }>
  >();
  const approvedFor = Effect.fn("SiteSignIn.approvedFor")(function* (threadId: ThreadId) {
    const now = yield* Clock.currentTimeMillis;
    for (const [id, approvals] of approvedLogins) {
      const current = approvals.filter(({ until }) => until > now);
      if (current.length === 0) approvedLogins.delete(id);
      else approvedLogins.set(id, current);
    }
    return approvedLogins.get(threadId) ?? [];
  });
  const hasValue = (login: StoredLogin, field: LoginField) =>
    field === "code"
      ? login.totp !== undefined && parseTwoStepKey(login.totp) !== null
      : login[field] !== undefined;
  const loginValue = Effect.fn("SiteSignIn.loginValue")(function* (
    login: StoredLogin,
    field: LoginField,
  ) {
    if (field !== "code") return login[field];
    const key = login.totp === undefined ? null : parseTwoStepKey(login.totp);
    if (key === null) return undefined;
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.promise(() => twoStepCode(key, now));
  });

  const findLogin: SiteSignIn["Service"]["findLogin"] = Effect.fn("SiteSignIn.findLogin")(
    function* ({ threadId, session, account, field }) {
      const site = yield* tabSite(session);
      if (site === undefined) return yield* new SiteSignInError({ reason: "no_tab" });
      const pick = (logins: ReadonlyArray<StoredLogin>) =>
        pickAccount(
          logins.filter((candidate) => loginMatchesSite(candidate, site)),
          { site, account },
          "no_login",
        );
      const recent = yield* pick(
        (yield* approvedFor(threadId)).map((approval) => approval.login),
      ).pipe(Effect.option);
      const findSaved = Effect.gen(function* () {
        const here = yield* savedLogins.find(site);
        return yield* pick(
          here.length > 0 ? here : yield* readVaults((driver, config) => driver.logins?.(config)),
        );
      });
      const login = Option.isSome(recent) ? recent.value : yield* findSaved;
      if (!hasValue(login, field)) return yield* new SiteSignInError({ reason: "no_value" });
      return { site, login, approved: Option.isSome(recent) };
    },
  );

  const fillLogin: SiteSignIn["Service"]["fillLogin"] = Effect.fn("SiteSignIn.fillLogin")(
    function* ({ threadId, session, site, login, field }) {
      const now = yield* Clock.currentTimeMillis;
      const others = (yield* approvedFor(threadId)).filter((approval) => approval.login !== login);
      const existing = approvedLogins.get(threadId)?.find((approval) => approval.login === login);
      approvedLogins.set(threadId, [
        ...others,
        existing ?? { login, until: now + LOGIN_APPROVAL_MS },
      ]);
      const value = yield* loginValue(login, field);
      if (value === undefined) return yield* new SiteSignInError({ reason: "no_value" });
      const outcome = decodeFillResult(
        yield* devTools(session, "Runtime.evaluate", {
          expression: `(${FILL_FOCUSED_FIELD})(...${encodeFillArguments([site, field, value])})`,
          awaitPromise: true,
          returnByValue: true,
        }),
      );
      if (Option.isSome(outcome) && outcome.value.result.value === "filled") return;
      return yield* new SiteSignInError({
        reason:
          Option.isSome(outcome) && outcome.value.result.value === "moved"
            ? "tab_moved"
            : "not_focused",
      });
    },
  );

  return SiteSignIn.of({ findPasskey, loadPasskey, findLogin, fillLogin });
});

export const layer = Layer.effect(SiteSignIn, make).pipe(Layer.provide(SavedSiteLogins.layer));
