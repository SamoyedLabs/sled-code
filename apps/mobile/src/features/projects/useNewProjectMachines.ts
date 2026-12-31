import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  createHostLoadsAtom,
  createUnsavedLinkedMachinesAtom,
  type LinkedMachineConnection,
  type NewProjectMachineChoice,
  newProjectMachineIds,
  type NewProjectMachineRow,
  newProjectMachinesFrom,
  resolveNewProjectMachine,
} from "@t3tools/client-runtime/state/new-project-machines";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { useContext, useState } from "react";

import { usePairLinkedMachine } from "../../state/linkedThread";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";

const hostLoadsAtom = createHostLoadsAtom(serverEnvironment);
const unsavedLinkedMachinesAtom = createUnsavedLinkedMachinesAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  names: peerLinkEnvironment.names,
});

/** The machines a new project can go on, and the one it goes on now. */
export function useNewProjectMachines(requested: EnvironmentId | null) {
  const m = useMessages();
  const navigation = useNavigation();
  const registry = useContext(RegistryContext);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const linkedMachines = useAtomValue(unsavedLinkedMachinesAtom);
  const pairLinkedMachine = usePairLinkedMachine();
  const [picked, setPicked] = useState<NewProjectMachineChoice | null>(
    requested === null ? null : { environmentId: requested, balance: "manual" },
  );
  const [linked, setLinked] = useState<LinkedMachineConnection | null>(null);
  const machines = newProjectMachinesFrom(presentations, providers, m);
  const machineIds = newProjectMachineIds(machines);
  const loads = useAtomValue(hostLoadsAtom(machineIds.join("\n")));
  const { choice, environmentId, pending, rows, settled } = resolveNewProjectMachine(
    { machines, linkedMachines, loads, choice: picked, linked },
    m,
  );
  if (settled) {
    setPicked(choice);
    setLinked(null);
  }

  const select = async (row: NewProjectMachineRow) => {
    if (row.kind === "balance") {
      for (const id of machineIds) {
        registry.refresh(serverEnvironment.hostResources({ environmentId: id, input: {} }));
      }
      setLinked(null);
      setPicked(choice && { ...choice, balance: "checking" });
    } else if (row.kind === "connect") {
      navigation.navigate("ConnectionsNew");
    } else if (row.kind === "machine" && row.environmentId !== null) {
      setLinked(null);
      setPicked({ environmentId: row.environmentId, balance: "manual" });
    } else if (row.kind === "linked") {
      const machine = linkedMachines.find((item) => item.environmentId === row.environmentId);
      if (!machine) return;
      setLinked({ environmentId: machine.environmentId, phase: "connecting" });
      const outcome = await pairLinkedMachine(machine);
      if (outcome.type === "connected") return;
      setLinked((current) =>
        outcome.type === "unreachable" && current?.environmentId === machine.environmentId
          ? { environmentId: machine.environmentId, phase: "unreachable" }
          : null,
      );
      if (outcome.type === "manual") {
        navigation.navigate("ConnectionsNew", { linked: machine.environmentId });
      }
    }
  };

  return { environmentId, pending, rows, select };
}
