import { useAtomValue } from "@effect/atom-react";
import { machineSyncFailureMessage } from "@t3tools/client-runtime/machine-sync";
import {
  savedLoginHost,
  savedLogins,
  vaultKeySave,
  type SavedLoginSecret,
} from "@t3tools/client-runtime/saved-logins";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  OpenbotVaultSecret,
  type EnvironmentId,
  type OpenbotVaultRequest,
  type OpenbotVaultSave,
  type SavedKeyName,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";

import { botVault } from "../../state/botVault";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { QUIET } from "./useConnectedAppsAction";

const decodeSecret = Schema.decodeUnknownSync(OpenbotVaultSecret);

/** The logins, cards and keys on a machine, wherever it keeps them, and how to change them. */
export function useSavedLogins(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const environment = useEnvironment(environmentId);
  // An older server only has the keys in its bots' vault.
  const ownKeys = environment?.serverConfig?.environment.capabilities.machineSync === true;
  const keys = useEnvironmentQuery(
    ownKeys ? serverEnvironment.machineSync({ environmentId, input: {} }) : null,
  );
  const host = useEnvironmentQuery(botVault.host({ environmentId, input: {} }));
  const { hostId, bots } = savedLoginHost(host.data);
  const vault = useEnvironmentQuery(
    hostId === null ? null : botVault.items({ environmentId, input: { hostId } }),
  );
  const canWriteVault = useAtomValue(
    botVault.change.permissionAtom(environmentId, {
      hostId: hostId ?? "",
      request: { operation: "vault.list", version: "v2" },
    }),
  );
  const canWriteKeys = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const setSavedKey = useAtomCommand(serverEnvironment.setSavedKey, QUIET);
  const removeSavedKey = useAtomCommand(serverEnvironment.removeSavedKey, QUIET);
  const changeVault = useAtomCommand(botVault.change, QUIET);
  const readVault = useAtomCommand(botVault.reveal, QUIET);

  /** Throws a message to show. It never repeats a typed secret. */
  const settle = <A>(result: AtomCommandResult<A, unknown>): A => {
    if (result._tag === "Success") return result.value;
    if (isAtomCommandInterrupted(result)) throw new Error("");
    throw new Error(machineSyncFailureMessage(squashAtomCommandFailure(result), m));
  };
  const vaultRequest = (request: OpenbotVaultRequest) => ({
    environmentId,
    input: { hostId: hostId ?? "", request },
  });
  const items = vault.data?.items ?? [];

  return {
    hostId,
    bots,
    vaultStatus: vault.data?.status ?? null,
    rows: savedLogins({ items, savedKeys: ownKeys ? (keys.data?.savedKeys ?? []) : null }, m),
    contacts: items.filter((item) => item.kind === "contact"),
    loading:
      (ownKeys && keys.data === null && keys.error === null) ||
      (host.data === null && host.error === null) ||
      (hostId !== null && vault.data === null && vault.error === null),
    error: (ownKeys ? keys.error : host.error) ?? vault.error,
    canWriteKeys: ownKeys ? canWriteKeys : hostId !== null && canWriteVault,
    canWriteVault: hostId !== null && canWriteVault,
    saveItem: async (input: OpenbotVaultSave) => {
      settle(await changeVault(vaultRequest({ operation: "vault.save", version: "v2", input })));
    },
    saveKey: async (name: SavedKeyName, value: string) => {
      if (ownKeys) {
        settle(await setSavedKey({ environmentId, input: { name, value } }));
        vault.refresh();
        return;
      }
      const input = vaultKeySave(items, name, value);
      settle(await changeVault(vaultRequest({ operation: "vault.save", version: "v2", input })));
    },
    remove: async (login: {
      readonly savedKey: SavedKeyName | null;
      readonly item: { readonly id: string } | null;
    }) => {
      if (login.savedKey !== null) {
        settle(await removeSavedKey({ environmentId, input: { name: login.savedKey } }));
        vault.refresh();
      } else if (login.item !== null) {
        settle(
          await changeVault(
            vaultRequest({ operation: "vault.delete", version: "v2", id: login.item.id }),
          ),
        );
      }
    },
    reveal: async (id: string, field: SavedLoginSecret) => {
      const result = await readVault(
        vaultRequest({ operation: "vault.reveal", version: "v2", id, field }),
      );
      if (result._tag === "Failure") throw new Error(gt`Couldn’t read this. Try again.`);
      return decodeSecret(result.value).value;
    },
    importCsv: async (csv: string) => {
      settle(await changeVault(vaultRequest({ operation: "vault.import", csv })));
    },
    reset: async () => {
      settle(await changeVault(vaultRequest({ operation: "vault.reset", version: "v2" })));
    },
  };
}
export type SavedLoginsAccess = ReturnType<typeof useSavedLogins>;
