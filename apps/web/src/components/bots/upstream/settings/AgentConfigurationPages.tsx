/* oxlint-disable shadcn/no-unknown-classes -- Pinned AgentSettingsPanel and AgentInstructionsView selectors are supplied by source stylesheets. */
import { useState } from "react";
import * as Schema from "effect/Schema";
import ReactMarkdown from "react-markdown";
import { FileText } from "lucide-react";
import { instructionView, permissionView } from "@t3tools/client-runtime/openbot/presentation";
import type { OpenbotSettingsRequest } from "@t3tools/contracts/openbot-settings";
import { confirmed } from "../../../settings/BotConnectionControls";
import { useAgentSettingsValue, type AgentSettingsApi } from "./agent-settings-api";
import { SettingsPanelContent, SettingsPanelHeader } from "./SettingsPanel";
import { SettingsCard, SettingsRow, SettingsSelect, SourceButton } from "./SettingsParts";
import { SourceSwitch } from "./SourceSwitch";
import { T, useGT } from "gt-react";
const HostTools = Schema.Struct({
  computerUse: Schema.Boolean,
  allowAutomation: Schema.Boolean,
  busyMessageMode: Schema.NullOr(Schema.Literals(["queue", "steer"])),
  defaultBusyMessageMode: Schema.Literals(["queue", "steer"]),
});
const decodeHostTools = Schema.decodeUnknownSync(HostTools);
const decodeRecord = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));
const decodeTaskLimit = Schema.decodeUnknownSync(
  Schema.Struct({ taskLimit: Schema.NullOr(Schema.Number) }),
);
export function SettingsReadState({
  busy,
  error,
  onRetry,
}: {
  busy: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return error ? (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-destructive"
    >
      <p className="min-w-0 flex-1">{error}</p>
      <SourceButton onClick={onRetry}>
        <T>Try again</T>
      </SourceButton>
    </div>
  ) : busy ? (
    <p className="flex min-h-16 items-center px-4 py-3 text-xs text-muted-foreground" role="status">
      <T>Loading…</T>
    </p>
  ) : null;
}
function HostToolSwitches({ api }: { api: AgentSettingsApi }) {
  const gt = useGT();
  const c = useAgentSettingsValue(
    async () => decodeHostTools(await api.setting("settings.agent-host-settings.settings")),
    api.agentId,
  );
  return (
    <>
      <SettingsReadState
        busy={c.busy && !c.value}
        error={c.error}
        onRetry={() => void c.refresh()}
      />
      {c.value && (
        <>
          <SettingToggle
            label={gt`Computer Use`}
            description={gt`Let this bot control apps on the computer it runs on.`}
            value={c.value.computerUse}
            disabled={c.busy}
            onChange={(computerUse) =>
              void c.change(() =>
                api.setting("settings.agent-host-settings.update", {
                  agentId: api.agentId,
                  computerUse,
                }),
              )
            }
          />
          <SettingToggle
            label={gt`Local scripts`}
            description={gt`Let scripts on that computer send it messages, run its routines, and answer its questions and approvals.`}
            value={c.value.allowAutomation}
            disabled={c.busy}
            onChange={(allowAutomation) =>
              void c.change(() =>
                api.setting("settings.agent-host-settings.update", {
                  agentId: api.agentId,
                  allowAutomation,
                }),
              )
            }
          />
        </>
      )}
    </>
  );
}
export function AgentPermissionsPage({ api }: { api: AgentSettingsApi }) {
  const gt = useGT();
  const c = useAgentSettingsValue(async () => {
    const value = permissionView(
      await api.admin({ operation: "agent.permissions.read", agentId: api.agentId }),
    );
    if (!value) throw new Error("Could not read this bot’s permissions.");
    return value;
  }, api.agentId);
  const value = c.value;
  const level = value?.access === "workspace" ? "workspace" : value?.autoApprove ? "full" : "ask";
  const change = async (next: string) => {
    if (!value || !["workspace", "ask", "full"].includes(next)) return;
    const widens =
      (level === "workspace" && next !== "workspace") || (level === "ask" && next === "full");
    if (
      widens &&
      !(await confirmed(
        next === "full"
          ? "Allow full access? The bot can change files outside its workspace without asking for approval."
          : "Allow access outside the workspace? The bot asks before sensitive actions.",
      ))
    )
      return;
    await c.change(() =>
      api.admin({
        operation: "agent.permissions.update",
        agentId: api.agentId,
        ...(next === "workspace"
          ? { access: "workspace" as const }
          : { access: "full" as const, autoApprove: next === "full" }),
      }),
    );
  };
  return (
    <SettingsCard>
      <SettingsReadState busy={c.busy && !value} error={c.error} onRetry={() => void c.refresh()} />
      {value && (
        <SettingsRow
          title={gt`Access`}
          description={
            value.autoApproveLocked
              ? gt`Approval settings are locked by this computer.`
              : level === "workspace"
                ? gt`The bot works in its own workspace and the folders you add. This does not limit Computer Use or its browser.`
                : level === "ask"
                  ? gt`The bot can work outside its workspace, and asks before sensitive actions.`
                  : gt`The bot can work outside its workspace without asking for approval.`
          }
        >
          <SettingsSelect
            label={gt`Bot access`}
            value={level}
            disabled={
              c.busy ||
              value.autoApproveLocked ||
              !api.canAdmin({
                operation: "agent.permissions.update",
                agentId: api.agentId,
                access: value.access,
              })
            }
            options={[
              { value: "workspace", label: gt`Workspace only` },
              { value: "ask", label: gt`Ask first` },
              { value: "full", label: gt`Full access` },
            ]}
            onChange={(next) => void change(next)}
          />
        </SettingsRow>
      )}
      {api.capabilities.includes("agent-host-settings-v1") && <HostToolSwitches api={api} />}
    </SettingsCard>
  );
}
export function SettingToggle({
  label,
  description,
  value,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <SettingsRow title={label} description={description}>
      <SourceSwitch label={label} checked={value} disabled={disabled} onChange={onChange} />
    </SettingsRow>
  );
}
function AdvancedBoolean({
  api,
  read,
  update,
  field,
  label,
  description,
}: {
  api: AgentSettingsApi;
  read: OpenbotSettingsRequest["operation"];
  update: OpenbotSettingsRequest["operation"];
  field: string;
  label: string;
  description: string;
}) {
  const c = useAgentSettingsValue(async () => decodeRecord(await api.setting(read)), read);
  const value = c.value?.[field];
  return (
    <>
      <SettingsReadState
        busy={c.busy && !c.value}
        error={c.error}
        onRetry={() => void c.refresh()}
      />
      {typeof value === "boolean" && (
        <SettingToggle
          label={label}
          description={description}
          value={value}
          disabled={c.busy}
          onChange={(next) =>
            void c.change(() => api.setting(update, { agentId: api.agentId, [field]: next }))
          }
        />
      )}
    </>
  );
}
function BusyMessage({ api }: { api: AgentSettingsApi }) {
  const gt = useGT();
  const c = useAgentSettingsValue(
    async () => decodeHostTools(await api.setting("settings.agent-host-settings.settings")),
    api.agentId,
  );
  return (
    <>
      <SettingsReadState
        busy={c.busy && !c.value}
        error={c.error}
        onRetry={() => void c.refresh()}
      />
      {c.value && (
        <SettingsRow
          title={gt`New messages while it works`}
          description={gt`Steer changes what the bot is doing now. Queue waits until it is done.`}
        >
          <SettingsSelect
            label={gt`Messages while the bot works`}
            value={c.value.busyMessageMode ?? "default"}
            disabled={c.busy}
            options={[
              {
                value: "default",
                label:
                  c.value.defaultBusyMessageMode === "queue"
                    ? gt`Default (Queue)`
                    : gt`Default (Steer)`,
              },
              { value: "queue", label: gt`Queue` },
              { value: "steer", label: gt`Steer` },
            ]}
            onChange={(next) =>
              void c.change(() =>
                api.setting("settings.agent-host-settings.update", {
                  agentId: api.agentId,
                  busyMessageMode: next === "default" ? null : next,
                }),
              )
            }
          />
        </SettingsRow>
      )}
    </>
  );
}
function TaskLimit({ api }: { api: AgentSettingsApi }) {
  const gt = useGT();
  const c = useAgentSettingsValue(
    async () => decodeTaskLimit(await api.setting("settings.agent-task-limit.settings")),
    api.agentId,
  );
  return (
    <>
      <SettingsReadState
        busy={c.busy && !c.value}
        error={c.error}
        onRetry={() => void c.refresh()}
      />
      {c.value && (
        <SettingsRow
          title={gt`Tasks at the same time`}
          description={gt`How many task chats this bot can work on at once.`}
        >
          <SettingsSelect
            label={gt`Tasks at the same time`}
            value={c.value.taskLimit === null ? "default" : String(c.value.taskLimit)}
            disabled={c.busy}
            options={[
              { value: "default", label: gt`Default` },
              ...[1, 2, 3, 4].map((limit) => ({ value: String(limit), label: String(limit) })),
            ]}
            onChange={(next) =>
              void c.change(() =>
                api.setting("settings.agent-task-limit.update", {
                  agentId: api.agentId,
                  taskLimit: next === "default" ? null : Number(next),
                }),
              )
            }
          />
        </SettingsRow>
      )}
    </>
  );
}
export function AgentAdvancedPage({ api }: { api: AgentSettingsApi }) {
  const gt = useGT();
  return (
    <SettingsCard>
      {api.capabilities.includes("agent-host-settings-v1") && <BusyMessage api={api} />}
      {api.capabilities.includes("agent-task-limit-v1") && <TaskLimit api={api} />}
      {api.capabilities.includes("agent-new-chat-v1") && (
        <AdvancedBoolean
          api={api}
          read="settings.agent-new-chat.settings"
          update="settings.agent-new-chat.update"
          field="allowNewChat"
          label={gt`Start new chats by itself`}
          description={gt`When a chat gets long, the bot saves its notes and starts a new one.`}
        />
      )}
      {api.capabilities.includes("agent-plan-card-v1") && (
        <AdvancedBoolean
          api={api}
          read="settings.agent-plan-card.settings"
          update="settings.agent-plan-card.update"
          field="quickAcknowledgement"
          label={gt`Show the plan before long tasks`}
          description={gt`The bot starts after 10 seconds, or when you press Start.`}
        />
      )}
    </SettingsCard>
  );
}
export function AgentInstructionsPage({
  api,
  onBack,
  onClose,
}: {
  api: AgentSettingsApi;
  onBack: () => void;
  onClose?: (() => void) | undefined;
}) {
  const gt = useGT();
  const c = useAgentSettingsValue(async () => {
    const value = instructionView(
      await api.admin({ operation: "agent.instructions.read", agentId: api.agentId }),
    );
    if (!value) throw new Error("This host returned unsupported instructions.");
    return value;
  }, api.agentId);
  const [draft, setDraft] = useState<{ text: string; expected: string } | null>(null);
  const back = async () => {
    if (draft) {
      if (draft.text === draft.expected || (await confirmed("Discard unsaved instructions?")))
        setDraft(null);
    } else onBack();
  };
  const close = async () => {
    if (
      !draft ||
      draft.text === draft.expected ||
      (await confirmed("Discard unsaved instructions?"))
    )
      onClose?.();
  };
  return (
    <div className="agent-memories-view">
      <SettingsPanelHeader
        title={gt`Instructions`}
        onBack={() => void back()}
        onClose={onClose && (() => void close())}
      />
      <SettingsPanelContent>
        <div className="agent-memories-page">
          <SettingsReadState
            busy={c.busy && !c.value}
            error={c.error}
            onRetry={() => void c.refresh()}
          />
          {c.value && (
            <>
              {draft ? (
                <>
                  <textarea
                    className="ui-textarea agent-instructions-input"
                    aria-label={gt`Bot instructions`}
                    maxLength={32000}
                    value={draft.text}
                    disabled={c.busy}
                    onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                  />
                  <SourceButton
                    disabled={c.busy || draft.text === draft.expected}
                    onClick={() =>
                      void c.change(async () => {
                        const result = instructionView(
                          await api.admin({
                            operation: "agent.instructions.save",
                            agentId: api.agentId,
                            text: draft.text,
                            expected: draft.expected,
                          }),
                        );
                        if (!result)
                          throw new Error("Reload instructions before making another change.");
                        setDraft(null);
                      })
                    }
                  >
                    <T>Save instructions</T>
                  </SourceButton>
                </>
              ) : (
                <>
                  <div className="agent-instructions-bar">
                    <FileText className="agent-instructions-bar-icon" aria-hidden="true" />
                    <div className="agent-instructions-bar-file">
                      <span className="agent-instructions-bar-name">{c.value.fileName}</span>
                    </div>
                    <SourceButton
                      variant="secondary"
                      disabled={
                        !api.canAdmin({
                          operation: "agent.instructions.save",
                          agentId: api.agentId,
                          text: c.value.text,
                          expected: c.value.text,
                        })
                      }
                      onClick={() => setDraft({ text: c.value!.text, expected: c.value!.text })}
                    >
                      <T>Edit</T>
                    </SourceButton>
                  </div>
                  {c.value.text.trim() ? (
                    <div className="agent-instructions-text message-markdown">
                      <ReactMarkdown>{c.value.text}</ReactMarkdown>
                    </div>
                  ) : (
                    <p className="agent-instructions-empty">
                      <T>No instructions yet. Add rules this bot always follows.</T>
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </SettingsPanelContent>
    </div>
  );
}
