// Signs an agent's Ardia tab in with a passkey from the user's password manager. The key goes from
// the vault to a virtual authenticator in that one tab; only the site and account reach the thread.
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import type {
  SecretProviderDriverServices,
  StoredPasskey,
} from "@t3tools/secret-provider-core/server/driver";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess } from "effect/process";

import * as Settings from "../serverSettings.ts";
import { BUILT_IN_SECRET_PROVIDER_DRIVER_LIST } from "./secretProviderDefinitions.ts";

const ARDIA_BINARY = "ardia";
const COMMAND_TIMEOUT = Duration.seconds(15);
/** How long the approved passkey stays in the tab. */
const PASSKEY_LIFETIME = Duration.minutes(1);
const LOAD_ATTEMPTS = 5;
const SETTLE_TIME = Duration.millis(500);

const PASSKEY_SIGN_IN_MESSAGES = {
  no_vault:
    "No password manager on this environment shares passkeys. The user can add Bitwarden in Settings → Secrets.",
  vault_unreadable:
    "Could not read passkeys from the password manager. Check its folder and login.",
  no_tab:
    "That Ardia session has no web page open. Open the site's sign-in page in it first, then ask again.",
  no_passkey: "The password manager has no passkey for this site.",
  account_needed: "There are several passkeys for this site. Ask again with one `account`.",
  counter:
    "This passkey counts its uses, so using it here could lock the user out of it elsewhere.",
  tab_moved: "The tab moved to another site while the card was open, so nothing was loaded.",
  load_failed: "Ardia did not keep the passkey in the tab. Reload the page and ask again.",
} as const;

export class PasskeySignInError extends Schema.TaggedError<PasskeySignInError>()(
  "PasskeySignInError",
  {
    reason: Schema.Literals(
      Object.keys(PASSKEY_SIGN_IN_MESSAGES) as Array<keyof typeof PASSKEY_SIGN_IN_MESSAGES>,
    ),
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message() {
    const message = PASSKEY_SIGN_IN_MESSAGES[this.reason];
    return this.detail === undefined ? message : `${message} ${this.detail}`;
  }
}

export interface FoundPasskey {
  readonly site: string;
  readonly passkey: StoredPasskey;
}

export class PasskeySignIn extends Context.Service<
  PasskeySignIn,
  {
    /** The passkey for the site the session's tab is on now. */
    readonly find: (input: {
      readonly session: string;
      readonly account: string | undefined;
    }) => Effect.Effect<FoundPasskey, PasskeySignInError>;
    /** Loads it into the tab for `PASSKEY_LIFETIME`, if the tab is still on that site. */
    readonly load: (
      input: FoundPasskey & { readonly session: string },
    ) => Effect.Effect<void, PasskeySignInError>;
  }
>()("t3/secrets/PasskeySignIn") {}

/** A passkey works on its own domain and that domain's subdomains, over HTTPS or on localhost. */
function passkeySite(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")
    ? url.hostname
    : undefined;
}
const passkeyMatchesSite = (passkey: Pick<StoredPasskey, "rpId">, site: string) =>
  site === passkey.rpId || (passkey.rpId.includes(".") && site.endsWith(`.${passkey.rpId}`));

const decodeReply = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      success: Schema.Boolean,
      data: Schema.NullOr(Schema.Struct({ result: Schema.Unknown })),
    }),
  ),
);
const encodeParams = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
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
  const context = yield* Effect.context<SecretProviderDriverServices>();
  const scope = yield* Effect.scope;

  // The params go through stdin: an argument would show the private key in the process list.
  const sendToTab = Effect.fn("PasskeySignIn.sendToTab")(function* (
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
  const tabSite = Effect.fn("PasskeySignIn.tabSite")(function* (session: string) {
    const history = Option.getOrUndefined(
      decodeHistory(yield* devTools(session, "Page.getNavigationHistory")),
    );
    const address = history?.entries[history.currentIndex]?.url;
    return address === undefined ? undefined : passkeySite(address);
  });

  const allPasskeys = Effect.gen(function* () {
    const { secretProviders } = yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new PasskeySignInError({ reason: "vault_unreadable", cause })),
    );
    const vaults = Object.values(secretProviders).flatMap((provider) => {
      const driver = BUILT_IN_SECRET_PROVIDER_DRIVER_LIST.find(
        ({ kind }) => kind === provider.kind,
      );
      return driver?.passkeys === undefined ? [] : [driver.passkeys(provider.config)];
    });
    if (vaults.length === 0) return yield* new PasskeySignInError({ reason: "no_vault" });
    const answers = yield* Effect.all(vaults, { concurrency: "unbounded" }).pipe(
      Effect.provideContext(context),
    );
    const readable = answers.filter((answer) => answer !== undefined);
    if (readable.length === 0) return yield* new PasskeySignInError({ reason: "vault_unreadable" });
    return readable.flat();
  });

  const find: PasskeySignIn["Service"]["find"] = Effect.fn("PasskeySignIn.find")(function* (input) {
    const site = yield* tabSite(input.session);
    if (site === undefined) return yield* new PasskeySignInError({ reason: "no_tab" });
    const matching = (yield* allPasskeys).filter((passkey) => passkeyMatchesSite(passkey, site));
    const wanted =
      input.account === undefined
        ? matching
        : matching.filter((passkey) => passkey.account === input.account);
    const [passkey, another] = wanted;
    if (passkey === undefined) {
      return yield* new PasskeySignInError({ reason: "no_passkey", detail: `Site: ${site}.` });
    }
    if (another !== undefined) {
      return yield* new PasskeySignInError({
        reason: "account_needed",
        detail: `Accounts: ${wanted.map(({ account }) => account).join(", ")}.`,
      });
    }
    if (passkey.counter > 0) return yield* new PasskeySignInError({ reason: "counter" });
    return { site, passkey };
  });

  const loadOnce = Effect.fn("PasskeySignIn.loadOnce")(function* (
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

  const load: PasskeySignIn["Service"]["load"] = Effect.fn("PasskeySignIn.load")(function* ({
    session,
    site,
    passkey,
  }) {
    if ((yield* tabSite(session)) !== site) {
      return yield* new PasskeySignInError({ reason: "tab_moved" });
    }
    const unload = devTools(session, "WebAuthn.disable");
    let loaded = false;
    for (let attempt = 0; attempt < LOAD_ATTEMPTS && !loaded; attempt += 1) {
      loaded = yield* loadOnce(session, passkey).pipe(Effect.onInterrupt(() => unload));
    }
    if (!loaded) {
      yield* unload;
      return yield* new PasskeySignInError({ reason: "load_failed" });
    }
    yield* Effect.sleep(PASSKEY_LIFETIME).pipe(Effect.ensuring(unload), Effect.forkIn(scope));
  });

  return PasskeySignIn.of({ find, load });
});

export const layer = Layer.effect(PasskeySignIn, make);
