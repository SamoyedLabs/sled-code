import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MessagingOrchestrators } from "./BotMessagingOrchestrators";
import { AppState, View } from "react-native";
import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import type { BotConnectionPanelProps as PanelProps } from "./useBotConnections";
import { useEffect, useEffectEvent, useState } from "react";
import { Linking } from "react-native";
import { openAuthSessionAsync } from "expo-web-browser";
import {
  botConnectionUrl,
  botMessagingGrant,
  type BotMessagingPlatform,
} from "@t3tools/client-runtime/openbot/presentation";
import { AppTextInput } from "../../components/ui/AppText";
import { confirm, Picker } from "./BotConnectionControls";
import { useLoadOnOpen } from "./BotSheetRow";
import { T, Var, useGT } from "gt-react-native";

export function MessagingPanel({
  controller,
  allowed,
  environmentId,
  hostId,
}: PanelProps & { environmentId: EnvironmentId; hostId: string }) {
  const gt = useGT();
  const { state, run, busy, setError, clearPage } = controller;
  const [platform, setPlatform] = useState<BotMessagingPlatform>("slack");
  const [callback, setCallback] = useState("");
  const [authorizing, setAuthorizing] = useState(false);
  const page = state.page?.platform === platform ? state.page : null;
  const rows = state.messaging[platform]?.connections;
  const load = (target: BotMessagingPlatform) =>
    void run([{ operation: "connector.messaging.overview", platform: target }]);
  useLoadOnOpen(allowed, () => load(platform));
  const complete = async (value: string) => {
    if (!page?.nonce || platform === "telegram") return;
    const request = botMessagingGrant(platform, value, page.nonce);
    if (!request) {
      setError(
        gt`That isn’t the link for this connection. Copy the one that starts with openbot:// and try again.`,
      );
      return;
    }
    setCallback("");
    await run([request, { operation: "connector.messaging.overview", platform }]);
  };
  const returned = useEffectEvent(() => load(platform));
  const waitingForTelegram = page?.platform === "telegram";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Telegram finishes in its own app, so the result is read when the person comes back.
  useEffect(() => {
    if (!waitingForTelegram) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") returned();
    });
    return () => subscription.remove();
  }, [waitingForTelegram]);
  const name = platform === "slack" ? "Slack" : platform === "discord" ? "Discord" : "Telegram";
  const stateLabel = (value: string) => {
    switch (value) {
      case "connected":
        return gt`Connected`;
      case "reconnecting":
        return gt`Reconnecting…`;
      case "paused":
        return gt`Paused`;
      case "invalid_token":
      case "removed":
      case "not_linked":
        return gt`No longer linked. Connect it again.`;
      case "relay_unavailable":
      case "rate_limited":
        return gt`Can’t reach ${{ name }} right now. It keeps trying.`;
      default:
        return gt`Not working. Try Reconnect.`;
    }
  };
  const openPage = async () => {
    const url = botConnectionUrl(page?.url ?? null);
    if (!url) return;
    if (platform === "telegram") {
      await Linking.openURL(url).catch(() => setError(gt`Couldn’t open ${{ name }}. Try again.`));
      return;
    }
    if (!page?.nonce || authorizing) return;
    setAuthorizing(true);
    const result = await openAuthSessionAsync(
      url,
      platform === "slack" ? "openbot://slack-workspace" : "openbot://discord-guild",
    ).catch(() => null);
    if (result?.type === "success") await complete(result.url);
    if (result === null) setError(gt`Couldn’t open ${{ name }}. Try again.`);
    setAuthorizing(false);
  };
  const disabled = !allowed || busy || authorizing;
  return (
    <View className="gap-3">
      <Picker
        label={gt`App`}
        value={platform}
        options={[
          { id: "slack", name: "Slack" },
          { id: "discord", name: "Discord" },
          { id: "telegram", name: "Telegram" },
        ]}
        disabled={busy || authorizing}
        onChange={(value) => {
          if (value === "slack" || value === "discord" || value === "telegram") {
            setPlatform(value);
            setCallback("");
            if (!state.messaging[value]) load(value);
          }
        }}
      />
      {!page && (
        <View className="flex-row flex-wrap gap-2">
          {!rows && !busy && (
            <Button
              label={gt`Try again`}
              tone="secondary"
              disabled={disabled}
              onPress={() => load(platform)}
            />
          )}
          <Button
            label={
              platform === "telegram"
                ? gt`Add to group`
                : platform === "discord"
                  ? gt`Connect server`
                  : gt`Connect workspace`
            }
            disabled={disabled}
            onPress={() =>
              void run([{ operation: "connector.messaging.connect", platform, place: "group" }])
            }
          />
          {platform === "telegram" && (
            <Button
              label={gt`Open direct chat`}
              disabled={disabled}
              onPress={() =>
                void run([{ operation: "connector.messaging.connect", platform, place: "direct" }])
              }
            />
          )}
        </View>
      )}
      {page && (
        <View className="gap-2">
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={authorizing ? gt`Waiting for sign-in…` : gt`Open ${{ name }}`}
              tone="primary"
              disabled={disabled || !page.url}
              onPress={() => void openPage()}
            />
            <Button
              label={gt`Cancel`}
              disabled={busy || authorizing}
              onPress={() => {
                setCallback("");
                clearPage();
              }}
            />
          </View>
          {page.nonce && platform !== "telegram" && (
            <>
              <Text textRole="footnote" className="text-foreground-muted">
                <T>If this doesn’t continue, paste the link that starts with openbot://</T>
              </Text>
              <AppTextInput
                accessibilityLabel={gt`Link that starts with openbot://`}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                value={callback}
                editable={!busy && !authorizing && allowed}
                onChangeText={setCallback}
              />
              {callback.trim() !== "" && (
                <Button
                  label={gt`Finish connecting`}
                  disabled={disabled}
                  onPress={() => void complete(callback)}
                />
              )}
            </>
          )}
        </View>
      )}
      {rows?.length === 0 && !page && (
        <Text className="text-foreground-muted">
          <T>Nothing connected yet.</T>
        </Text>
      )}
      {rows?.map((row) => (
        <View key={row.workspaceId} className="gap-2 border-t border-border pt-3">
          <Text className="font-t3-medium">{row.workspaceName}</Text>
          <Text className="text-foreground-muted">{stateLabel(row.state)}</Text>
          {row.missingScopes.length > 0 && (
            <Text className="text-foreground-muted">
              <T>
                Missing permissions: <Var>{row.missingScopes.join(", ")}</Var>
              </T>
            </Text>
          )}
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={row.enabled ? gt`Pause` : gt`Resume`}
              disabled={disabled}
              onPress={() =>
                void run([
                  {
                    operation: "connector.messaging.enabled",
                    platform,
                    workspaceId: row.workspaceId,
                    enabled: !row.enabled,
                  },
                  { operation: "connector.messaging.overview", platform },
                ])
              }
            />
            {row.state !== "connected" && row.state !== "paused" && (
              <Button
                label={gt`Reconnect`}
                disabled={disabled}
                onPress={() =>
                  void run([
                    {
                      operation: "connector.messaging.reconnect",
                      platform,
                      workspaceId: row.workspaceId,
                    },
                  ])
                }
              />
            )}
            <Button
              label={gt`Disconnect`}
              tone="danger"
              disabled={disabled}
              onPress={() =>
                confirm(
                  gt`Disconnect this workspace or chat? If nothing else uses the bot that answers there, that bot is deleted too. Work in progress may need to finish first.`,
                  () =>
                    void run([
                      {
                        operation: "connector.messaging.disconnect",
                        platform,
                        workspaceId: row.workspaceId,
                      },
                      { operation: "connector.messaging.overview", platform },
                    ]),
                )
              }
            />
          </View>
        </View>
      ))}
      {rows && rows.length > 0 && (
        <MessagingOrchestrators
          controller={controller}
          allowed={allowed}
          environmentId={environmentId}
          hostId={hostId}
          platform={platform}
        />
      )}
    </View>
  );
}
