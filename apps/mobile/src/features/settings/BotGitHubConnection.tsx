import { useEffect, useEffectEvent, useState } from "react";
import { AppState, View } from "react-native";
import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import type { BotConnectionPanelProps as PanelProps } from "./useBotConnections";
import { confirm, ExternalLink } from "./BotConnectionControls";
import { useLoadOnOpen } from "./BotSheetRow";
import { T, Var, useGT } from "gt-react-native";

export function GitHubPanel({ controller: { state, run, busy, setError }, allowed }: PanelProps) {
  const gt = useGT();
  const [visible, setVisible] = useState(40);
  const status = state.github;
  const load = () => void run([{ operation: "connector.github.status" }]);
  useLoadOnOpen(allowed, load);
  const waiting = status?.state === "pending";
  const check = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- GitHub sign-in finishes in the browser; reread it when the person returns.
  useEffect(() => {
    if (!waiting) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => subscription.remove();
  }, [waiting]);
  const failed = () => setError(gt`Could not open the connection page.`);
  return (
    <View className="gap-3">
      <Text className="text-foreground-muted">
        <T>All bots on this computer share one GitHub connection.</T>
      </Text>
      {!status && !busy && (
        <Button label={gt`Try again`} tone="secondary" disabled={!allowed} onPress={load} />
      )}
      {status && (
        <>
          <Text>
            {status.state === "connected"
              ? status.login
                ? gt`Connected as ${{ login: status.login }}`
                : gt`Connected`
              : status.state === "pending"
                ? gt`Waiting for you to sign in`
                : gt`Not connected`}
          </Text>
          {!status.available ? (
            <Text className="text-foreground-muted">
              <T>GitHub isn’t set up on this computer’s bot engine.</T>
            </Text>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {status.state !== "connected" && !waiting && (
                <Button
                  label={gt`Connect GitHub`}
                  disabled={!allowed || busy}
                  onPress={() => void run([{ operation: "connector.github.connect" }])}
                />
              )}
              {status.state === "connected" && (
                <>
                  <Button
                    label={gt`Load repositories`}
                    disabled={!allowed || busy}
                    onPress={() => void run([{ operation: "connector.github.repositories" }])}
                  />
                  <Button
                    label={gt`Disconnect GitHub`}
                    tone="danger"
                    disabled={!allowed || busy}
                    onPress={() =>
                      confirm(
                        gt`Disconnect GitHub from every bot on this computer?`,
                        () => void run([{ operation: "connector.github.disconnect" }]),
                      )
                    }
                  />
                </>
              )}
            </View>
          )}
          {status.userCode && (
            <>
              <Text className="text-foreground-muted">
                <T>Open GitHub and type this code, then come back here.</T>
              </Text>
              <Text
                selectable
                accessibilityLabel={status.userCode}
                className="text-center font-t3-bold text-3xl tracking-widest"
              >
                {status.userCode}
              </Text>
            </>
          )}
          <ExternalLink
            disabled={!allowed || busy}
            address={status.verificationUri}
            label={gt`Open GitHub`}
            primary
            onFailure={failed}
          />
          {waiting && (
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={gt`Check again`}
                tone="secondary"
                disabled={!allowed || busy}
                onPress={load}
              />
              <Button
                label={gt`Cancel sign-in`}
                tone="secondary"
                disabled={!allowed || busy}
                onPress={() => void run([{ operation: "connector.github.cancel" }])}
              />
            </View>
          )}
          {status.state === "connected" && (
            <>
              <ExternalLink
                disabled={!allowed || busy}
                address={status.installUrl}
                label={gt`Manage repository access`}
                onFailure={failed}
              />
              <ExternalLink
                disabled={!allowed || busy}
                address={status.revokeUrl}
                label={gt`Manage GitHub authorization`}
                onFailure={failed}
              />
            </>
          )}
          {status.error && (
            <Text accessibilityRole="alert" className="text-danger">
              <T>GitHub sign-in failed. Reconnect to try again.</T>
            </Text>
          )}
        </>
      )}
      {state.repositories && (
        <View className="gap-1">
          <Text>
            <T>
              <Var>{state.repositories.total}</Var> accessible repositories
            </T>
          </Text>
          {state.repositories.repositories.slice(0, visible).map((row) => (
            <Text key={row.fullName}>
              {row.fullName}
              {row.private ? gt` · Private` : ""}
            </Text>
          ))}
          {state.repositories.repositories.length > visible && (
            <Button label={gt`Show more repositories`} onPress={() => setVisible(visible + 40)} />
          )}
        </View>
      )}
    </View>
  );
}
