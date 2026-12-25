import type { SecretProviderKind } from "@t3tools/contracts";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { ChildProcessSpawner } from "effect/process";

import type { SecretProviderDefinition } from "../shared/definition.ts";

/** What the server gives every driver. A driver builds anything else it needs itself. */
export type SecretProviderDriverServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | SecureRandom.SecureRandom;

/** A passkey as a virtual authenticator takes it: standard base64, the key in PKCS#8. */
export interface StoredPasskey {
  readonly rpId: string;
  readonly account: string;
  readonly credentialId: string;
  readonly privateKey: string;
  readonly userHandle: string | undefined;
  readonly discoverable: boolean;
  /** Uses so far. Password managers that sync keep it at 0. */
  readonly counter: number;
}

export interface SecretProviderDriver {
  readonly kind: SecretProviderKind;
  readonly definition: SecretProviderDefinition;
  /**
   * Values in input order; `undefined` marks a reference that could not be read. `config` has
   * decoded with the definition's `configSchema` and every reference passed its `isReference`.
   */
  readonly read: (
    config: unknown,
    references: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string | undefined>, never, SecretProviderDriverServices>;
  /** Every passkey it holds, or `undefined` when it could not be read. Absent for kinds that keep passkeys to themselves. */
  readonly passkeys?: (
    config: unknown,
  ) => Effect.Effect<ReadonlyArray<StoredPasskey> | undefined, never, SecretProviderDriverServices>;
}

export const defineSecretProviderDriver = <Config>(driver: {
  readonly kind: SecretProviderKind;
  readonly definition: SecretProviderDefinition<Config>;
  readonly read: (
    config: Config,
    references: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string | undefined>, never, SecretProviderDriverServices>;
  readonly passkeys?: (
    config: Config,
  ) => Effect.Effect<ReadonlyArray<StoredPasskey> | undefined, never, SecretProviderDriverServices>;
}): SecretProviderDriver => {
  const isConfig = Schema.is(driver.definition.configSchema);
  const { passkeys } = driver;
  return {
    kind: driver.kind,
    definition: driver.definition,
    read: (config, references) =>
      isConfig(config)
        ? driver.read(config, references)
        : Effect.succeed(references.map(() => undefined)),
    ...(passkeys === undefined
      ? {}
      : {
          passkeys: (config: unknown) => (isConfig(config) ? passkeys(config) : Effect.undefined),
        }),
  };
};
