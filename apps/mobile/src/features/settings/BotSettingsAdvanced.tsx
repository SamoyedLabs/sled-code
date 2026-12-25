import { useState } from "react";
import { View } from "react-native";
import {
  settingControlGroups,
  settingIsRead,
  settingSectionRead,
  settingsAdvanced,
  type SettingsActions,
  type SettingControl,
} from "@t3tools/client-runtime/openbot/settings";
import { T, useGT } from "gt-react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { BotSheetRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { useBotSettings } from "./useBotSettings";

type Props = {
  agentId?: string | undefined;
  capabilities: readonly string[];
  actions: SettingsActions;
};

export function BotSettingsAdvanced({
  exclude = [],
  ...props
}: Props & { exclude?: readonly string[] }) {
  const gt = useGT();
  const sections = settingsAdvanced(props.agentId, props.capabilities, {}, {}).filter(
    (section) => !exclude.includes(section.id),
  );
  if (sections.length === 0) return null;
  return (
    <SettingsSection title={gt`More settings`}>
      {sections.map((section) => (
        <BotSheetRow key={section.id} label={section.title}>
          <AdvancedSection {...props} id={section.id} />
        </BotSheetRow>
      ))}
    </SettingsSection>
  );
}

function AdvancedSection({ agentId, capabilities, actions, id }: Props & { id: string }) {
  const gt = useGT();
  const c = useBotSettings(actions);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const section = settingsAdvanced(agentId, capabilities, c.results, drafts).find(
    (item) => item.id === id,
  );
  const read = section && settingSectionRead(section);
  const request = read?.request;
  const canRead = !request || actions.can(request);
  const loaded = !request || Object.hasOwn(c.results, request.operation);
  const load = () => {
    if (request) void c.run(request.operation, request.parameters);
  };
  useLoadOnOpen(canRead && Boolean(request), load);
  const activate = (control: SettingControl) => {
    const key = control.inputKey;
    if (key) {
      setDrafts((current) => ({ ...current, [key]: control.value ?? "" }));
      return;
    }
    const change = control.request;
    if (!change) return;
    const run = async () => {
      const result = await c.run(change.operation, change.parameters);
      if (result !== null && !settingIsRead(change)) load();
    };
    if (control.confirm)
      Dialog.alert(control.label, gt`This changes the settings on the bot computer.`, [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Continue`, onPress: () => void run() },
      ]);
    else void run();
  };
  if (!section) return null;
  const controls = section.controls.filter((control) => control !== read);
  return (
    <View className="gap-4">
      {!canRead ? (
        <Text className="text-foreground-muted">
          <T>You need permission to see these settings.</T>
        </Text>
      ) : !loaded ? (
        <>
          <Text accessibilityRole="text" className="text-foreground-muted">
            {c.busy ? gt`Loading…` : gt`These settings didn’t load.`}
          </Text>
          {!c.busy && <Button label={gt`Try again`} tone="secondary" onPress={load} />}
        </>
      ) : (
        <>
          {controls.length === 0 && (
            <Text className="text-foreground-muted">
              <T>Nothing here yet.</T>
            </Text>
          )}
          {settingControlGroups(controls).map((group) => (
            <View
              key={group[0]!.id}
              className={group[0]!.kind === "button" ? "flex-row flex-wrap gap-2" : "gap-2"}
            >
              {group.map((control) => {
                const inputKey = control.inputKey;
                return control.kind === "text" ? (
                  <Text key={control.id} className="text-foreground-muted">
                    {control.label}
                  </Text>
                ) : control.kind === "input" ? (
                  <View key={control.id} className="gap-2">
                    <Text>{control.label}</Text>
                    <AppTextInput
                      accessibilityLabel={control.label}
                      value={control.value ?? ""}
                      editable={!c.busy}
                      onChangeText={(value) => {
                        if (inputKey) setDrafts((current) => ({ ...current, [inputKey]: value }));
                      }}
                    />
                  </View>
                ) : (
                  <Button
                    key={control.id}
                    size="compact"
                    tone="secondary"
                    label={control.label}
                    disabled={
                      c.busy || (!inputKey && (!control.request || !actions.can(control.request)))
                    }
                    onPress={() => activate(control)}
                  />
                );
              })}
            </View>
          ))}
        </>
      )}
      {c.notice && (
        <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
          {c.notice}
        </Text>
      )}
    </View>
  );
}
