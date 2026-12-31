import type * as Schema from "effect/Schema";
import {
  SETTING_FORMS,
  settingOptions,
  settingRecord,
  settingRequest,
  type SettingsActions,
  type SettingsField,
} from "@t3tools/client-runtime/openbot/settings";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { BotSettingsAdvanced } from "./BotSettingsAdvanced";
import { BotMenuRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useBotSettings } from "./useBotSettings";

// Time zone, memory and storage have their own rows on a computer's pages.
const HOST_PAGES_COVER: readonly string[] = [
  "host-timezone",
  "agent-memory-limit",
  "memory-review",
  "storage",
];

export function BotSettings({
  agentId,
  capabilities,
  actions,
}: {
  agentId?: string | undefined;
  capabilities: readonly string[];
  actions: SettingsActions;
}) {
  const gt = useGT();
  const forms = SETTING_FORMS.filter(
    (form) =>
      form.agent === Boolean(agentId) &&
      !HOST_PAGES_COVER.includes(form.id) &&
      capabilities.includes(`${form.id}-v1`),
  );
  return (
    <>
      {forms.length > 0 && (
        <SettingsSection title={agentId ? gt`How this bot works` : gt`Models`}>
          {forms.map((form) => (
            <SettingForm key={form.id} form={form} agentId={agentId} actions={actions} />
          ))}
        </SettingsSection>
      )}
      <BotSettingsAdvanced
        agentId={agentId}
        capabilities={capabilities}
        actions={actions}
        exclude={agentId ? [] : HOST_PAGES_COVER}
      />
    </>
  );
}

function SettingForm({
  form,
  agentId,
  actions,
}: {
  form: (typeof SETTING_FORMS)[number];
  agentId: string | undefined;
  actions: SettingsActions;
}) {
  const gt = useGT();
  const c = useBotSettings(actions);
  const fields: readonly SettingsField[] = form.fields;
  const scope: Record<string, Schema.Json> = form.agent && agentId ? { agentId } : {};
  const read = settingRequest(form.read, scope);
  const canRead = read !== null && actions.can(read);
  const value = c.results[form.read] ?? c.results[form.update];
  const data = settingRecord(value);
  const load = () => void c.run(form.read, scope);
  useLoadOnOpen(canRead, load);
  if (!canRead) return null;
  const body = (key: string, next: Schema.Json) => ({
    ...scope,
    ...Object.fromEntries(fields.map((field) => [field.key, data[field.key] ?? null])),
    [key]: next,
  });
  const save = async (key: string, next: Schema.Json) => {
    if ((await c.run(form.update, body(key, next))) !== null) await c.run(form.read, scope);
  };
  return (
    <>
      {fields.map((field) => {
        const options = settingOptions(field, value);
        const current = data[field.key] ?? null;
        const request = settingRequest(form.update, body(field.key, options[0]?.value ?? null));
        const disabled = c.busy || value === undefined || !request || !actions.can(request);
        return options.every((option) => typeof option.value === "boolean") ? (
          <SettingsSwitchRow
            key={field.key}
            label={field.label}
            value={current === true}
            disabled={disabled}
            onValueChange={(next) => void save(field.key, next)}
          />
        ) : (
          <BotMenuRow
            key={field.key}
            label={field.label}
            value={JSON.stringify(current)}
            options={options.map((option) => ({
              id: JSON.stringify(option.value),
              name: option.label,
            }))}
            disabled={disabled}
            onChange={(id) => {
              const option = options.find((item) => JSON.stringify(item.value) === id);
              if (option) void save(field.key, option.value);
            }}
          />
        );
      })}
      {c.notice && (
        <Text
          accessibilityRole="alert"
          textRole="footnote"
          className="px-4 pb-3 text-danger-foreground"
        >
          {c.notice}
        </Text>
      )}
      {!c.busy && value === undefined && c.notice && (
        <ListActionRow icon="arrow.clockwise" label={gt`Try again`} onPress={load} />
      )}
    </>
  );
}
