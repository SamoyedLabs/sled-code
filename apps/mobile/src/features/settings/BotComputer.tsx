import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useState } from "react";
import { Platform } from "react-native";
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
import { remoteDesktopCommands } from "../remote-desktop/remoteDesktopCommands";
import { useBotComputer } from "./useBotComputer";
import { T, useGT } from "gt-react-native";

/** Shows and controls the screen of the computer the bots run on. */
export function BotComputer({
  actions,
  environmentId,
}: {
  actions: ComputerActions;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const computer = useBotComputer(actions);
  const navigation = useNavigation();
  const registry = useContext(RegistryContext);
  const streamAllowed =
    useAtomValue(remoteDesktopCommands.start.permissionAtom(environmentId)) &&
    Platform.OS === "ios";
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    const ready = streamAllowed && (await remoteDesktopCommands.ready(registry, environmentId));
    setOpening(false);
    if (ready) navigation.navigate("RemoteDesktop", { environmentId });
    else computer.openViewer();
  };
  const canOpen = !!actions.viewer?.canOpen;
  const { capabilities, setup, viewer } = computer;
  useLoadOnOpen(canOpen || actions.canCheckSetup, computer.check);
  if (!canOpen && !actions.canCheckSetup && !streamAllowed)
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
        loading={opening || (computer.busy && !checking)}
        disabled={
          computer.busy || opening || !(streamAllowed || (canOpen && capabilities?.ready === true))
        }
        onPress={() => void open()}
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
