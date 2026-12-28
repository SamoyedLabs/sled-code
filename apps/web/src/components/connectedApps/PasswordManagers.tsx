import type { BotPasswordManager } from "@t3tools/client-runtime/saved-logins";
import type { EnvironmentId, SecretProviderConfig, SecretProviderId } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { botVault } from "../../state/botVault";
import { useEnvironment, type EnvironmentPresentation } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentSessionState } from "../../state/session";
import { secretProviderIcon } from "../Icons";
import {
  classifyProviderEnvironmentAccess,
  resolveRemoteOperateAccess,
} from "../settings/ProviderSettingsPanel.logic";
import { SecretProviderDialog } from "../settings/SecretProviderDialog";
import {
  classifySecretProvider,
  SECRET_PROVIDER_NAMES,
} from "../settings/SecretProviderDialog.logic";
import { secretProviderUses } from "../settings/SecretsSettings.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { BotManagerDialog } from "./BotManagerDialog";
import { EntryList, EntryRow } from "./EntryRow";
import { Confirm } from "./PasswordsPanel";

const BOT_MANAGERS = { bitwarden: "bitwarden", one_password: "onepassword" } as const;
type Kind = keyof typeof BOT_MANAGERS;

/** Bitwarden and 1Password, for logins the user keeps there. */
export function PasswordManagers({
  environmentId,
  hostId,
}: {
  readonly environmentId: EnvironmentId;
  readonly hostId: string | null;
}) {
  const environment = useEnvironment(environmentId);
  if (environment === null || environment.serverConfig?.secretProviderSettings !== true)
    return null;
  return <Managers environment={environment} hostId={hostId} />;
}

function Managers({
  environment,
  hostId,
}: {
  readonly environment: EnvironmentPresentation;
  readonly hostId: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = environment;
  const sessionState = useEnvironmentSessionState(environmentId);
  // The server requires the same grant for password managers as for provider settings.
  const writable =
    classifyProviderEnvironmentAccess({
      connectionPhase: environment.connection.phase,
      hasServerConfig: environment.serverConfig !== null,
      operateAccess: resolveRemoteOperateAccess({
        session: sessionState.data,
        isPending: sessionState.isPending,
        hasError: sessionState.hasError,
      }),
    }).kind === "editable";
  const settings = useEnvironmentSettings(environmentId);
  const providers = settings.secretProviders;
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const bitwarden = useBotManager(environmentId, hostId, "bitwarden");
  const onepassword = useBotManager(environmentId, hostId, "onepassword");
  const forBots = { bitwarden, one_password: onepassword };
  const [dialog, setDialog] = useState<"add" | { readonly id: SecretProviderId } | null>(null);
  const [connecting, setConnecting] = useState<Kind | null>(null);
  const [removing, setRemoving] = useState<{
    readonly id: SecretProviderId;
    readonly label: string;
  } | null>(null);
  const entries = Object.entries(providers) as Array<[SecretProviderId, SecretProviderConfig]>;
  const kinds = entries.map(([, config]) => classifySecretProvider(config).kind);
  const botsOnly = (["bitwarden", "one_password"] as const).filter(
    (kind) => forBots[kind] === "connected" && !kinds.includes(kind),
  );
  const editing = typeof dialog === "object" && dialog !== null ? providers[dialog.id] : undefined;
  const uses = removing === null ? [] : secretProviderUses(settings, removing.id, m);
  if (entries.length === 0 && botsOnly.length === 0 && !writable) return null;

  return (
    <>
      <EntryList title={<T>Password managers</T>}>
        {entries.map(([id, config]) => {
          const { kind } = classifySecretProvider(config);
          const Icon = secretProviderIcon(config.kind);
          return (
            <EntryRow
              key={id}
              icon={<ManagerIcon icon={<Icon aria-hidden />} />}
              title={config.label}
              detail={
                kind === "unsupported"
                  ? gt`Update Sled Code to use it`
                  : hostId === null || forBots[kind] === null
                    ? SECRET_PROVIDER_NAMES[kind]
                    : forBots[kind] === "connected"
                      ? gt`${{ manager: SECRET_PROVIDER_NAMES[kind] }} · All agents`
                      : gt`${{ manager: SECRET_PROVIDER_NAMES[kind] }} · All agents but bots`
              }
              action={
                writable ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="icon-sm"
                          variant="ghost-muted"
                          aria-label={gt`More options for ${{ name: config.label }}`}
                        />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      {kind === "unsupported" ? null : (
                        <>
                          <MenuItem onClick={() => setDialog({ id })}>
                            <PencilIcon />
                            <T>Edit</T>
                          </MenuItem>
                          {hostId === null || forBots[kind] === null ? null : (
                            <MenuItem onClick={() => setConnecting(kind)}>
                              <PlusIcon />
                              {forBots[kind] === "connected" ? (
                                <T>Change the bots’ access</T>
                              ) : (
                                <T>Let bots use it too</T>
                              )}
                            </MenuItem>
                          )}
                          <MenuSeparator />
                        </>
                      )}
                      <MenuItem
                        variant="destructive"
                        onClick={() => setRemoving({ id, label: config.label })}
                      >
                        <Trash2Icon />
                        <T>Remove</T>
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                ) : undefined
              }
            />
          );
        })}
        {botsOnly.map((kind) => {
          const Icon = secretProviderIcon(kind);
          return (
            <EntryRow
              key={kind}
              icon={<ManagerIcon icon={<Icon aria-hidden />} />}
              title={SECRET_PROVIDER_NAMES[kind]}
              detail={gt`Bots only`}
              label={gt`Change ${{ name: SECRET_PROVIDER_NAMES[kind] }}`}
              onClick={() => setConnecting(kind)}
            />
          );
        })}
        {writable ? (
          <EntryRow
            icon={<ManagerIcon icon={<PlusIcon aria-hidden />} />}
            title={gt`Add a password manager`}
            detail={gt`Use the logins and passkeys you keep in Bitwarden or 1Password`}
            onClick={() => setDialog("add")}
          />
        ) : null}
      </EntryList>
      {dialog !== null && writable && (dialog === "add" || editing !== undefined) ? (
        <SecretProviderDialog
          onClose={() => setDialog(null)}
          environmentId={environmentId}
          environmentLabel={environment.label}
          existingIds={new Set(Object.keys(providers))}
          {...(dialog === "add" || editing === undefined
            ? {}
            : { existing: { id: dialog.id, config: editing } })}
        />
      ) : null}
      {connecting !== null && hostId !== null ? (
        <BotManagerDialog
          environmentId={environmentId}
          hostId={hostId}
          manager={BOT_MANAGERS[connecting]}
          name={SECRET_PROVIDER_NAMES[connecting]}
          machine={environment.label}
          onClose={() => setConnecting(null)}
        />
      ) : null}
      <Confirm
        open={removing !== null}
        title={
          <T>
            Remove <Var>{removing?.label}</Var>?
          </T>
        }
        description={
          uses.length === 0 ? (
            <T>Agents can’t use its logins any more. The password manager itself is untouched.</T>
          ) : (
            <T>
              These read from it and will be unset:{" "}
              <Var>{uses.map((use) => use.label).join(", ")}</Var>. The password manager itself is
              untouched.
            </T>
          )
        }
        action={<T>Remove</T>}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing !== null) updateSettings({ secretProviders: { [removing.id]: null } });
        }}
      />
    </>
  );
}

function ManagerIcon({ icon }: { readonly icon: ReactNode }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background text-muted-foreground [&_svg]:size-4.5">
      {icon}
    </span>
  );
}

/** Whether bots can read a password manager, or null when that is unknown. */
function useBotManager(
  environmentId: EnvironmentId,
  hostId: string | null,
  manager: BotPasswordManager,
) {
  const { data } = useEnvironmentQuery(
    hostId === null ? null : botVault.manager({ environmentId, input: { hostId, manager } }),
  );
  return data?.state ?? null;
}
