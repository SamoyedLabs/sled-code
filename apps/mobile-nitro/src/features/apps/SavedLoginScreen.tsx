import { parseSavedKeyName, SAVED_KEY_NAME_HINT } from "@t3tools/client-runtime/machine-sync";
import {
  contactAddress,
  SAVED_LOGIN_FIELDS,
  savedLoginDraft,
  savedLoginSave,
  savedLoginSecrets,
  type SavedLogin,
  type SavedLoginSecret,
} from "@t3tools/client-runtime/saved-logins";
import { msg } from "gt-i18n";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import type { SecureTextFieldView } from "app-t3uikit";
import { useRef, useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { AppsRoutes } from "../../routes.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { useTheme } from "../../ui/theme.ts";
import { chooseOption, confirmAlert, copyText, showAlert } from "../../ui/uikit.ts";
import { ActionRow, Note, SettingsPage } from "../settings/controls.tsx";
import { FormField } from "./FormField.tsx";
import { type SavedLoginsAccess, useSavedLogins } from "./useSavedLogins.ts";

/** Adds or changes one login, key, card or contact. */
export function SavedLoginScreen() {
  const m = useMessages();
  const { environmentId, kind, id } = useRoute().params as AppsRoutes["SavedLogin"];
  const access = useSavedLogins(environmentId);
  // The one that was opened stays up while a save or delete replaces the list.
  const [login, setLogin] = useState<SavedLogin | null>(null);
  const current = access.rows.find((row) => row.id === id) ?? null;
  if (current !== null && login === null) setLogin(current);
  const ready = id === null ? !access.loading : login !== null;
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar itemStyle="standard" />
      {ready ? (
        <Form key={login?.id ?? "new"} kind={kind} login={login} access={access} />
      ) : (
        <SettingsPage>
          {access.loading ? (
            <View layout={{ alignItems: "center", paddingTop: 48 }}>
              <ActivityIndicator />
            </View>
          ) : (
            <Note>{m(msg("This isn’t saved any more."))}</Note>
          )}
        </SettingsPage>
      )}
    </View>
  );
}

function Form({
  kind,
  login,
  access,
}: {
  readonly kind: SavedLogin["kind"];
  readonly login: SavedLogin | null;
  readonly access: SavedLoginsAccess;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation();
  const saved = login?.item ?? null;
  const [draft, setDraft] = useState(() => savedLoginDraft(login));
  const [fillSites, setFillSites] = useState(saved?.kind === "card" ? saved.fillSites : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const secretViews = useRef(new Map<string, SecureTextFieldView>());
  const writable = kind === "apiKey" ? access.canWriteKeys : access.canWriteVault;
  const keyName = parseSavedKeyName(draft.name ?? "");
  const input = kind === "apiKey" ? null : savedLoginSave(kind, saved, draft, fillSites);
  const ready =
    kind === "apiKey" ? keyName !== undefined && (draft.key ?? "").trim() !== "" : input !== null;
  const stored =
    login !== null && (saved?.kind === "login" ? saved.hasPassword : saved?.kind !== "contact");
  const fields = SAVED_LOGIN_FIELDS[kind].filter(
    ({ name }) => !(kind === "apiKey" && login !== null && name === "name"),
  );
  const billing =
    access.contacts.find((contact) => contact.id === (draft.billingContactId ?? "")) ?? null;
  const contactName = (contact: (typeof access.contacts)[number]) =>
    contact.label || contact.fullName || contactAddress(contact);

  /** Resolves whether it worked. */
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== "" ? cause.message : null);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    const done = await attempt(async () => {
      if (input !== null) await access.saveItem(input);
      else if (keyName !== undefined) await access.saveKey(keyName, draft.key ?? "");
    });
    if (!done) return;
    // iOS offers to keep a filled secret in its own passwords when the form closes.
    for (const view of secretViews.current.values()) view.clear();
    navigation.goBack();
  };
  const remove = async () => {
    if (login === null) return;
    const confirmed = await confirmAlert({
      title: mNow(msg`Delete ${{ name: login.title }}?`),
      message:
        kind === "apiKey"
          ? mNow(msg("Agents will ask you for it again. Your other synced machines delete it too."))
          : mNow(msg("Agents can’t use it any more. You can’t undo this.")),
      confirmTitle: mNow(msg("Delete")),
      destructive: true,
    });
    if (confirmed && (await attempt(() => access.remove(login)))) navigation.goBack();
  };
  const show = (label: string, field: SavedLoginSecret) =>
    attempt(async () => {
      if (saved === null) return;
      const value = await access.reveal(saved.id, field);
      const choice = await showAlert(label, value, [
        { title: mNow(msg("Done")), style: "cancel" },
        { title: mNow(msg("Copy")) },
      ]);
      if (choice === 1) copyText(value);
    });
  const chooseBilling = async () => {
    const options = [
      { title: mNow(msg("None")), selected: billing === null },
      ...access.contacts.map((contact) => ({
        title: contactName(contact),
        selected: contact === billing,
      })),
    ];
    const index = await chooseOption(mNow(msg("Billing address")), options);
    if (index < 0) return;
    const chosen = index === 0 ? "" : (access.contacts[index - 1]?.id ?? "");
    setDraft((last) => ({ ...last, billingContactId: chosen }));
  };

  const plain =
    saved?.kind === "login" && saved.username !== ""
      ? { value: saved.username, label: m(msg("Copy username")) }
      : saved?.kind === "contact" && contactAddress(saved) !== ""
        ? { value: contactAddress(saved), label: m(msg("Copy address")) }
        : null;
  const secrets = login === null ? [] : savedLoginSecrets(login);

  return (
    <SettingsPage lazy>
      {plain === null && secrets.length === 0 ? null : (
        <GroupedSection key="saved">
          {plain === null ? null : (
            <ActionRow
              icon="doc.on.doc"
              title={plain.label}
              onPress={() => copyText(plain.value)}
            />
          )}
          {secrets.flatMap(({ field, copy, show: showLabel }) => [
            <ActionRow
              key={`copy-${field}`}
              icon="doc.on.doc"
              title={m(copy)}
              disabled={busy}
              onPress={() =>
                void attempt(async () => {
                  if (saved !== null) copyText(await access.reveal(saved.id, field));
                })
              }
            />,
            <ActionRow
              key={`show-${field}`}
              icon="eye"
              title={m(showLabel)}
              disabled={busy}
              onPress={() => void show(login?.title ?? "", field)}
            />,
          ])}
        </GroupedSection>
      )}
      {writable ? (
        <GroupedSection
          key="fields"
          footer={
            kind === "apiKey"
              ? m(msg("Agents ask for it by name. It stays out of the chat."))
              : kind === "contact"
                ? m(msg("Agents fill in forms with it."))
                : m(msg("It’s typed into the page for the agent, which never sees it."))
          }
        >
          {fields.map((field) => (
            <FormField
              key={field.name}
              field={field}
              defaultValue={draft[field.name] ?? ""}
              {...(field.input === "secret" && stored
                ? { placeholder: m(msg("Saved. Type to replace it.")) }
                : field.input === "country"
                  ? { placeholder: "US" }
                  : {})}
              onChange={(value) => setDraft((last) => ({ ...last, [field.name]: value }))}
              onSecretMount={(view) => {
                if (view === null) secretViews.current.delete(field.name);
                else secretViews.current.set(field.name, view);
              }}
            />
          ))}
          {kind === "card" && access.contacts.length > 0 ? (
            <GroupedRow
              title={m(msg("Billing address"))}
              detail={billing === null ? m(msg("None")) : contactName(billing)}
              chevron
              onPress={() => void chooseBilling()}
            />
          ) : null}
        </GroupedSection>
      ) : null}
      {writable && fillSites.length > 0 ? (
        <GroupedSection
          key="sites"
          title={m(msg("Sites that may use this card without asking"))}
          footer={m(msg("Tap a site to remove it, then save."))}
        >
          {fillSites.map((site) => (
            <ActionRow
              key={site}
              icon="globe"
              title={site}
              onPress={() => setFillSites(fillSites.filter((kept) => kept !== site))}
            />
          ))}
        </GroupedSection>
      ) : null}
      {kind === "apiKey" && login === null && (draft.name ?? "") !== "" && keyName === undefined ? (
        <Note key="name" tone="danger">
          {m(SAVED_KEY_NAME_HINT)}
        </Note>
      ) : kind === "apiKey" &&
        login === null &&
        access.rows.some(({ savedKey }) => savedKey !== null && savedKey === keyName) ? (
        <Note key="name">{m(msg("This replaces the key saved under that name."))}</Note>
      ) : null}
      {error === null ? null : (
        <Note key="error" tone="danger">
          {error}
        </Note>
      )}
      {writable ? (
        <Button
          key="save"
          tone="primary"
          fullWidth
          label={m(msg("Save"))}
          disabled={busy || !ready}
          onPress={() => void save()}
        />
      ) : null}
      {writable && login !== null ? (
        <GroupedSection key="delete">
          <GroupedRow
            icon="trash"
            title={m(msg("Delete"))}
            tint={theme.danger}
            disabled={busy}
            onPress={() => void remove()}
          />
        </GroupedSection>
      ) : null}
    </SettingsPage>
  );
}
