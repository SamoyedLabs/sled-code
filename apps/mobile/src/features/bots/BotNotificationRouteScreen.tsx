import { Platform } from "react-native";
import { BotGroupChat } from "./BotGroupChat";
import { OpenbotNotificationTarget } from "@t3tools/contracts/openbot-continuity";
import { botNotificationDeepLink } from "@t3tools/shared/agentAwareness";
import type { StaticScreenProps } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { BotDetail, BotRoutinesPanel, BotThreadsPanel } from "./BotDetail";
import { BotRoutineNotification } from "./BotRoutineNotification";
import { BotChatWorkspace } from "./BotsRouteScreen";
import { BotAgentThreadRoute } from "./BotThreadsRoute";
import { BotChannels } from "../settings/BotChannels";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentQuery } from "../../state/query";
import { openbot } from "../../state/openbot";
import { T, useGT } from "gt-react-native";
const decodeTarget = Schema.decodeUnknownOption(OpenbotNotificationTarget);
type Params = {
  environmentId: string;
  hostId: string;
  agentId: string;
  taskId?: string;
  channelId?: string;
  routineId?: string;
  routineRunId?: string;
};
export function BotNotificationRouteScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const decoded = decodeTarget({
    kind: "bot",
    ...route.params,
  });
  if (Option.isNone(decoded) || botNotificationDeepLink(decoded.value) === null)
    return (
      <SettingsScreen title={gt`Bot notification`}>
        <Text accessibilityRole="alert">
          <T>This notification target is invalid.</T>
        </Text>
      </SettingsScreen>
    );
  return <Destination key={botNotificationDeepLink(decoded.value)} target={decoded.value} />;
}
function Destination({ target }: { target: OpenbotNotificationTarget }) {
  const gt = useGT();
  const host = useEnvironmentQuery(
    openbot.status({ environmentId: target.environmentId, input: {} }),
  );
  const agents = useEnvironmentQuery(
    host.data?.state === "ready" && host.data.hostId === target.hostId
      ? openbot.agents({ environmentId: target.environmentId, input: {} })
      : null,
  );
  const agent = agents.data?.find((item) => item.id === target.agentId);
  if (host.data?.state !== "ready" || host.data.hostId !== target.hostId || !agent)
    return (
      <SettingsScreen title={gt`Bot notification`}>
        <Text accessibilityRole="status">
          {host.isPending || agents.isPending
            ? gt`Connecting to the notification’s bot…`
            : host.error ||
              agents.error ||
              gt`This bot or host is unavailable. Reconnect its environment to review the notification.`}
        </Text>
      </SettingsScreen>
    );
  if (target.channelId && target.taskId === undefined && Platform.OS === "ios")
    return (
      <BotGroupChat
        environmentId={target.environmentId}
        hostId={target.hostId}
        channelId={target.channelId}
      />
    );
  if (target.channelId)
    return (
      <SettingsScreen title={agent.name}>
        <ScreenScrollView contentContainerClassName="gap-3 px-5 py-4">
          <BotChannels
            environmentId={target.environmentId}
            hostId={target.hostId}
            initialChannelId={target.channelId}
            {...(target.taskId === undefined ? {} : { initialTaskId: target.taskId })}
          />
        </ScreenScrollView>
      </SettingsScreen>
    );
  if (Platform.OS === "ios" && target.taskId === undefined && target.routineId === undefined)
    return (
      <BotChatWorkspace
        selection={{
          environmentId: target.environmentId,
          hostId: target.hostId,
          agentId: agent.id,
          name: agent.name,
          ...(agent.avatarSeed ? { avatarSeed: agent.avatarSeed } : {}),
          avatarHue: agent.avatarHue ?? null,
        }}
      />
    );
  const scope = {
    environmentId: target.environmentId,
    hostId: target.hostId,
    agentId: target.agentId,
  };
  if (Platform.OS === "ios" && target.taskId !== undefined)
    return (
      <BotAgentThreadRoute
        route={{
          params: {
            ...scope,
            name: agent.name,
            taskId: target.taskId,
            ...(agent.avatarSeed ? { avatarSeed: agent.avatarSeed } : {}),
            avatarHue: agent.avatarHue ?? null,
          },
        }}
      />
    );
  if (target.taskId === undefined && target.routineId === undefined)
    return <BotDetail {...scope} name={agent.name} />;
  return (
    <SettingsScreen title={agent.name}>
      <ScreenScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 py-4"
      >
        {target.routineId === undefined ? (
          <BotThreadsPanel {...scope} initialTaskId={target.taskId!} />
        ) : (
          <>
            <BotRoutineNotification
              {...scope}
              routineId={target.routineId}
              {...(target.routineRunId === undefined ? {} : { runId: target.routineRunId })}
            />
            <BotRoutinesPanel {...scope} />
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
