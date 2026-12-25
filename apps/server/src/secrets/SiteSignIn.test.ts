import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { SecretProviderId, SecretProviderKind, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ChildProcessSpawner } from "effect/process";

import * as ServerSettings from "../serverSettings.ts";
import * as SiteSignIn from "./SiteSignIn.ts";

const encoder = new TextEncoder();
const encodeJson = (value: unknown) => encoder.encode(JSON.stringify(value));

const vault = [
  {
    login: {
      username: "qa@acme.test",
      password: "hunter2",
      totp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      uris: [
        { match: null, uri: "https://www.acme.test/login" },
        { match: 1, uri: "https://only.exact.test" },
      ],
      fido2Credentials: [
        {
          credentialId: "00112233-4455-6677-8899-aabbccddeeff",
          keyAlgorithm: "ECDSA",
          keyCurve: "P-256",
          keyValue: "c2VjcmV0",
          rpId: "acme.test",
          userHandle: null,
          userName: "qa@acme.test",
          counter: "0",
          discoverable: "true",
        },
      ],
    },
  },
];

/** Real service over a fake `bw` holding one acme.test account and a fake Ardia tab. */
function browserAt(tab: { url: string }) {
  const devToolsMethods: Array<string> = [];
  const typed: Array<string> = [];
  let vaultReads = 0;
  const layerSpawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        const { args, options } = command as unknown as {
          readonly args: ReadonlyArray<string>;
          readonly options: { readonly stdin?: Stream.Stream<Uint8Array> };
        };
        const method = args[args.indexOf("cdp") + 1]!;
        if (args.includes("cdp")) devToolsMethods.push(method);
        if (args[0] === "list") vaultReads += 1;
        if (method === "Runtime.evaluate" && options.stdin !== undefined) {
          const params = yield* options.stdin.pipe(Stream.decodeText(), Stream.mkString);
          typed.push(JSON.parse(params).expression.split("})(...").at(-1));
        }
        const stdout = args.includes("cdp")
          ? encodeJson({
              success: true,
              data: {
                result:
                  method === "Runtime.evaluate"
                    ? { result: { value: "filled" } }
                    : { currentIndex: 0, entries: [{ url: tab.url }] },
              },
            })
          : args[0] === "list"
            ? encodeJson(vault)
            : encoder.encode("session");
        const code = ChildProcessSpawner.ExitCode(0);
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(code),
          exitStatus: Effect.succeed({ _tag: "Exited", code }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(stdout),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    ),
  );
  const layer = SiteSignIn.layer.pipe(
    Layer.provide(
      ServerSettings.layerTest({
        secretProviders: {
          [SecretProviderId.make("vault")]: {
            kind: SecretProviderKind.make("bitwarden"),
            label: "Vault",
            config: { folder: "/vault" },
          },
        },
      }),
    ),
    Layer.provide(layerSpawner),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return { layer, devToolsMethods, typed, vaultReads: () => vaultReads };
}

it.effect("offers a passkey only on its own domain and subdomains, over HTTPS", () =>
  Effect.gen(function* () {
    const offered = yield* Effect.forEach(
      [
        "https://acme.test/login",
        "https://app.acme.test/",
        "http://acme.test/",
        "https://evilacme.test/",
        "https://acme.test.evil.test/",
        "https://evil.test/?next=https://acme.test/",
        "https://acme.test@evil.test/",
      ],
      (url) =>
        Effect.flatMap(SiteSignIn.SiteSignIn, (service) =>
          service.findPasskey({ session: "work", account: undefined }),
        ).pipe(
          Effect.map(({ site }) => site),
          Effect.catch((error) => Effect.succeed(error.reason)),
          Effect.provide(browserAt({ url }).layer),
        ),
    );
    assert.deepStrictEqual(offered, [
      "acme.test",
      "app.acme.test",
      "no_tab",
      "no_passkey",
      "no_passkey",
      "no_passkey",
      "no_passkey",
    ]);
  }),
);

it.effect("loads nothing when the tab left the approved site while the card was open", () => {
  const tab = { url: "https://acme.test/login" };
  const { layer, devToolsMethods } = browserAt(tab);
  return Effect.gen(function* () {
    const service = yield* SiteSignIn.SiteSignIn;
    const found = yield* service.findPasskey({ session: "work", account: undefined });
    tab.url = "https://evil.test/";
    const error = yield* service.loadPasskey({ session: "work", ...found }).pipe(Effect.flip);
    assert.strictEqual(error.reason, "tab_moved");
    assert.deepStrictEqual([...new Set(devToolsMethods)], ["Page.getNavigationHistory"]);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "fills an approved login in one thread for ten minutes, and never on another site",
  () => {
    const tab = { url: "https://login.acme.test/" };
    const { layer, typed, vaultReads } = browserAt(tab);
    const threadId = ThreadId.make("thread-a");
    return Effect.gen(function* () {
      const service = yield* SiteSignIn.SiteSignIn;
      const find = (field: SiteSignIn.LoginField, thread = threadId) =>
        service.findLogin({ threadId: thread, session: "work", account: undefined, field });
      const approvedNow = (thread = threadId) =>
        find("password", thread).pipe(Effect.map(({ approved }) => approved));

      const { site, login, approved } = yield* find("password");
      assert.isFalse(approved);
      const target = { threadId, session: "work", site, login };
      yield* service.fillLogin({ ...target, field: "password" });
      // RFC 6238's test secret at 0 seconds.
      yield* service.fillLogin({ ...target, field: "code" });
      assert.deepStrictEqual(typed, [
        '["login.acme.test","password","hunter2"])',
        '["login.acme.test","code","755224"])',
      ]);

      const readsBefore = vaultReads();
      assert.isTrue(yield* approvedNow());
      assert.strictEqual(vaultReads(), readsBefore);
      assert.isFalse(yield* approvedNow(ThreadId.make("thread-b")));

      const refused = yield* Effect.forEach(
        ["https://evilacme.test/", "https://acme.test.evil.test/", "https://sub.only.exact.test/"],
        (url) => {
          tab.url = url;
          return find("password").pipe(
            Effect.flip,
            Effect.map(({ reason }) => reason),
          );
        },
      );
      assert.deepStrictEqual(refused, ["no_login", "no_login", "no_login"]);

      tab.url = "https://only.exact.test/";
      assert.isTrue(yield* approvedNow());
      yield* TestClock.adjust("10 minutes");
      assert.isFalse(yield* approvedNow());
    }).pipe(Effect.provide(layer));
  },
);
