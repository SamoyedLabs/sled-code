import { useEffect, useEffectEvent, useState } from "react";
import { T, useGT } from "gt-react";
import { SettingsCard, SettingsRow, SettingsSelect } from "../bots/upstream/settings/SettingsParts";
import { Button } from "../ui/button";
import { confirmed } from "./BotConnectionControls";
import { useBotChannelGrants, type ChannelGrantsProps } from "./useBotChannelGrants";

const select = (rows: readonly { id: string; name: string }[]) =>
  rows.map((row) => ({ value: row.id, label: row.name }));

/** Lets one bot in a group start coding work while nobody is watching. */
export function BotChannelGrants({
  bots,
  ...scope
}: Omit<ChannelGrantsProps, "agentId"> & { bots: readonly { id: string; name: string }[] }) {
  const gt = useGT();
  const [picked, setPicked] = useState(bots[0]?.id ?? "");
  return (
    <div className="space-y-4">
      <p className="text-pretty text-sm text-muted-foreground">
        <T>
          Let a bot start coding work in Sled on its own, for a limited time. It keeps its own
          project, model and limits.
        </T>
      </p>
      <SettingsCard>
        <SettingsRow title={gt`Bot`}>
          <SettingsSelect
            label={gt`Bot`}
            value={picked || null}
            options={select(bots)}
            onChange={setPicked}
          />
        </SettingsRow>
      </SettingsCard>
      {picked !== "" && <Grants key={picked} {...scope} agentId={picked} />}
    </div>
  );
}

function Grants(props: ChannelGrantsProps) {
  const gt = useGT();
  const grants = useBotChannelGrants(props);
  const load = useEffectEvent(() => void grants.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the current permissions from the bot computer when the page opens.
  useEffect(() => {
    if (grants.canManage) load();
  }, [grants.canManage]);
  const disabled = grants.busy || !grants.canManage;
  const active = grants.grants.filter((grant) => !grant.revoked);
  const sourceLabel = grants.kind === "routine" ? gt`Routine` : gt`Which bot`;
  return (
    <>
      {grants.defaults ? (
        <>
          <SettingsCard>
            <SettingsRow title={gt`Started by`}>
              <SettingsSelect
                label={gt`Started by`}
                value={grants.kind}
                options={[
                  { value: "routine", label: gt`A group routine` },
                  { value: "agent", label: gt`Another bot` },
                ]}
                disabled={disabled}
                onChange={(kind) => {
                  grants.setKind(kind === "agent" ? "agent" : "routine");
                  grants.setRequester("");
                }}
              />
            </SettingsRow>
            <SettingsRow title={sourceLabel}>
              <SettingsSelect
                label={sourceLabel}
                value={grants.requester || null}
                placeholder={grants.choices.length === 0 ? gt`None yet` : gt`Choose…`}
                options={select(grants.choices)}
                disabled={disabled || grants.choices.length === 0}
                onChange={grants.setRequester}
              />
            </SettingsRow>
            <SettingsRow title={gt`For`}>
              <SettingsSelect
                label={gt`For`}
                value={grants.hours}
                options={[
                  { value: "1", label: gt`1 hour` },
                  { value: "8", label: gt`8 hours` },
                  { value: "24", label: gt`1 day` },
                  { value: "168", label: gt`1 week` },
                  { value: "720", label: gt`30 days` },
                ]}
                disabled={disabled}
                onChange={grants.setHours}
              />
            </SettingsRow>
          </SettingsCard>
          <Button size="sm" disabled={disabled || !grants.valid} onClick={grants.approve}>
            <T>Allow</T>
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>Choose a project for this bot under its Coding settings first.</T>
        </p>
      )}
      {grants.error && (
        <p role="alert" className="text-sm text-destructive">
          {grants.error}
        </p>
      )}
      {active.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">
            <T>Allowed now</T>
          </h3>
          <SettingsCard>
            {active.map((grant) => (
              <SettingsRow
                key={grant.id}
                title={
                  grants.nameOf(grant.requesterKind, grant.requesterId) ??
                  (grant.requesterKind === "routine" ? gt`A group routine` : gt`Another bot`)
                }
                description={gt`Until ${{
                  time: new Date(grant.expiresAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                }}`}
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() =>
                    void confirmed(
                      gt`Stop allowing this? The bot can no longer start coding work this way.`,
                    ).then((yes) => {
                      if (yes) void grants.revoke(grant.id);
                    })
                  }
                >
                  <T>Stop allowing</T>
                </Button>
              </SettingsRow>
            ))}
          </SettingsCard>
        </section>
      )}
    </>
  );
}
