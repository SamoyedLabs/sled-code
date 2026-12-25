import { Linking } from "react-native";
import { botConnectionUrl } from "@t3tools/client-runtime/openbot/presentation";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { m } from "../../i18n/messages";
import { msg, useGT } from "gt-react-native";

export function Picker({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { id: string; name: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  return (
    <SettingsSection>
      <BotMenuRow
        label={label}
        value={value}
        options={options}
        disabled={disabled}
        detail={options.some((option) => option.id === value) ? undefined : gt`Choose…`}
        onChange={onChange}
      />
    </SettingsSection>
  );
}

export function confirm(message: string, action: () => void) {
  Dialog.alert(m(msg("Remove connection?")), message, [
    { text: m(msg("Cancel")), style: "cancel" },
    { text: m(msg("Remove")), style: "destructive", onPress: action },
  ]);
}

export function ExternalLink({
  address,
  label,
  onFailure,
  disabled = false,
  primary = false,
}: {
  address: string | null;
  label: string;
  onFailure: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const url = botConnectionUrl(address);
  return url ? (
    <Button
      label={label}
      tone={primary ? "primary" : "text"}
      disabled={disabled}
      onPress={() => void Linking.openURL(url).catch(onFailure)}
    />
  ) : null;
}
