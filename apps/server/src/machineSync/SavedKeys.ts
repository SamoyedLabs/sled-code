// Keys the user saved for agents, by name. They sit in the owner-only secret store; clients and
// models see names only, and MachineSync copies them to the user's other machines.
import { MachineSyncError, SavedKeyName, type SavedKeySetInput } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

const STORE_NAME = "saved-keys";
const Keys = Schema.fromJsonString(Schema.Record(SavedKeyName, Schema.String));
const encodeKeys = Schema.encodeEffect(Keys);
const decodeKeys = Schema.decodeUnknownEffect(Keys);

/** OpenSSH refuses a private key whose last line has no line break, which pasting often drops. */
const normalized = (value: string) =>
  value.trimStart().startsWith("-----BEGIN ")
    ? `${value.replaceAll("\r\n", "\n").trim()}\n`
    : value.trim();

export class SavedKeys extends Context.Service<
  SavedKeys,
  {
    readonly all: Effect.Effect<Readonly<Record<SavedKeyName, string>>, MachineSyncError>;
    readonly set: (input: SavedKeySetInput) => Effect.Effect<void, MachineSyncError>;
    readonly remove: (name: SavedKeyName) => Effect.Effect<void, MachineSyncError>;
    readonly changes: Stream.Stream<void>;
  }
>()("t3/machineSync/SavedKeys") {}

const make = Effect.gen(function* () {
  const store = yield* ServerSecretStore.ServerSecretStore;
  const changed = yield* PubSub.sliding<void>(1);
  const lock = yield* Semaphore.make(1);
  const storeFailed = Effect.mapError(
    (cause: unknown) => new MachineSyncError({ reason: "store_failed", cause }),
  );

  const all = store.get(STORE_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed({} as Readonly<Record<SavedKeyName, string>>),
        onSome: (bytes) => decodeKeys(new TextDecoder().decode(bytes)),
      }),
    ),
    storeFailed,
  );
  const update = Effect.fn("SavedKeys.update")(function* (
    change: (keys: Map<SavedKeyName, string>) => void,
  ) {
    const keys = new Map(Object.entries(yield* all) as Array<[SavedKeyName, string]>);
    change(keys);
    const encoded = yield* encodeKeys(Object.fromEntries(keys)).pipe(storeFailed);
    yield* store.set(STORE_NAME, new TextEncoder().encode(encoded)).pipe(storeFailed);
    yield* PubSub.publish(changed, undefined);
  }, lock.withPermits(1));

  return SavedKeys.of({
    all,
    set: Effect.fn("SavedKeys.set")(({ name, value }) =>
      update((keys) => keys.set(name, normalized(value))),
    ),
    remove: Effect.fn("SavedKeys.remove")((name) => update((keys) => keys.delete(name))),
    changes: Stream.fromPubSub(changed),
  });
});

export const layer = Layer.effect(SavedKeys, make);
