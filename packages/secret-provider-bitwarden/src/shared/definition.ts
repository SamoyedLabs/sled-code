import { SecretProviderKind } from "@t3tools/contracts";
import { defineSecretProvider } from "@t3tools/secret-provider-core/shared/definition";
import * as Schema from "effect/Schema";

/**
 * The Bitwarden CLI's data folder on the server, signed in to the agents' own account, with that
 * account's master password in a `password` file beside it. Its own folder keeps the agents'
 * account apart from any `bw` login the user has.
 */
export const BitwardenFolder = Schema.String.check(
  Schema.isMaxLength(1024),
  Schema.makeFilter((value: string) =>
    /^(?:\/|~\/|[A-Za-z]:[\\/])[^\0\r\n]*$/.test(value)
      ? true
      : "Bitwarden folder must be a full path, such as ~/.config/agent-vault.",
  ),
).pipe(Schema.brand("BitwardenFolder"));
export type BitwardenFolder = typeof BitwardenFolder.Type;

export const BitwardenSecretProviderConfig = Schema.Struct({ folder: BitwardenFolder });
export type BitwardenSecretProviderConfig = typeof BitwardenSecretProviderConfig.Type;

// The item is passed to the CLI as an argument, so it can never start with `-`.
const REFERENCE = /^bw:\/\/([^/\s-][^/\r\n]*)\/([^/\r\n]*[^/\s])$/;
const MAX_REFERENCE_LENGTH = 1024;

export function parseBitwardenReference(reference: string) {
  const match = reference.length <= MAX_REFERENCE_LENGTH ? REFERENCE.exec(reference) : null;
  return match === null ? undefined : { item: match[1]!, field: match[2]! };
}

export const definition = defineSecretProvider({
  kind: SecretProviderKind.make("bitwarden"),
  label: "Bitwarden",
  configSchema: BitwardenSecretProviderConfig,
  isReference: (reference) => parseBitwardenReference(reference) !== undefined,
  referencePlaceholder: "bw://item/password",
  invalidReferenceMessage: "Use a Bitwarden reference like bw://item/password.",
});
