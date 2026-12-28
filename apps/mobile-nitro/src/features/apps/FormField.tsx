import type { SavedLoginField } from "@t3tools/client-runtime/saved-logins";
import type { SecureTextFieldView } from "app-t3uikit";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { ROW_INSET } from "../../ui/Grouped.tsx";
import { SecureTextField } from "../../ui/SecureTextField.tsx";
import { TechnicalTextInput } from "../../ui/TechnicalTextInput.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";

/** A labelled field in a card. The label stays above it, so a filled form still says what is what. */
export function FormField(props: {
  readonly field: Pick<SavedLoginField, "label" | "placeholder" | "input">;
  readonly defaultValue: string;
  /** Shown while the field is empty, in place of the field's own placeholder. */
  readonly placeholder?: string;
  readonly onChange: (text: string) => void;
  /** The native field of a secret, for a form that empties it before closing. */
  readonly onSecretMount?: (view: SecureTextFieldView | null) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const size = useTextRoles();
  const { field } = props;
  const placeholder =
    props.placeholder ?? (field.placeholder === undefined ? "" : m(field.placeholder));
  const notes = field.input === "notes";
  return (
    <View layout={{ paddingLeft: ROW_INSET, paddingRight: ROW_INSET, paddingTop: 10 }}>
      <Text fontSize={size("label")} color={theme.muted}>
        {m(field.label)}
      </Text>
      {field.input === "secret" ? (
        <SecureTextField
          placeholder={placeholder}
          onChangeText={props.onChange}
          {...(props.onSecretMount === undefined ? {} : { onMount: props.onSecretMount })}
        />
      ) : (
        <TechnicalTextInput
          defaultValue={props.defaultValue}
          placeholder={placeholder}
          multiline={notes}
          keyboard={field.input === "phone" ? "number" : "default"}
          onTextChanged={(change) => props.onChange(change.text)}
          layout={notes ? { minHeight: 72 } : { height: 44 }}
        />
      )}
    </View>
  );
}
