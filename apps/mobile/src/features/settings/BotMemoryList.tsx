import { useState } from "react";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { FormField, Muted, Problem } from "./BotFormParts";
import { SettingsSection } from "./components/SettingsSection";
import { T, useGT } from "gt-react-native";

/** What a bot or a group remembers, with a way to add, change and forget. */
export function BotMemoryList({
  memories,
  loadError,
  error,
  empty,
  disabled,
  onRetry,
  onAdd,
  onSave,
  onDelete,
}: {
  memories: readonly { id: string; text: string }[] | null;
  loadError: string | null;
  error: string | null;
  empty: string;
  disabled: boolean;
  onRetry: () => void;
  onAdd: (text: string) => Promise<boolean>;
  onSave: (id: string, text: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const edit = (id: string | null, value: string) => {
    setEditing(id);
    setText(value);
  };
  const finish = (done: Promise<boolean>) =>
    void done.then((ok) => {
      if (ok) edit(null, "");
    });
  const saved = memories?.find((memory) => memory.id === editing);
  if (editing)
    return (
      <>
        <Problem>{error}</Problem>
        <FormField
          label={gt`Edit memory`}
          value={text}
          onChangeText={setText}
          multiline
          maxLength={500}
        />
        <Button
          label={gt`Save`}
          tone="primary"
          fullWidth
          disabled={disabled || !text.trim() || text.trim() === saved?.text}
          onPress={() => finish(onSave(editing, text.trim()))}
        />
        <Button label={gt`Cancel`} fullWidth onPress={() => edit(null, "")} />
        <Button
          label={gt`Delete memory`}
          tone="danger"
          fullWidth
          disabled={disabled}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete memory?`,
              message: gt`It is forgotten for good.`,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: () => finish(onDelete(editing)),
            })
          }
        />
      </>
    );
  return (
    <>
      <Problem>{error ?? loadError}</Problem>
      {memories === null &&
        (loadError ? (
          <Button label={gt`Try again`} fullWidth onPress={onRetry} />
        ) : (
          <Muted>
            <T>Loading…</T>
          </Muted>
        ))}
      {memories?.length === 0 && <Muted>{empty}</Muted>}
      {memories && memories.length > 0 && (
        <SettingsSection>
          {memories.map((memory) => (
            <ListRow
              key={memory.id}
              label={memory.text}
              disabled={disabled}
              onPress={() => edit(memory.id, memory.text)}
            />
          ))}
        </SettingsSection>
      )}
      <FormField
        label={gt`Remember something new`}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={500}
      />
      <Button
        label={gt`Add memory`}
        tone="primary"
        fullWidth
        disabled={disabled || !text.trim()}
        onPress={() => finish(onAdd(text.trim()))}
      />
    </>
  );
}
