import { useState } from "react";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { runTimeText } from "../bots/routineRunText";
import { Muted, Problem } from "./BotFormParts";
import { BotMenuRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { useBotChannelGrants, type ChannelGrantsProps } from "./useBotChannelGrants";
import { T, useGT } from "gt-react-native";

/** Lets one bot in a group start coding work while nobody is watching. */
export function BotChannelGrants({
  bots,
  ...scope
}: Omit<ChannelGrantsProps, "agentId"> & {
  bots: readonly { id: string; name: string }[];
}) {
  const gt = useGT();
  const [picked, setPicked] = useState(bots[0]?.id ?? "");
  return (
    <>
      <Muted>
        <T>
          Let a bot start coding work in Sled on its own, for a limited time. It keeps its own
          project, model and limits.
        </T>
      </Muted>
      <SettingsSection>
        <BotMenuRow label={gt`Bot`} value={picked} options={bots} onChange={setPicked} />
      </SettingsSection>
      {picked !== "" && <Grants key={picked} {...scope} agentId={picked} />}
    </>
  );
}

function Grants(props: ChannelGrantsProps) {
  const gt = useGT();
  const grants = useBotChannelGrants(props);
  useLoadOnOpen(grants.canManage, () => void grants.refresh());
  const disabled = grants.busy || !grants.canManage;
  const durations = [
    { id: "1", name: gt`1 hour` },
    { id: "8", name: gt`8 hours` },
    { id: "24", name: gt`1 day` },
    { id: "168", name: gt`1 week` },
    { id: "720", name: gt`30 days` },
  ];
  const active = grants.grants.filter((grant) => !grant.revoked);
  return (
    <>
      {grants.defaults ? (
        <>
          <SettingsSection>
            <BotMenuRow
              label={gt`Started by`}
              value={grants.kind}
              options={[
                { id: "routine", name: gt`A group routine` },
                { id: "agent", name: gt`Another bot` },
              ]}
              disabled={disabled}
              onChange={(kind) => grants.setKind(kind === "agent" ? "agent" : "routine")}
            />
            <BotMenuRow
              label={grants.kind === "routine" ? gt`Routine` : gt`Which bot`}
              value={grants.requester || null}
              {...(grants.choices.some((choice) => choice.id === grants.requester)
                ? {}
                : { detail: grants.choices.length === 0 ? gt`None yet` : gt`Choose…` })}
              options={grants.choices}
              disabled={disabled}
              onChange={grants.setRequester}
            />
            <BotMenuRow
              label={gt`For`}
              value={grants.hours}
              options={durations}
              disabled={disabled}
              onChange={grants.setHours}
            />
          </SettingsSection>
          <Button
            label={gt`Allow`}
            tone="primary"
            fullWidth
            loading={grants.busy}
            disabled={disabled || !grants.valid}
            onPress={grants.approve}
          />
        </>
      ) : (
        <Muted>
          <T>Choose a project for this bot under Coding work first.</T>
        </Muted>
      )}
      <Problem>{grants.error}</Problem>
      {active.length > 0 && (
        <SettingsSection title={gt`Allowed now`} footer={gt`Tap one to end it early.`}>
          {active.map((grant) => (
            <ListActionRow
              key={grant.id}
              label={
                grants.nameOf(grant.requesterKind, grant.requesterId) ??
                (grant.requesterKind === "routine" ? gt`A group routine` : gt`Another bot`)
              }
              description={gt`Until ${{ time: runTimeText(grant.expiresAt) }}`}
              disabled={disabled}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Stop allowing this?`,
                  message: gt`The bot can no longer start coding work this way.`,
                  confirmText: gt`Stop allowing`,
                  destructive: true,
                  onConfirm: () => void grants.revoke(grant.id),
                })
              }
            />
          ))}
        </SettingsSection>
      )}
    </>
  );
}
