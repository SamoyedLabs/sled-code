import type {
  BotProvider,
  BotProviderChoice as Choice,
  BotProviderModel,
} from "@t3tools/client-runtime/openbot/presentation";
import {
  providerOptions,
  selectedProviderModel,
  botProviderSetupMessage,
} from "@t3tools/client-runtime/openbot/presentation";
import { useGT } from "gt-react-native";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";

const HOST_DEFAULT = "__host_default__";
export function BotProviderChoice({
  value,
  onChange,
  models,
  providers,
  disabled = false,
}: {
  value: Choice;
  onChange: (value: Choice) => void;
  models: readonly BotProviderModel[];
  providers: readonly BotProvider[];
  disabled?: boolean;
}) {
  const gt = useGT();
  const options = providerOptions(models, providers);
  const modelOptions = models.filter((model) => model.provider === value.provider);
  const selected = selectedProviderModel(models, value);
  const provider = providers.find((provider) => provider.id === value.provider);
  const setup = provider && botProviderSetupMessage(provider);
  const footer =
    setup ||
    (value.provider && modelOptions.length === 0
      ? gt`No models here yet. Finish setting this provider up in Models and accounts.`
      : selected?.description);
  return (
    <SettingsSection title={gt`Model`} {...(footer ? { footer } : {})}>
      <BotMenuRow
        label={gt`Provider`}
        value={value.provider}
        detail={options.find((option) => option.id === value.provider)?.name ?? gt`Choose`}
        options={options}
        disabled={disabled}
        onChange={(id) => onChange({ provider: id, model: "", reasoningEffort: null })}
      />
      <BotMenuRow
        label={gt`Model`}
        value={value.model}
        detail={selected?.name ?? gt`Choose`}
        options={modelOptions}
        disabled={disabled || !value.provider}
        onChange={(id) => onChange({ ...value, model: id, reasoningEffort: null })}
      />
      {selected && selected.supportedReasoningEfforts.length > 1 && (
        <BotMenuRow
          label={gt`Reasoning effort`}
          value={value.reasoningEffort ?? HOST_DEFAULT}
          options={[
            {
              id: HOST_DEFAULT,
              name: gt`Default (${{ defaultReasoningEffort: selected.defaultReasoningEffort }})`,
            },
            ...selected.supportedReasoningEfforts.map((effort) => ({ id: effort, name: effort })),
          ]}
          disabled={disabled}
          onChange={(effort) =>
            onChange({ ...value, reasoningEffort: effort === HOST_DEFAULT ? null : effort })
          }
        />
      )}
    </SettingsSection>
  );
}
