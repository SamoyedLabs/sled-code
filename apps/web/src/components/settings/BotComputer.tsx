import { ComputerView } from "./ComputerView";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useEffect, useState } from "react";
import { DesktopScreen } from "~/remoteDesktop/DesktopScreen";
import { remoteDesktopCommands } from "~/remoteDesktop/commands";
import {
  computerCheckLabel,
  computerChecks,
  computerReadiness,
} from "@t3tools/client-runtime/openbot/presentation";
import type { ComputerActions } from "@t3tools/client-runtime/openbot/presentation";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Button } from "../ui/button";
import { SettingsCard, SettingsRow, SettingsSelect } from "../bots/upstream/settings/SettingsParts";
import { useBotComputer } from "./useBotComputer";
import { T, useGT } from "gt-react";

export function BotComputer({
  actions,
  environmentId,
  workspace = false,
}: {
  actions: ComputerActions;
  environmentId: EnvironmentId;
  workspace?: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label={gt`Computer`} className="space-y-3">
      {!workspace && (
        <Button
          variant="outline"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <T>Computer</T>
        </Button>
      )}
      {(expanded || workspace) && (
        <ComputerPanel actions={actions} environmentId={environmentId} workspace={workspace} />
      )}
    </section>
  );
}
function ComputerPanel({
  actions,
  environmentId,
  workspace,
}: {
  actions: ComputerActions;
  environmentId: EnvironmentId;
  workspace: boolean;
}) {
  const gt = useGT();
  const computer = useBotComputer(actions);
  const registry = useContext(RegistryContext);
  const streamAllowed = useAtomValue(remoteDesktopCommands.start.permissionAtom(environmentId));
  const [streaming, setStreaming] = useState<"opening" | "open" | null>(null);
  const open = async () => {
    setStreaming("opening");
    const ready = await remoteDesktopCommands.ready(registry, environmentId);
    setStreaming(ready ? "open" : null);
    if (!ready) computer.openViewer();
  };
  const refresh = useStableCallback(computer.refresh);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read host capabilities on opening the computer workspace; starting a viewer remains explicit.
  useEffect(() => {
    if (workspace) refresh();
  }, [workspace, refresh]);
  const canOpen = !!actions.viewer?.canOpen || streamAllowed;
  return (
    <div className="space-y-4" aria-busy={computer.busy}>
      {computer.error && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {computer.error}
        </p>
      )}
      <SettingsCard>
        <SettingsRow
          title={gt`View and control`}
          description={
            <span role="status">
              {!canOpen
                ? gt`Your connection does not have permission to control this computer.`
                : computer.busy
                  ? gt`Checking this computer…`
                  : computerReadiness(computer.capabilities, computer.setup)}
            </span>
          }
        >
          {!computer.capabilities && !computer.busy && (
            <Button size="sm" variant="outline" onClick={computer.refresh}>
              <T>Check again</T>
            </Button>
          )}
          {streaming === "open" || computer.viewer ? (
            <Button
              size="sm"
              variant="outline"
              disabled={computer.busy || !(streaming === "open" || computer.viewer?.canClose())}
              onClick={streaming === "open" ? () => setStreaming(null) : computer.closeViewer}
            >
              <T>Stop viewing</T>
            </Button>
          ) : (
            <Button
              size="sm"
              variant={computer.setup || !actions.canCheckSetup ? "default" : "outline"}
              disabled={computer.busy || streaming !== null || !canOpen}
              onClick={() => void open()}
            >
              <T>View computer</T>
            </Button>
          )}
        </SettingsRow>
        <SettingsRow
          title={gt`Setup`}
          description={gt`Permissions are given in the system settings of that computer.`}
        >
          <Button
            size="sm"
            variant="outline"
            disabled={computer.busy || !actions.canCheckSetup}
            onClick={computer.checkSetup}
          >
            {computer.setup ? <T>Check again</T> : <T>Check setup</T>}
          </Button>
        </SettingsRow>
        {computer.setup && (
          <dl className="space-y-2 px-4 py-3 text-sm">
            {computerChecks.map(([key, label]) => {
              const check = computer.setup![key];
              return (
                <div key={key} className="flex items-center justify-between gap-3">
                  <dt>{label}</dt>
                  <dd
                    className={
                      check === "allowed"
                        ? "text-muted-foreground"
                        : check === "blocked" || check === "failed"
                          ? "text-destructive"
                          : "text-foreground"
                    }
                  >
                    {computerCheckLabel(check)}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
        {!!computer.capabilities?.displays.length && (
          <SettingsRow
            title={gt`Screen`}
            description={gt`Everyone who views this computer sees this screen.`}
          >
            <SettingsSelect
              label={gt`Screen`}
              value={computer.capabilities.selectedDisplayId}
              placeholder={gt`Choose a screen`}
              disabled={
                computer.busy ||
                !computer.capabilities.displays.some((display) =>
                  actions.canSelectDisplay(display.id),
                )
              }
              options={computer.capabilities.displays.map((display) => ({
                value: display.id,
                label: `${display.label} (${display.width} × ${display.height})`,
              }))}
              onChange={computer.selectDisplay}
            />
          </SettingsRow>
        )}
      </SettingsCard>
      {streaming === "open" && (
        <DesktopScreen
          view={{ environmentId, label: gt`Computer` }}
          onClose={() => setStreaming(null)}
        />
      )}
      {computer.viewer && (
        <ComputerView key={computer.viewer.id} id={computer.viewer.id} url={computer.viewer.url} />
      )}
    </div>
  );
}
