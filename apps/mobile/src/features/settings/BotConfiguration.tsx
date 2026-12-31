import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { OpenbotAdminRequest } from "@t3tools/contracts/openbotApi";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { permissionView, instructionView } from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react-native";
import { openbot } from "../../state/openbot";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../../components/ui/Button";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { BotMenuRow, useLoadOnOpen } from "./BotSheetRow";

type Scope = { environmentId: EnvironmentId; hostId: string; agentId: string };

function useAgentAdmin<View>(
  { environmentId, hostId }: Scope,
  view: (value: unknown) => View | null,
  read: OpenbotAdminRequest,
) {
  const gt = useGT();
  const canAdmin = useAtomValue(openbot.adminToHost.permissionAtom(environmentId));
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [value, setValue] = useState<View | null>(null);
  const run = async (request: OpenbotAdminRequest) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await admin({ environmentId, input: { hostId, request } });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    else {
      const next = view(result.value);
      setValue(next);
      if (next === null) setError(gt`This computer’s bots need an update before this can show.`);
    }
    setBusy(false);
  };
  const load = () => void run(read);
  useLoadOnOpen(canAdmin, load);
  return { canAdmin, busy, error, value, run, load };
}

/** What a bot may do without asking. */
export function BotAccessRow(scope: Scope) {
  const gt = useGT();
  const { agentId } = scope;
  const { canAdmin, busy, error, value, run } = useAgentAdmin(scope, permissionView, {
    operation: "agent.permissions.read",
    agentId,
  });
  const level = value
    ? value.access === "workspace"
      ? "workspace"
      : value.autoApprove
        ? "full"
        : "ask"
    : null;
  return (
    <BotMenuRow
      icon="lock"
      label={gt`Access`}
      {...(error
        ? { description: error }
        : value?.autoApproveLocked
          ? { description: gt`This computer decides what its bots may do.` }
          : {})}
      value={level}
      options={[
        { id: "workspace", name: gt`Workspace only` },
        { id: "ask", name: gt`Ask first` },
        { id: "full", name: gt`Full access` },
      ]}
      disabled={busy || !canAdmin || !value || value.autoApproveLocked}
      onChange={(next) =>
        void run({
          operation: "agent.permissions.update",
          agentId,
          ...(next === "workspace"
            ? { access: "workspace" as const }
            : { access: "full" as const, autoApprove: next === "full" }),
        })
      }
    />
  );
}

export function BotInstructions(scope: Scope) {
  const gt = useGT();
  const { agentId } = scope;
  const { canAdmin, busy, error, value, run, load } = useAgentAdmin(scope, instructionView, {
    operation: "agent.instructions.read",
    agentId,
  });
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value?.text ?? "";
  return (
    <>
      <Text className="text-foreground-muted">
        <T>What this bot is for and how it should work.</T>
      </Text>
      {error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      )}
      {!canAdmin ? (
        <Text className="text-foreground-muted">
          <T>You need permission to see these settings.</T>
        </Text>
      ) : value ? (
        <>
          <AppTextInput
            accessibilityLabel={gt`Bot instructions`}
            value={text}
            onChangeText={setDraft}
            multiline
            textAlignVertical="top"
            maxLength={32000}
            editable={!busy}
            className="min-h-48 rounded-xl bg-grouped-card p-3"
          />
          <Button
            label={gt`Save instructions`}
            loading={busy}
            disabled={text === value.text}
            onPress={() =>
              void run({
                operation: "agent.instructions.save",
                agentId,
                text,
                expected: value.text,
              })
            }
          />
        </>
      ) : busy ? (
        <Text className="text-foreground-muted">
          <T>Loading…</T>
        </Text>
      ) : (
        <Button label={gt`Try again`} tone="secondary" onPress={load} />
      )}
    </>
  );
}
