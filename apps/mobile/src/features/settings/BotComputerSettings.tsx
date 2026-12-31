import { StackActions, useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { botHostNotice } from "@t3tools/client-runtime/openbot/presentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { m } from "../../i18n/messages";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useHeldValue } from "../bots/useHeldValue";
import { BotConnections } from "./BotConnections";
import {
  BotBackgroundProcesses,
  BotHostAgentDefaults,
  BotHostLearning,
} from "./BotHostAgentDefaults";
import { BotHostAccount } from "./BotHostAccount";
import { BotHostTimezone } from "./BotHostTimezone";
import { BotImportEnvironment } from "./BotImportEnvironment";
import { BotInstanceTransfer } from "./BotInstanceTransfer";
import { BotRuntimeControls } from "./BotRuntimeControls";
import { BotServerStorage } from "./BotServerStorage";
import { BotSheetRow } from "./BotSheetRow";
import { BotSettingsEnvironment } from "./BotSettingsEnvironment";
import { BotVaultEntry } from "./BotVault";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { OpenbotContinuity } from "./OpenbotContinuity";
import { OpenbotMaintenance } from "./OpenbotMaintenance";
import type { SettingsTarget } from "./settings-environment-filter";
import { SledToolsConnection } from "./SledToolsConnection";
import { TemplateEnvironment } from "./TemplateEnvironment";

export const BOT_SETTINGS_PAGES = {
  defaults: m(msg("Bot defaults")),
  tools: m(msg("Tools and connections")),
  transfer: m(msg("Import & export")),
  advanced: m(msg("Advanced")),
} as const;
export type BotSettingsPage = keyof typeof BOT_SETTINGS_PAGES;

function useBotHost(environmentId: EnvironmentId) {
  const host = useEnvironmentQuery(openbot.status({ environmentId, input: {} }));
  const last = useHeldValue(host.data);
  const hostId = last?.state === "ready" ? (last.hostId ?? null) : null;
  return { host, hostId };
}

/** One computer on the Bots page: whether it runs bots, then the pages that set them up. */
export function BotComputerSettings({ environment }: { environment: SettingsTarget }) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { environmentId, label } = environment;
  const { host, hostId } = useBotHost(environmentId);
  const open = (page: BotSettingsPage) =>
    navigation.dispatch(StackActions.push("SettingsBots", { environmentId, page }));
  return (
    <SettingsSection title={label}>
      <HostingRows environmentId={environmentId} host={host} />
      {hostId && (
        <>
          <ListRow
            icon="person.crop.circle"
            label={gt`Models and accounts`}
            onPress={() => navigation.navigate("SettingsBotProviders", { environmentId, hostId })}
          />
          <ListRow
            icon="slider.horizontal.3"
            label={messages(BOT_SETTINGS_PAGES.defaults)}
            onPress={() => open("defaults")}
          />
          <ListRow
            icon="cable.connector"
            label={messages(BOT_SETTINGS_PAGES.tools)}
            onPress={() => open("tools")}
          />
          <BotVaultEntry environmentId={environmentId} hostId={hostId} />
          <BotServerStorage environmentId={environmentId} hostId={hostId} name={label} />
          <ListRow
            icon="arrow.left.arrow.right"
            label={messages(BOT_SETTINGS_PAGES.transfer)}
            onPress={() => open("transfer")}
          />
        </>
      )}
      <ListRow
        icon="hammer"
        label={messages(BOT_SETTINGS_PAGES.advanced)}
        onPress={() => open("advanced")}
      />
    </SettingsSection>
  );
}

function HostingRows({
  environmentId,
  host,
}: {
  environmentId: EnvironmentId;
  host: ReturnType<typeof useBotHost>["host"];
}) {
  const gt = useGT();
  const canManage = useAtomValue(openbot.start.permissionAtom(environmentId));
  const start = useAtomCommand(openbot.start, { reportFailure: false });
  const stop = useAtomCommand(openbot.stop, { reportFailure: false });
  const [busy, setBusy] = useState<"start" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const state = host.data?.state;
  // Turning bots off also cancels a start that is still running, so only a pending stop blocks it.
  const act = async (operation: "start" | "stop") => {
    if (busy === "stop" || (operation === "start" && busy !== null)) return;
    const current = ++epoch.current;
    setBusy(operation);
    setError(null);
    const result = await (operation === "start" ? start : stop)({ environmentId, input: {} });
    if (epoch.current === current) {
      if (result._tag === "Failure") setError(String(squashAtomCommandFailure(result)));
      setBusy(null);
    }
    host.refresh();
  };
  const wanted =
    host.data?.desiredRunning ?? (state === "ready" || state === "starting" || busy === "start");
  const on = busy === "stop" ? false : busy === "start" ? true : wanted;
  const failed =
    on && busy === null && state !== undefined && !["ready", "starting"].includes(state);
  const description = !state
    ? host.error
      ? gt`Could not check this computer.`
      : gt`Checking…`
    : state === "disabled"
      ? gt`This computer can’t run bots yet.`
      : busy === "stop"
        ? gt`Turning off…`
        : busy === "start" || state === "starting"
          ? gt`Turning on…`
          : state === "ready"
            ? gt`Bots keep working while Sled is open on this computer.`
            : on
              ? gt`Bots aren’t running.`
              : gt`Bots on this computer are off.`;
  const notice = host.data ? botHostNotice(host.data) : null;
  const problem = error ?? host.error;
  return (
    <>
      <SettingsSwitchRow
        icon="desktopcomputer"
        label={gt`Run bots here`}
        subtitle={canManage ? description : gt`You need permission to change this.`}
        value={on}
        disabled={
          !canManage ||
          !state ||
          state === "disabled" ||
          busy === "stop" ||
          host.data?.recovery?.state === "switching"
        }
        onValueChange={(next) => void act(next ? "start" : "stop")}
      />
      {(problem || notice) && (
        <View className="gap-1 px-4 pb-3">
          {problem && (
            <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
              {problem}
            </Text>
          )}
          {notice && (
            <Text textRole="footnote" className="text-foreground-muted">
              {notice}
            </Text>
          )}
        </View>
      )}
      {(failed || (!state && host.error)) && (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Try again`}
          disabled={!canManage && failed}
          onPress={() => (failed ? void act("start") : host.refresh())}
        />
      )}
    </>
  );
}

/** A page opened from a computer's rows. */
export function BotComputerSettingsPage({
  environment,
  page,
}: {
  environment: SettingsTarget;
  page: BotSettingsPage;
}) {
  const gt = useGT();
  const { environmentId, label } = environment;
  const { host, hostId } = useBotHost(environmentId);
  if (page === "advanced")
    return (
      <>
        <SettingsSection>
          <BotRuntimeControls environmentId={environmentId} />
          <OpenbotMaintenance environmentId={environmentId} />
          {hostId && <BotBackgroundProcesses environmentId={environmentId} hostId={hostId} />}
        </SettingsSection>
        {hostId && <BotSettingsEnvironment environmentId={environmentId} hostId={hostId} />}
      </>
    );
  if (!hostId)
    return (
      <Text accessibilityRole={host.error ? "alert" : "text"} className="text-foreground-muted">
        {host.error ??
          (host.isPending ? <T>Checking…</T> : <T>Turn on bots for this computer first.</T>)}
      </Text>
    );
  const scope = { environmentId, hostId };
  if (page === "defaults")
    return (
      <>
        <BotHostAgentDefaults {...scope} />
        <BotHostLearning {...scope} />
        <BotHostTimezone key={hostId} {...scope} />
        <OpenbotContinuity environmentId={environmentId} />
      </>
    );
  if (page === "tools")
    return (
      <>
        <BotHostAccount key={`account:${hostId}`} {...scope} />
        <BotConnections key={hostId} {...scope} />
        <SledToolsConnection environmentId={environmentId} />
      </>
    );
  return (
    <>
      <SettingsSection>
        <BotInstanceTransfer {...scope} />
        <BotImportEnvironment {...scope} destination={label} />
        <BotSheetRow icon="square.on.square" label={gt`Templates`}>
          <TemplateEnvironment key={hostId} {...scope} hostName={label} />
        </BotSheetRow>
      </SettingsSection>
    </>
  );
}
