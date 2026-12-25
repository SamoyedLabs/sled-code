import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { SecretProviderId, SecretProviderKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import * as ServerSettings from "../serverSettings.ts";
import * as PasskeySignIn from "./PasskeySignIn.ts";

const encoder = new TextEncoder();
const encodeJson = (value: unknown) => encoder.encode(JSON.stringify(value));

const vault = [
  {
    login: {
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

/** Real service over a fake `bw` holding one acme.test passkey and a fake Ardia tab. */
function browserAt(tab: { url: string }) {
  const devToolsMethods: Array<string> = [];
  const layerSpawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        const { args } = command as unknown as { readonly args: ReadonlyArray<string> };
        const method = args[args.indexOf("cdp") + 1]!;
        if (args.includes("cdp")) devToolsMethods.push(method);
        const stdout = args.includes("cdp")
          ? encodeJson({
              success: true,
              data: { result: { currentIndex: 0, entries: [{ url: tab.url }] } },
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
  const layer = PasskeySignIn.layer.pipe(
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
  return { layer, devToolsMethods };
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
        Effect.flatMap(PasskeySignIn.PasskeySignIn, (service) =>
          service.find({ session: "work", account: undefined }),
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
    const service = yield* PasskeySignIn.PasskeySignIn;
    const found = yield* service.find({ session: "work", account: undefined });
    tab.url = "https://evil.test/";
    const error = yield* service.load({ session: "work", ...found }).pipe(Effect.flip);
    assert.strictEqual(error.reason, "tab_moved");
    assert.deepStrictEqual([...new Set(devToolsMethods)], ["Page.getNavigationHistory"]);
  }).pipe(Effect.provide(layer));
});
