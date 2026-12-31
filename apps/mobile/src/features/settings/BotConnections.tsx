import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react-native";
import type { ComponentType } from "react";
import { AppText as Text } from "../../components/ui/AppText";
import { openbot } from "../../state/openbot";
import { useAtomCommand } from "../../state/use-atom-command";
import { GitHubPanel } from "./BotGitHubConnection";
import { McpPanel } from "./BotMcpConnections";
import { MessagingPanel } from "./BotMessagingConnections";
import { BotSheetRow } from "./BotSheetRow";
import { SkillsPanel } from "./BotSkillConnections";
import { SettingsSection } from "./components/SettingsSection";
import { useBotConnections, type BotConnectionPanelProps } from "./useBotConnections";

type Host = { environmentId: EnvironmentId; hostId: string };

export function BotConnections(host: Host) {
  const gt = useGT();
  return (
    <SettingsSection title={gt`Connections`}>
      <BotSheetRow icon="server.rack" label={gt`MCP servers`}>
        <ConnectionPanel {...host} panel={McpPanel} />
      </BotSheetRow>
      <BotSheetRow icon="arrow.triangle.branch" label="GitHub">
        <ConnectionPanel {...host} panel={GitHubPanel} />
      </BotSheetRow>
      <BotSheetRow icon="text.bubble" label={gt`Messaging`}>
        <ConnectionPanel {...host} panel={MessagingPanel} />
      </BotSheetRow>
      <BotSheetRow icon="wrench.and.screwdriver" label={gt`Skills`}>
        <ConnectionPanel {...host} panel={SkillsPanel} />
      </BotSheetRow>
    </SettingsSection>
  );
}

function ConnectionPanel({
  environmentId,
  hostId,
  panel: Panel,
}: Host & { panel: ComponentType<BotConnectionPanelProps & Host> }) {
  const gt = useGT();
  const allowed = useAtomValue(openbot.adminToHost.permissionAtom(environmentId));
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const controller = useBotConnections(async (request) => {
    if (!allowed) return { ok: false, error: gt`You need permission to change connections.` };
    const result = await admin({ environmentId, input: { hostId, request } });
    return result._tag === "Failure"
      ? { ok: false, error: atomCommandFailureMessage(result) }
      : { ok: true, value: result.value };
  });
  return (
    <>
      {!allowed && (
        <Text className="text-foreground-muted">
          <T>You need permission to change connections.</T>
        </Text>
      )}
      {controller.error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {controller.error}
        </Text>
      )}
      <Panel
        controller={controller}
        allowed={allowed}
        environmentId={environmentId}
        hostId={hostId}
      />
      {controller.busy && (
        <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
          <T>Working…</T>
        </Text>
      )}
      {controller.state.notice && (
        <Text accessibilityLiveRegion="polite">{controller.state.notice}</Text>
      )}
    </>
  );
}
