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
  runAtomCommand,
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
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { botVault } from "../../state/botVault.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { settingsTargetsAtom } from "../settings/EnvironmentPicker.tsx";
import { QUIET } from "./useConnectedAppsAction.ts";

const decodeSecret = Schema.decodeUnknownSync(OpenbotVaultSecret);
const NOTHING = Atom.make(AsyncResult.initial<never>()).pipe(Atom.withLabel("nitro:no-logins"));

/** Throws a message to show. It never repeats a typed secret. */
function settle<A>(result: AtomCommandResult<A, unknown>): A {
  if (result._tag === "Success") return result.value;
  if (isAtomCommandInterrupted(result)) throw new Error("");
  throw new Error(machineSyncFailureMessage(squashAtomCommandFailure(result), mNow));
}

/** The logins, cards and keys on a machine, wherever it keeps them, and how to change them. */
export function useSavedLogins(environmentId: EnvironmentId) {
  const m = useMessages();
  // An older server only has the keys in its bots' vault.
  const ownKeys = useAtomValue(settingsTargetsAtom, (targets) =>
    targets.some(
      (target) =>
        target.environmentId === environmentId &&
        target.serverConfig.environment.capabilities.machineSync === true,
    ),
  );
  const keysAtom = serverEnvironment.machineSync({ environmentId, input: {} });
  const keys = useAtomValue(ownKeys ? keysAtom : NOTHING);
  const host = useAtomValue(botVault.host({ environmentId, input: {} }));
  const { hostId, bots } = savedLoginHost(AsyncResult.getOrElse(host, () => null));
  const vaultAtom = botVault.items({ environmentId, input: { hostId: hostId ?? "" } });
  const vault = useAtomValue(hostId === null ? NOTHING : vaultAtom);
  const canWriteVault = useAtomValue(
    botVault.change.permissionAtom(environmentId, {
      hostId: hostId ?? "",
      request: { operation: "vault.list", version: "v2" },
    }),
  );
  const canWriteKeys = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const status = AsyncResult.getOrElse(vault, () => null);
  const items = status?.items ?? [];
  const savedKeys = ownKeys ? (AsyncResult.getOrElse(keys, () => null)?.savedKeys ?? []) : null;

  const change = async (request: OpenbotVaultRequest) => {
    settle(
      await runAtomCommand(
        appAtomRegistry,
        botVault.change,
        { environmentId, input: { hostId: hostId ?? "", request } },
        QUIET,
      ),
    );
  };
  const saveItem = (input: OpenbotVaultSave) =>
    change({ operation: "vault.save", version: "v2", input });
  const pending = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
    AsyncResult.isInitial(result);

  return {
    hostId,
    bots,
    vaultStatus: status?.status ?? null,
    rows: savedLogins({ items, savedKeys }, m),
    contacts: items.filter((item) => item.kind === "contact"),
    loading: (ownKeys && pending(keys)) || pending(host) || (hostId !== null && pending(vault)),
    failed:
      (ownKeys ? AsyncResult.isFailure(keys) : AsyncResult.isFailure(host)) ||
      (hostId !== null && AsyncResult.isFailure(vault)),
    canWriteKeys: ownKeys ? canWriteKeys : hostId !== null && canWriteVault,
    canWriteVault: hostId !== null && canWriteVault,
    saveItem,
    saveKey: async (name: SavedKeyName, value: string) => {
      if (!ownKeys) return saveItem(vaultKeySave(items, name, value));
      settle(
        await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.setSavedKey,
          { environmentId, input: { name, value } },
          QUIET,
        ),
      );
      if (hostId !== null) appAtomRegistry.refresh(vaultAtom);
    },
    remove: async (login: {
      readonly savedKey: SavedKeyName | null;
      readonly item: { readonly id: string } | null;
    }) => {
      if (login.savedKey !== null) {
        settle(
          await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.removeSavedKey,
            { environmentId, input: { name: login.savedKey } },
            QUIET,
          ),
        );
        if (hostId !== null) appAtomRegistry.refresh(vaultAtom);
      } else if (login.item !== null) {
        await change({ operation: "vault.delete", version: "v2", id: login.item.id });
      }
    },
    reveal: async (id: string, field: SavedLoginSecret) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        botVault.reveal,
        {
          environmentId,
          input: {
            hostId: hostId ?? "",
            request: { operation: "vault.reveal", version: "v2", id, field },
          },
        },
        QUIET,
      );
      if (result._tag === "Failure") throw new Error(mNow(msg("Couldn’t read this. Try again.")));
      return decodeSecret(result.value).value;
    },
    reset: () => change({ operation: "vault.reset", version: "v2" }),
  };
}
export type SavedLoginsAccess = ReturnType<typeof useSavedLogins>;
