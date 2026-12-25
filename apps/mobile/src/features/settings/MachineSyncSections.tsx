import { useAtomValue } from "@effect/atom-react";
import {
  machineSyncFailureMessage,
  parseSavedKeyName,
  SAVED_KEY_NAME_HINT,
  syncedMachines,
} from "@t3tools/client-runtime/machine-sync";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, SavedKeyName } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import { Sheet } from "../../components/ui/Sheet";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

// A failure's cause can hold the typed key; keep it out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/** Keys agents may use without asking, and the machines that share them, MCP servers and skills. */
export function MachineSyncSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const query = useEnvironmentQuery(serverEnvironment.machineSync({ environmentId, input: {} }));
  const canWrite = useAtomValue(serverEnvironment.setSavedKey.permissionAtom(environmentId));
  const setSyncedMachine = useAtomCommand(serverEnvironment.setSyncedMachine, quiet);
  const removeSavedKey = useAtomCommand(serverEnvironment.removeSavedKey, quiet);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<EnvironmentId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = query.data;
  if (status === null) {
    return query.error === null ? null : (
      <Text className="px-2 text-sm text-danger-foreground">{query.error}</Text>
    );
  }
  const machines = syncedMachines(status, m);

  const report = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setError(machineSyncFailureMessage(squashAtomCommandFailure(result), m));
    }
  };
  const confirmRemoval = (name: SavedKeyName) =>
    Dialog.alert(
      gt`Remove ${{ name }}?`,
      gt`Agents will ask you for it again. Synced machines remove it too.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Remove key`,
          style: "destructive",
          onPress: () => {
            setError(null);
            void removeSavedKey({ environmentId, input: { name } }).then(report);
          },
        },
      ],
    );

  return (
    <>
      <SettingsSection
        title={gt`Saved keys`}
        footer={
          status.savedKeys.length === 0
            ? gt`Save an API key or SSH key once, and any agent here can use it without asking you.`
            : gt`Tap a key to remove it.`
        }
      >
        {status.savedKeys.map((name) => (
          <SettingsActionRow
            key={name}
            icon="lock"
            label={name}
            disabled={!canWrite}
            onPress={() => confirmRemoval(name)}
          />
        ))}
        <SettingsActionRow
          icon="plus"
          label={gt`Add key`}
          disabled={!canWrite}
          onPress={() => setAdding(true)}
        />
      </SettingsSection>
      <SettingsSection
        title={gt`Synced machines`}
        footer={[
          gt`Synced machines share saved keys, MCP servers and your personal skills. A machine you turn off keeps what it already has.`,
          machines.notice,
          machines.summary,
          machines.skipped,
        ]
          .filter((line) => line !== null)
          .join("\n\n")}
      >
        {machines.rows.map((machine) => (
          <SettingsSwitchRow
            key={machine.environmentId}
            icon="desktopcomputer"
            label={machine.label}
            {...(machine.detail === null ? {} : { subtitle: machine.detail })}
            value={machine.synced}
            disabled={!canWrite || !machine.canChange || changing !== null}
            onValueChange={(synced) => {
              setChanging(machine.environmentId);
              setError(null);
              void setSyncedMachine({
                environmentId,
                input: { environmentId: machine.environmentId, synced },
              })
                .then(report)
                .finally(() => setChanging(null));
            }}
          />
        ))}
      </SettingsSection>
      {error !== null ? (
        <Text accessibilityRole="alert" className="px-2 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
      {adding ? (
        <AddSavedKeySheet
          environmentId={environmentId}
          taken={status.savedKeys}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}

function AddSavedKeySheet(props: {
  readonly environmentId: EnvironmentId;
  readonly taken: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const setSavedKey = useAtomCommand(serverEnvironment.setSavedKey, quiet);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Submit then a tap can both run before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const parsed = parseSavedKeyName(name);
  const save = async (typed: string) => {
    if (inFlight.current || parsed === undefined || typed.trim() === "") return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    // iOS offers to save a masked field that leaves the screen with text in it as a password.
    setValue("");
    const result = await setSavedKey({
      environmentId: props.environmentId,
      input: { name: parsed, value: typed },
    }).finally(() => {
      inFlight.current = false;
      setSaving(false);
    });
    if (result._tag === "Success") return props.onClose();
    setValue(typed);
    if (isAtomCommandInterrupted(result)) return;
    setError(machineSyncFailureMessage(squashAtomCommandFailure(result), m));
  };
  return (
    <Sheet title={gt`Add a saved key`} onClose={props.onClose} dismissDisabled={saving}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          {gt`Any agent on this machine, and on machines it syncs with, can use it.`}
        </Text>
        <View className="gap-1.5">
          <Text className="font-t3-medium text-sm text-foreground-muted">{gt`Name`}</Text>
          <TextInput
            accessibilityLabel={gt`Name`}
            placeholder="github-token"
            value={name}
            onChangeText={setName}
            editable={!saving}
            autoCorrect={false}
            autoCapitalize="none"
            autoComplete="off"
            textContentType="none"
            spellCheck={false}
            returnKeyType="done"
          />
          {name.trim() !== "" && parsed === undefined ? (
            <Text className="font-sans text-sm text-warning-foreground">
              {m(SAVED_KEY_NAME_HINT)}
            </Text>
          ) : parsed !== undefined && props.taken.includes(parsed) ? (
            <Text className="font-sans text-sm text-foreground-muted">
              {gt`This replaces the key saved under that name.`}
            </Text>
          ) : null}
        </View>
        <View className="gap-1.5">
          <Text className="font-t3-medium text-sm text-foreground-muted">{gt`Key`}</Text>
          <SecretTextInput
            accessibilityLabel={gt`Key`}
            placeholder={gt`API key, token or private SSH key`}
            value={value}
            onChangeText={setValue}
            editable={!saving}
            returnKeyType="done"
            onSubmitEditing={(typed) => void save(typed)}
          />
        </View>
        {error !== null ? (
          <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
        <Button
          label={gt`Save key`}
          tone="primary"
          fullWidth
          disabled={saving || parsed === undefined || value.trim() === ""}
          onPress={() => void save(value)}
        />
      </ScrollView>
    </Sheet>
  );
}
