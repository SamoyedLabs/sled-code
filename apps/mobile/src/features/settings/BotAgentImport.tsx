import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { IMPORT_INSTRUCTIONS } from "@t3tools/client-runtime/openbot/agent-import";
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { AgentImportController } from "@t3tools/client-runtime/openbot/agent-import";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { AppText as Text } from "../../components/ui/AppText";
import { T, Var, useGT } from "gt-react-native";
export function BotAgentImport({
  controller: c,
  destination,
  chooseArchive,
}: {
  controller: AgentImportController;
  destination: string;
  chooseArchive: () => Promise<{
    name: string;
    size: number;
    source: unknown;
    requestId: string;
  } | null>;
}) {
  const gt = useGT();
  const s = useSyncExternalStore(c.subscribe, c.snapshot, c.snapshot);
  const [instructionId, setInstructionId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState("");
  const [reading, setReading] = useState(false);
  const [sharing, setSharing] = useState(false);
  async function saveInstruction(instruction: (typeof IMPORT_INSTRUCTIONS)[number]) {
    if (sharing) return;
    setSharing(true);
    setShareNotice("");
    const file = new File(Paths.cache, `${Crypto.randomUUID()}-${instruction.name}`);
    await (async () => {
      if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing unavailable");
      file.create({ overwrite: true });
      file.write(instruction.text);
      await Sharing.shareAsync(file.uri, {
        mimeType: "text/markdown",
        dialogTitle: gt`Save ${{ label: instruction.label }} export instructions`,
      });
    })()
      .catch(() => {
        setShareNotice(gt`Sharing didn’t open. Read the instructions here instead.`);
        setReading(true);
      })
      .finally(() => {
        try {
          if (file.exists) file.delete();
        } catch {
          /* The OS may still hold the shared cache file. */
        }
        setSharing(false);
      });
  }
  const instruction = IMPORT_INSTRUCTIONS.find((item) => item.id === instructionId);
  useLoadOnOpen(true, () => void c.refresh());
  const locked = s.busy || s.uncertain || s.receipt?.state !== "staged";
  return (
    <View className="gap-4">
      <SettingsSection title={gt`1. Get your bots out of the other app`}>
        {IMPORT_INSTRUCTIONS.map((instruction) => (
          <ListRow
            key={instruction.id}
            label={instruction.label}
            selected={instructionId === instruction.id}
            onPress={() =>
              setInstructionId(instructionId === instruction.id ? null : instruction.id)
            }
          />
        ))}
      </SettingsSection>
      {instruction && (
        <View className="gap-3">
          <Text className="text-foreground-muted">
            <T>
              Give these instructions to <Var>{instruction.label}</Var>. It makes a ZIP file for
              you.
            </T>
          </Text>
          <Button
            label={gt`Share instructions`}
            tone="secondary"
            disabled={sharing}
            onPress={() => void saveInstruction(instruction)}
          />
          <Button
            label={reading ? gt`Hide instructions` : gt`Read instructions`}
            tone="text"
            onPress={() => setReading(!reading)}
          />
          {reading && (
            <Text selectable textRole="footnote" className="text-foreground-muted">
              {instruction.text}
            </Text>
          )}
        </View>
      )}
      {!!shareNotice && <Text accessibilityLiveRegion="polite">{shareNotice}</Text>}
      <SettingsSection
        title={gt`2. Bring them here`}
        footer={gt`Makes new bots on ${{ destination }}. Accounts and passwords aren’t included. Up to 100 MB.`}
      >
        <ListActionRow
          icon="folder"
          label={gt`Choose ZIP file`}
          loading={s.busy}
          disabled={s.uncertain || (!!s.receipt && s.receipt.state !== "discarded")}
          onPress={() => {
            void chooseArchive()
              .then((file) => {
                if (file) return c.stage(file, file.requestId);
              })
              .catch(() => undefined);
          }}
        />
        {(s.uncertain || s.receipt?.state === "uncertain") && (
          <ListActionRow
            icon="arrow.clockwise"
            label={gt`Check the last import`}
            disabled={s.busy}
            onPress={() => void c.refresh()}
          />
        )}
      </SettingsSection>
      {s.receipt && (
        <>
          <SettingsSection
            title={gt`3. Choose what to bring from ${{ app: s.receipt.preview.sourceApp }}`}
          >
            {s.receipt.preview.agents.map((agent) => (
              <SettingsSwitchRow
                key={agent.key}
                label={agent.nameExists ? gt`${{ name: agent.name }} (name in use)` : agent.name}
                subtitle={gt`${{ skills: agent.skillCount }} skills · ${{ routines: agent.routineCount }} routines · ${{ memories: agent.memoryCount }} memories · ${{ files: agent.fileCount }} files`}
                value={s.keys.includes(agent.key)}
                disabled={locked}
                onValueChange={() => c.select("keys", agent.key)}
              />
            ))}
          </SettingsSection>
          {s.receipt.preview.channels.length > 0 && (
            <SettingsSection
              title={gt`Group chats`}
              footer={gt`Group chats only include the bots you import with them.`}
            >
              {s.receipt.preview.channels.map((channel) => (
                <SettingsSwitchRow
                  key={channel.key}
                  label={channel.name}
                  subtitle={channel.memberKeys.join(", ")}
                  value={s.channelKeys.includes(channel.key)}
                  disabled={locked}
                  onValueChange={() => c.select("channelKeys", channel.key)}
                />
              ))}
            </SettingsSection>
          )}
          {s.receipt.preview.warnings.map((warning) => (
            <Text key={warning}>{warning}</Text>
          ))}
          <Button
            label={gt`Import selected bots`}
            disabled={locked || !s.keys.length}
            onPress={() => void c.apply(Intl.DateTimeFormat().resolvedOptions().timeZone)}
          />
          <Button
            label={s.receipt.state === "complete" ? gt`Done` : gt`Remove this file`}
            tone="secondary"
            disabled={s.busy || s.uncertain || !["staged", "complete"].includes(s.receipt.state)}
            onPress={() => void c.discard()}
          />
          {s.receipt.result && (
            <>
              <Text>
                <T>
                  Imported:{" "}
                  <Var>
                    {[...s.receipt.result.agents, ...s.receipt.result.channels]
                      .map((item) => item.name)
                      .join(", ")}
                  </Var>
                </T>
              </Text>
              {[...s.receipt.result.skipped, ...s.receipt.result.skippedChannels].map((item) => (
                <Text key={item.key}>
                  {item.name}: {item.reason}
                </Text>
              ))}
              {s.receipt.result.warnings.map((warning) => (
                <Text key={warning}>{warning}</Text>
              ))}
            </>
          )}
        </>
      )}
      <Text accessibilityLiveRegion="polite">{s.notice}</Text>
    </View>
  );
}
