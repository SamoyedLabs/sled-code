import { useState } from "react";
import {
  templateInstall,
  templateSchedule,
  templateHistoryRequest,
  templateSourceId,
  type TemplateActions,
} from "@t3tools/client-runtime/openbot/templates";
import type { TemplateRequest, TemplateReview } from "@t3tools/contracts/openbot-templates";
import { useBotTemplates } from "./useBotTemplates";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "../bots/upstream/settings/SettingsParts";
import { confirmed } from "./BotConnectionControls";
import { randomUUID } from "../../lib/utils";
import { T, useGT } from "gt-react";

function TemplateContents({
  skills,
  routines,
}: Pick<TemplateReview, "routines"> & {
  skills: readonly (TemplateReview["skills"][number] & { readonly markdown?: string })[];
}) {
  const gt = useGT();
  return (
    <>
      {skills.length > 0 && (
        <div className="space-y-2 px-4 py-3 text-sm">
          <h4 className="font-medium">
            <T>Skills</T>
          </h4>
          {skills.map((skill) =>
            skill.kind === "embedded" ? (
              <details key={skill.slug}>
                <summary className="cursor-pointer">{skill.name}</summary>
                <p className="mt-2 max-h-60 overflow-auto rounded-lg border p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                  {skill.markdown}
                </p>
              </details>
            ) : (
              <p key={skill.slug}>
                {skill.name}{" "}
                <span className="text-xs text-muted-foreground">
                  {gt`Version ${{ version: skill.version }}`}
                </span>
              </p>
            ),
          )}
        </div>
      )}
      {routines.length > 0 && (
        <div className="space-y-2 px-4 py-3 text-sm">
          <h4 className="font-medium">
            <T>Routines</T>
          </h4>
          {routines.map((routine) => (
            <div key={routine.name} className="space-y-0.5">
              <p>
                {routine.name}{" "}
                <span className="text-xs text-muted-foreground">
                  {templateSchedule(routine.schedule)}
                  {!routine.active && <> · {gt`Off`}</>}
                </span>
              </p>
              <p className="text-xs whitespace-pre-wrap text-muted-foreground">
                {routine.instruction}
              </p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function BotTemplates({
  actions,
  scopeKey,
  hostLabel,
  agents,
  reviewAvailable = false,
  adoptionAvailable = false,
}: {
  actions: TemplateActions;
  scopeKey: string;
  hostLabel: string;
  agents: readonly { readonly id: string; readonly name: string; readonly listingId?: string }[];
  reviewAvailable?: boolean;
  adoptionAvailable?: boolean;
}) {
  const gt = useGT();
  const c = useBotTemplates(scopeKey, actions, adoptionAvailable);
  const [source, setSource] = useState("template");
  const [sourceText, setSourceText] = useState("");
  const sourceId = templateSourceId(sourceText);
  const [agentId, setAgentId] = useState("");
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const zones = [...new Set([timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])];
  const [area, setArea] = useState<"add" | "share">("add");
  const [receipt, setReceipt] = useState(() => randomUUID());
  const selected = agents.find((agent) => agent.id === agentId);
  const detail = c.state.review?.detail;
  const preview = c.state.preview?.agentId === agentId ? c.state.preview : null;
  const checked = c.state.publication?.agentId === agentId ? c.state.publication : null;
  const publication = checked ? checked.value : (preview?.publication ?? null);
  const install = adoptionAvailable
    ? templateInstall(c.state, timezone, receipt, undefined, true)
    : null;
  const installed =
    adoptionAvailable && c.state.review?.kind === "marketplace"
      ? agents.filter((agent) => agent.listingId === detail?.id)
      : [];
  const disabled = (request: TemplateRequest) =>
    c.busy || c.state.uncertain || !actions.can(request);
  const run = (request: TemplateRequest) => {
    setArea(
      request.operation === "templates.preview" ||
        request.operation === "templates.publication" ||
        request.operation === "templates.publish" ||
        request.operation === "templates.unpublish"
        ? "share"
        : "add",
    );
    return c.run(request);
  };
  const mutate = async (request: TemplateRequest, question: string) => {
    if ((await confirmed(question)) && (await run(request))) {
      if (request.operation === "templates.adopt") setReceipt(randomUUID());
    }
  };
  const readRequest: TemplateRequest =
    source === "template"
      ? { operation: "templates.detail", templateId: sourceId }
      : { operation: "templates.listing", listingId: sourceId };
  const previewRequest: TemplateRequest = { operation: "templates.preview", agentId };
  const publicationRequest: TemplateRequest = { operation: "templates.publication", agentId };
  const messages = (
    <>
      {c.error && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {c.error}
        </p>
      )}
      {c.state.notice && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {c.state.notice}
        </p>
      )}
    </>
  );
  return (
    <div aria-busy={c.busy} className="space-y-8">
      <SettingsSection
        title={gt`Add a bot from a template`}
        description={gt`A template has a bot’s instructions, skills and routines. Files and memories are never part of it.`}
      >
        {reviewAvailable ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(readRequest);
            }}
          >
            <SettingsCard>
              <SettingsRow title={gt`Where it comes from`}>
                <SettingsSelect
                  label={gt`Where it comes from`}
                  value={source}
                  options={[
                    { value: "template", label: gt`Shared by someone` },
                    { value: "marketplace", label: gt`Marketplace` },
                  ]}
                  onChange={setSource}
                />
              </SettingsRow>
              <SettingsRow
                title={gt`Template link`}
                description={gt`Paste the link you got, or its ID.`}
              >
                <div className="w-56 max-w-full">
                  <Input
                    aria-label={gt`Template link`}
                    value={sourceText}
                    maxLength={2048}
                    onChange={(event) => setSourceText(event.target.value)}
                  />
                </div>
              </SettingsRow>
              <SettingsRow
                title={gt`Time zone`}
                description={gt`The bot’s routines run in this time zone.`}
              >
                <SettingsSelect
                  label={gt`Time zone`}
                  value={timezone}
                  options={zones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
                  onChange={setTimezone}
                />
              </SettingsRow>
              <div className="flex justify-end px-4 py-3">
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={c.busy || !sourceId || !actions.can(readRequest)}
                >
                  {c.busy && area === "add" ? <T>Loading…</T> : <T>Show template</T>}
                </Button>
              </div>
            </SettingsCard>
          </form>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">
            <T>Update OpenBot on this computer to add bots from templates.</T>
          </p>
        )}
        {detail && (
          <SettingsCard>
            <SettingsRow
              title={detail.name}
              description={
                <>
                  {detail.title && <p>{detail.title}</p>}
                  <p>
                    {detail.version
                      ? gt`By ${{ creatorName: detail.creatorName }}, version ${{ version: detail.version }}`
                      : gt`By ${{ creatorName: detail.creatorName }}`}
                  </p>
                </>
              }
            >
              {installed.map((agent) => {
                const update = templateInstall(
                  c.state,
                  timezone,
                  receipt,
                  { agentId: agent.id, listingId: detail.id },
                  true,
                );
                return (
                  <Button
                    key={agent.id}
                    size="sm"
                    variant="outline"
                    disabled={!update || disabled(update)}
                    onClick={() => {
                      if (update)
                        void mutate(
                          update,
                          gt`Update ${{ name: agent.name }} on ${{ hostLabel }} to this version? Its instructions, skills and routines change.`,
                        );
                    }}
                  >
                    {gt`Update ${{ name: agent.name }}`}
                  </Button>
                );
              })}
              <Button
                size="sm"
                disabled={!install || disabled(install)}
                onClick={() => {
                  if (install)
                    void mutate(
                      install,
                      gt`Add ${{ name: detail.name }} to ${{ hostLabel }}? Its routines start on their schedule.`,
                    );
                }}
              >
                <T>Add bot</T>
              </Button>
            </SettingsRow>
            {detail.pending && (
              <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
                <T>The Marketplace is still reviewing this bot. You can add it after that.</T>
              </p>
            )}
            {detail.description && (
              <p className="px-4 py-3 text-sm whitespace-pre-wrap">{detail.description}</p>
            )}
            <TemplateContents skills={detail.skills} routines={detail.routines} />
          </SettingsCard>
        )}
        {(c.state.adoptions.length > 0 || c.state.uncertain) && (
          <SettingsCard>
            <SettingsRow
              title={gt`Added before`}
              description={
                c.state.uncertain
                  ? gt`The last change may not have finished. Check it before you make another one.`
                  : undefined
              }
            >
              <Button
                size="sm"
                variant="outline"
                disabled={c.busy || !actions.can(templateHistoryRequest(c.state))}
                onClick={() => {
                  void run(templateHistoryRequest(c.state));
                }}
              >
                <T>Check again</T>
              </Button>
            </SettingsRow>
            {c.state.adoptions.map((item) => (
              <SettingsRow
                key={item.operationId}
                title={item.name ?? gt`Unnamed bot`}
                description={
                  item.state === "complete"
                    ? gt`Added`
                    : item.state === "pending"
                      ? gt`Still being added`
                      : item.agentId
                        ? gt`Did not finish. Look at this bot before you use it.`
                        : gt`Did not finish. No bot was added.`
                }
              >
                {(item.state === "interrupted" || item.state === "failed") &&
                  item.agentId &&
                  !c.state.acknowledged.includes(item.operationId) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={c.busy}
                      onClick={() => {
                        void confirmed(
                          gt`Did you look at ${{ name: item.name ?? gt`this bot` }} on ${{ hostLabel }}? The bot and its work stay. Nothing is tried again.`,
                        ).then((ok) => {
                          if (ok) c.acknowledge(item.operationId);
                        });
                      }}
                    >
                      <T>I looked at it</T>
                    </Button>
                  )}
              </SettingsRow>
            ))}
          </SettingsCard>
        )}
        {area === "add" && messages}
      </SettingsSection>
      <SettingsSection
        title={gt`Share a bot as a template`}
        description={gt`Anyone with the link can see and copy the bot’s instructions, skills and routines.`}
      >
        <SettingsCard>
          <SettingsRow title={gt`Bot`}>
            <SettingsSelect
              label={gt`Bot to share`}
              value={agentId || null}
              placeholder={gt`Choose a bot`}
              disabled={agents.length === 0}
              options={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
              onChange={setAgentId}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={c.busy || !selected || !actions.can(previewRequest)}
              onClick={() => {
                void run(previewRequest);
              }}
            >
              <T>Preview</T>
            </Button>
          </SettingsRow>
          {selected && (checked || preview) && (
            <SettingsRow
              title={publication ? gt`Shared` : gt`Not shared`}
              description={
                publication ? (
                  <a
                    className="break-all underline underline-offset-2"
                    href={publication.shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {publication.shareUrl}
                  </a>
                ) : checked ? undefined : (
                  gt`If you are signed out of OpenBot or offline, an existing link does not show here.`
                )
              }
            >
              {reviewAvailable && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={c.busy || !actions.can(publicationRequest)}
                  onClick={() => {
                    void run(publicationRequest);
                  }}
                >
                  <T>Check again</T>
                </Button>
              )}
              {publication && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled({ operation: "templates.unpublish", agentId })}
                  onClick={() => {
                    void mutate(
                      { operation: "templates.unpublish", agentId },
                      gt`Stop sharing ${{ name: selected.name }}? The link stops working. Bots that people already added stay.`,
                    );
                  }}
                >
                  <T>Stop sharing</T>
                </Button>
              )}
              <Button
                size="sm"
                disabled={
                  !preview ||
                  Boolean(preview.skillsError) ||
                  disabled({ operation: "templates.publish", agentId })
                }
                onClick={() => {
                  void mutate(
                    { operation: "templates.publish", agentId },
                    gt`Share ${{ name: selected.name }}? Its current instructions, skills and routines are uploaded, and anyone with the link can see them.`,
                  );
                }}
              >
                {publication ? <T>Update link</T> : <T>Create link</T>}
              </Button>
            </SettingsRow>
          )}
          {preview && (
            <>
              <SettingsRow title={preview.name} description={preview.title || undefined} />
              {preview.description && (
                <p className="px-4 py-3 text-sm whitespace-pre-wrap">{preview.description}</p>
              )}
              {preview.skillsError && (
                <p role="alert" className="px-4 py-3 text-sm text-destructive">
                  {preview.skillsError}
                </p>
              )}
              <TemplateContents skills={preview.skills} routines={preview.routines} />
            </>
          )}
        </SettingsCard>
        {area === "share" && messages}
      </SettingsSection>
    </div>
  );
}
