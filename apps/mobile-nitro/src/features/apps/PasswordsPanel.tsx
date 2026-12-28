import {
  SAVED_LOGIN_KINDS,
  savedLoginMatches,
  type SavedLoginKind,
} from "@t3tools/client-runtime/saved-logins";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, SecretProviderConfig } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import { botVault } from "../../state/botVault.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert } from "../../ui/uikit.ts";
import { ActionRow, Note } from "../settings/controls.tsx";
import { CenteredText, Invite } from "./AppsPanel.tsx";
import { EntryRow } from "./EntryRow.tsx";
import { SavedLoginIcon } from "./SavedLoginIcon.tsx";
import { QUIET } from "./useConnectedAppsAction.ts";
import type { SavedLoginsAccess } from "./useSavedLogins.ts";

const KINDS = [
  "login",
  "apiKey",
  "card",
  "contact",
] as const satisfies ReadonlyArray<SavedLoginKind>;
const MANAGERS: Readonly<Record<string, string>> = {
  bitwarden: "Bitwarden",
  one_password: "1Password",
};

/** Every password and key agents on a machine can use, in one list. */
export function PasswordsPanel({
  environmentId,
  access,
  query,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly access: SavedLoginsAccess;
  readonly query: string;
  readonly providers: Readonly<Record<string, SecretProviderConfig>>;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<AppsRoutes>>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = access.rows.filter((row) => savedLoginMatches(row, query));
  const managers = Object.entries(providers);

  const startBots = async () => {
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(
      appAtomRegistry,
      botVault.startBots,
      { environmentId, input: {} },
      QUIET,
    );
    setBusy(false);
    if (result._tag === "Failure") setError(mNow(msg("Couldn’t turn it on. Try again.")));
  };
  const reset = async () => {
    const confirmed = await confirmAlert({
      title: mNow(msg("Delete all logins and cards?")),
      message: mNow(msg("This machine forgets them. You can’t undo this.")),
      confirmTitle: mNow(msg("Delete all")),
      destructive: true,
    });
    if (!confirmed) return;
    await access.reset().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : null);
    });
  };

  if (access.loading) {
    return (
      <View layout={{ alignItems: "center", paddingTop: 48 }}>
        <ActivityIndicator />
      </View>
    );
  }
  return (
    <>
      {error === null ? null : <Note tone="danger">{error}</Note>}
      {access.failed ? (
        <Note tone="danger">{m(msg("This machine didn’t answer. Try again in a moment."))}</Note>
      ) : null}
      {access.vaultStatus === null || access.vaultStatus === "ready" ? null : (
        <GroupedSection
          footer={
            access.vaultStatus === "unreadable"
              ? m(
                  msg(
                    "They’re still on this machine, but its keychain changed. Reset to start over without them. Your keys stay.",
                  ),
                )
              : m(msg("It has no keyring to protect them. Set one up, then open this page again."))
          }
        >
          <GroupedRow
            icon="exclamationmark.triangle"
            iconColor={theme.warning}
            title={
              access.vaultStatus === "unreadable"
                ? m(msg("Logins and cards can’t be opened"))
                : m(msg("This machine can’t keep logins and cards"))
            }
          />
          {access.vaultStatus === "unreadable" && access.canWriteVault ? (
            <GroupedRow title={m(msg("Reset"))} tint={theme.danger} onPress={() => void reset()} />
          ) : null}
        </GroupedSection>
      )}
      {access.rows.length === 0 ? (
        <Invite
          icon="key"
          title={m(msg("Save a password or key once"))}
          detail={m(
            msg("Any agent on this machine can sign in with it, without asking you again."),
          )}
        />
      ) : rows.length === 0 ? (
        <CenteredText>{m(msg`Nothing matches “${{ query }}”.`)}</CenteredText>
      ) : null}
      {KINDS.map((kind) => {
        const group = rows.filter((row) => row.kind === kind);
        if (group.length === 0) return null;
        return (
          <GroupedSection key={kind} title={m(SAVED_LOGIN_KINDS[kind].many)}>
            {group.map((row) => (
              <EntryRow
                key={row.id}
                icon={<SavedLoginIcon login={row} />}
                title={row.title}
                detail={row.detail}
                trailing={<Icon name="chevron.right" size={16} color={theme.chevron} />}
                onPress={() =>
                  navigation.navigate("SavedLogin", {
                    environmentId,
                    kind,
                    id: row.id,
                    name: row.title,
                  })
                }
              />
            ))}
          </GroupedSection>
        );
      })}
      {access.hostId !== null ? null : access.bots === "unavailable" ? (
        <Note>
          {m(
            msg(
              "This machine can keep keys only. For logins and cards, add a password manager or use a machine with the desktop app.",
            ),
          )}
        </Note>
      ) : (
        <GroupedSection
          footer={m(msg("They’re typed into pages by this machine’s bot service, which is off."))}
        >
          <ActionRow
            icon="power"
            title={m(msg("Save website logins and cards too"))}
            busy={busy || access.bots === "starting"}
            onPress={() => void startBots()}
          />
        </GroupedSection>
      )}
      {managers.length === 0 || query !== "" ? null : (
        <GroupedSection
          title={m(msg("Password managers"))}
          footer={m(msg("Change these in Sled Code on a computer."))}
        >
          {managers.map(([id, { kind, label }]) => (
            <GroupedRow
              key={id}
              icon="lock.shield"
              title={label}
              {...(MANAGERS[kind] === undefined ? {} : { detail: MANAGERS[kind] })}
            />
          ))}
        </GroupedSection>
      )}
    </>
  );
}
