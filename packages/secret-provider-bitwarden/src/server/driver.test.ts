import { assert, it } from "@effect/vitest";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { BitwardenFolder } from "../shared/definition.ts";
import { driver } from "./driver.ts";

const folder = BitwardenFolder.make("/vault");
const encoder = new TextEncoder();

/** A `bw` that answers by its first argument and exits 1 for anything else. */
function fakeBitwarden(answers: Readonly<Record<string, string>>) {
  const invocations: Array<string> = [];
  const layer = Layer.mergeAll(
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) =>
        Effect.sync(() => {
          const { args } = command as unknown as { readonly args: ReadonlyArray<string> };
          invocations.push(args.join(" "));
          const answer = answers[args[0]!];
          const code = answer === undefined ? 1 : 0;
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
            exitStatus: Effect.succeed({
              _tag: "Exited",
              code: ChildProcessSpawner.ExitCode(code),
            }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.make(encoder.encode(answer ?? "")),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          });
        }),
      ),
    ),
    NodeFileSystem.layer,
    NodeCrypto.layer,
  );
  return { layer, invocations };
}

const passkey = {
  credentialId: "00112233-4455-6677-8899-aabbccddeeff",
  keyType: "public-key",
  keyAlgorithm: "ECDSA",
  keyCurve: "P-256",
  keyValue: "-_-_",
  rpId: "acme.test",
  userHandle: "_-8",
  userName: "qa@acme.test",
  counter: "0",
  discoverable: "true",
};

it.effect("Bitwarden passkeys convert both credential id formats and skip other key types", () => {
  const bw = fakeBitwarden({
    unlock: "session",
    sync: "",
    list: JSON.stringify([
      { login: { username: "qa", fido2Credentials: [passkey] } },
      {
        login: {
          username: "imported@acme.test",
          fido2Credentials: [
            { ...passkey, credentialId: "b64._-8", userName: null, userHandle: null, counter: "7" },
            { ...passkey, keyCurve: "P-384" },
          ],
        },
      },
      { login: null },
    ]),
  });
  return Effect.gen(function* () {
    assert.deepStrictEqual(yield* driver.passkeys!({ folder }), [
      {
        rpId: "acme.test",
        account: "qa@acme.test",
        credentialId: "ABEiM0RVZneImaq7zN3u/w==",
        privateKey: "+/+/",
        userHandle: "/+8=",
        discoverable: true,
        counter: 0,
      },
      {
        rpId: "acme.test",
        account: "imported@acme.test",
        credentialId: "/+8=",
        privateKey: "+/+/",
        userHandle: undefined,
        discoverable: true,
        counter: 7,
      },
    ]);
  }).pipe(Effect.provide(bw.layer));
});

it.effect("Bitwarden reads the last synced copy offline, and nothing while locked", () => {
  const item = JSON.stringify({
    login: { username: "qa", password: "hunter2" },
    fields: [{ name: "API key", value: "sk-live" }],
  });
  const references = ["bw://Acme/password", "bw://Acme/API key"];
  const offline = fakeBitwarden({ unlock: "session", get: item });
  const locked = fakeBitwarden({ get: item });
  return Effect.gen(function* () {
    assert.deepStrictEqual(
      yield* driver.read({ folder }, references).pipe(Effect.provide(offline.layer)),
      ["hunter2", "sk-live"],
    );
    assert.deepStrictEqual(
      yield* driver.read({ folder }, references).pipe(Effect.provide(locked.layer)),
      [undefined, undefined],
    );
    assert.isFalse(locked.invocations.some((call) => call.startsWith("get")));
  });
});
