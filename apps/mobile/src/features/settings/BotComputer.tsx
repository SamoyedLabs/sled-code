import {
  computerCheckLabel,
  computerChecks,
  computerReadiness,
} from "@t3tools/client-runtime/openbot/presentation";
import type { ComputerActions } from "@t3tools/client-runtime/openbot/presentation";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Muted, Problem } from "./BotFormParts";
import { BotMenuRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { ComputerView } from "./ComputerView";
import { useBotComputer } from "./useBotComputer";
import { T, useGT } from "gt-react-native";

/** Shows and controls the screen of the computer the bots run on. */
export function BotComputer({ actions }: { actions: ComputerActions }) {
  const gt = useGT();
  const computer = useBotComputer(actions);
  const canOpen = !!actions.viewer?.canOpen;
  const { capabilities, setup, viewer } = computer;
  useLoadOnOpen(canOpen || actions.canCheckSetup, computer.check);
  if (!canOpen && !actions.canCheckSetup)
    return (
      <Muted>
        <T>This phone can’t control this computer’s screen.</T>
      </Muted>
    );
  if (viewer)
    return (
      <>
        <Problem>{computer.error}</Problem>
        <ComputerView key={viewer.id} id={viewer.id} url={viewer.url} />
        <Button
          label={gt`Stop viewing`}
          fullWidth
          disabled={computer.busy || !viewer.canClose()}
          onPress={computer.closeViewer}
        />
      </>
    );
  const checking = computer.busy && !capabilities;
  return (
    <>
      <Problem>{computer.error}</Problem>
      <Muted>
        {checking
          ? gt`Checking this computer…`
          : computer.error
            ? gt`You can check again below.`
            : computerReadiness(capabilities, setup)}
      </Muted>
      <Button
        tone="primary"
        fullWidth
        label={gt`View screen`}
        loading={computer.busy && !checking}
        disabled={computer.busy || !canOpen || capabilities?.ready !== true}
        onPress={computer.openViewer}
      />
      {!!capabilities && capabilities.displays.length > 1 && (
        <SettingsSection footer={gt`Everyone viewing this computer sees the same screen.`}>
          <BotMenuRow
            label={gt`Screen`}
            value={capabilities.selectedDisplayId ?? null}
            options={capabilities.displays.map((display) => ({
              id: display.id,
              name: `${display.label} (${display.width} × ${display.height})`,
            }))}
            disabled={computer.busy}
            onChange={computer.selectDisplay}
          />
        </SettingsSection>
      )}
      <SettingsSection title={gt`Setup on the computer`}>
        {setup &&
          computerChecks.map(([key, label]) => (
            <ListRowLayout
              key={key}
              icon={setup[key] === "allowed" ? "checkmark.circle" : "exclamationmark.circle"}
              label={label}
              detail={computerCheckLabel(setup[key])}
            />
          ))}
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Check again`}
          loading={computer.busy}
          onPress={computer.check}
        />
      </SettingsSection>
    </>
  );
}
