import { useRef, useState } from "react";
import { View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { botModelVisibility } from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { openbot } from "../../state/openbot";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { T, Var, useGT } from "gt-react-native";

export function BotModelVisibility({
  environmentId,
  hostId,
  provider,
  onChange,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  provider: string;
  onChange: () => void;
}) {
  const gt = useGT();
  const allowed = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "provider.modelVisibility.read", provider },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ReturnType<typeof botModelVisibility>>(null);
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const selected = draft ?? settings?.shown ?? [];
  const filtered =
    settings?.models.filter((model) =>
      `${model.id} ${model.name}`.toLowerCase().includes(search.trim().toLowerCase()),
    ) ?? [];
  const run = async (shown?: readonly string[] | null) => {
    if (lock.current || !allowed) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const result = await admin({
      environmentId,
      input: {
        hostId,
        request:
          shown === undefined
            ? { operation: "provider.modelVisibility.read", provider }
            : { operation: "provider.modelVisibility.update", provider, shown },
      },
    });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    else {
      const value = botModelVisibility(result.value, provider);
      if (!value) setError(gt`This engine returned unsupported model visibility settings.`);
      else {
        setSettings(value);
        if (shown !== undefined) onChange();
      }
    }
    setDraft(null);
    setBusy(false);
    lock.current = false;
  };
  useLoadOnOpen(allowed, () => void run());
  return (
    <View className="gap-4">
      {error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      )}
      {!settings &&
        (busy ? (
          <Text className="text-foreground-muted">
            <T>Loading…</T>
          </Text>
        ) : (
          <Button
            label={gt`Try again`}
            tone="secondary"
            disabled={!allowed}
            onPress={() => void run()}
          />
        ))}
      {settings && (
        <>
          <Text className="text-foreground-muted">
            <T>
              Bots can pick from <Var>{selected.length}</Var> of <Var>{settings.models.length}</Var>{" "}
              models.
            </T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Search models`}
            value={search}
            onChangeText={(value) => {
              setSearch(value);
              setLimit(50);
            }}
            placeholder={gt`Search models`}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {filtered.length > 0 && (
            <SettingsSection>
              {filtered.slice(0, limit).map((model) => (
                <SettingsSwitchRow
                  key={model.id}
                  label={model.name}
                  subtitle={model.id === model.name ? undefined : model.id}
                  value={selected.includes(model.id)}
                  disabled={!allowed || busy}
                  onValueChange={(checked) => {
                    const next = checked
                      ? [...selected, model.id]
                      : selected.filter((id) => id !== model.id);
                    setDraft(next);
                    void run(next);
                  }}
                />
              ))}
            </SettingsSection>
          )}
          {filtered.length === 0 && (
            <Text className="text-foreground-muted">
              <T>No models match.</T>
            </Text>
          )}
          {filtered.length > limit && (
            <Button
              label={gt`Show more models`}
              tone="secondary"
              onPress={() => setLimit(limit + 50)}
            />
          )}
          {settings.changed && (
            <Button
              label={gt`Go back to the usual models`}
              tone="secondary"
              disabled={!allowed || busy}
              onPress={() => void run(null)}
            />
          )}
        </>
      )}
    </View>
  );
}
