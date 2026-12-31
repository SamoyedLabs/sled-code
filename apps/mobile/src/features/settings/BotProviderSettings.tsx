import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { OpenbotAdminRequest } from "@t3tools/contracts/openbotApi";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  botProviderUpdateRequest,
  providerAgent,
  providerModels,
  providerStatus,
  providerAccounts,
  validProviderChoice,
  type BotProviderChoice as Choice,
  type BotProviderAccounts,
} from "@t3tools/client-runtime/openbot/presentation";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { openbot } from "../../state/openbot";
import { BotProviderChoice } from "./BotProviderChoice";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { BotMenuRow, BotSheetRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { T, useGT } from "gt-react-native";

type Scope = { environmentId: EnvironmentId; hostId: string; agentId: string };

function useBotModel({ environmentId, hostId, agentId }: Scope) {
  const modelsQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.models" } },
    }),
  );
  const statusQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.status" } },
    }),
  );
  const agentsQuery = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.list" } },
    }),
  );
  const models = providerModels(modelsQuery.data);
  const providers = providerStatus(statusQuery.data);
  const current = providerAgent(agentsQuery.data, agentId);
  return { modelsQuery, statusQuery, agentsQuery, models, providers, current };
}

/** The bot's model, opening the page that changes it and the account it signs in with. */
export function BotModelRow(scope: Scope) {
  const gt = useGT();
  const { models, current } = useBotModel(scope);
  const selected = current?.pendingRuntime ?? current;
  const model = models?.find(
    (row) => row.provider === selected?.provider && row.id === selected.model,
  );
  return (
    <BotSheetRow icon="robot" label={gt`Model and account`} description={model?.name}>
      <BotProviderSettings {...scope} />
    </BotSheetRow>
  );
}

function BotProviderSettings(scope: Scope) {
  const gt = useGT();
  const { environmentId, hostId, agentId } = scope;
  const { modelsQuery, statusQuery, agentsQuery, models, providers, current } = useBotModel(scope);
  const canEdit = useAtomValue(openbot.adminToHost.permissionAtom(environmentId));
  const canAccounts = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "provider.accounts.list" },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [draft, setDraft] = useState<Choice | null>(null);
  const [accounts, setAccounts] = useState<BotProviderAccounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = current?.pendingRuntime ?? current;
  const choice =
    draft ??
    (selected
      ? {
          provider: selected.provider,
          model: selected.model,
          reasoningEffort: selected.reasoningEffort ?? null,
        }
      : null);
  const run = async (request: OpenbotAdminRequest) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await admin({ environmentId, input: { hostId, request } });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    else if (request.operation === "provider.accounts.list") {
      const value = providerAccounts(result.value);
      setAccounts(value);
      if (!value) setError(gt`This computer’s bots need an update before accounts can show.`);
    } else {
      if (request.operation === "agent.update") setDraft(null);
      agentsQuery.refresh();
      if (canAccounts) {
        const refreshed = await admin({
          environmentId,
          input: { hostId, request: { operation: "provider.accounts.list" } },
        });
        if (refreshed._tag === "Success") setAccounts(providerAccounts(refreshed.value));
      }
    }
    setBusy(false);
  };
  useLoadOnOpen(canAccounts, () => void run({ operation: "provider.accounts.list" }));
  const accountProvider = accounts?.providers.find((row) => row.provider === current?.provider);
  const accountOptions = accountProvider?.accounts ?? [];
  const assigned =
    accounts?.agents.find((agent) => agent.agentId === agentId)?.accountId ?? "default";
  const problem = error ?? modelsQuery.error ?? statusQuery.error ?? agentsQuery.error;
  const loading = agentsQuery.isPending || modelsQuery.isPending || statusQuery.isPending;
  const accountRows = accountOptions.filter((account) => account.id !== "default");
  return (
    <>
      {problem && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {problem}
        </Text>
      )}
      {choice && models && providers ? (
        <>
          {current?.pendingRuntime && (
            <Text className="text-foreground-muted">
              <T>The new model starts when this bot finishes what it’s doing.</T>
            </Text>
          )}
          <BotProviderChoice
            value={choice}
            onChange={setDraft}
            models={models}
            providers={providers}
            disabled={busy || !canEdit}
          />
          {draft && (
            <Button
              label={gt`Save`}
              loading={busy}
              disabled={!canEdit || !validProviderChoice(models, providers, choice)}
              onPress={() => {
                const request = botProviderUpdateRequest(agentId, choice, models);
                if (request) void run(request);
              }}
            />
          )}
        </>
      ) : loading ? (
        <Text className="text-foreground-muted">
          <T>Loading…</T>
        </Text>
      ) : (
        <Button
          label={gt`Try again`}
          tone="secondary"
          onPress={() => {
            modelsQuery.refresh();
            statusQuery.refresh();
            agentsQuery.refresh();
          }}
        />
      )}
      {accountRows.length > 0 && (
        <SettingsSection
          title={gt`Account`}
          footer={gt`Add or sign in to accounts in Models and accounts.`}
        >
          <BotMenuRow
            label={gt`Signs in with`}
            value={assigned}
            options={[
              { id: "default", name: gt`Main account` },
              ...accountRows
                .filter((account) => account.state === "connected" || account.id === assigned)
                .map((account) => ({
                  id: account.id,
                  name: account.label ?? account.email ?? account.id,
                })),
            ]}
            disabled={busy || !canAccounts || Boolean(current?.pendingRuntime)}
            onChange={(id) =>
              void run({
                operation: "provider.account.assign",
                agentId,
                accountId: id === "default" ? null : id,
              })
            }
          />
        </SettingsSection>
      )}
    </>
  );
}
