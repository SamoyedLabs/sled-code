import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  channelScheduleDraft,
  channelScheduleValue,
  routineScheduleText,
  type ChannelScheduleDraft,
} from "@t3tools/client-runtime/openbot/presentation";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { FormField, Labelled, Muted, Problem } from "../settings/BotFormParts";
import { BotMenuRow, useLoadOnOpen } from "../settings/BotSheetRow";
import { BotScheduleFields } from "../settings/BotScheduleFields";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { runStatusText } from "@t3tools/client-runtime/openbot/presentation";
import { runTimeText } from "./routineRunText";
import {
  newRoutineForm,
  useBotRoutineDiscovery,
  useBotRoutineEditor,
  useBotRoutineList,
  type RoutineForm,
  type RoutineOwner,
} from "./useBotRoutines";
import { T, useGT } from "gt-react-native";

type Host = { environmentId: EnvironmentId; hostId: string };

/** Creates or changes one routine. Without an owner, it asks which bot or group the routine is for. */
export function BotRoutineSheet({
  title,
  onClose,
  ...target
}: Host & {
  owner: RoutineOwner | null;
  routineId: string | null;
  title: string;
  onClose: () => void;
}) {
  const [savedName, setSavedName] = useState<string | null>(null);
  return (
    <Sheet tall title={savedName ?? title} onClose={onClose}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        contentContainerClassName="gap-5 px-5 pb-8 pt-4"
      >
        <RoutineEditor {...target} onSaved={setSavedName} onDone={onClose} />
      </ScreenScrollView>
    </Sheet>
  );
}

function RoutineEditor({
  environmentId,
  hostId,
  owner: fixedOwner,
  routineId,
  onSaved,
  onDone,
}: Host & {
  owner: RoutineOwner | null;
  routineId: string | null;
  onSaved: (name: string) => void;
  onDone: () => void;
}) {
  const gt = useGT();
  const [owner, setOwner] = useState(fixedOwner);
  const editor = useBotRoutineEditor({ environmentId, hostId, owner, routineId });
  const { form } = editor;
  useLoadOnOpen(editor.canAdmin, editor.load);
  const [schedule, setSchedule] = useState<ChannelScheduleDraft | null>(null);
  const saved = form.trigger.kind === "schedule" ? form.trigger.schedule : null;
  // The phone has no fields for these two, so it shows them in words until another kind is picked.
  const preserved =
    schedule === null && (saved?.kind === "advanced" || saved?.kind === "once")
      ? routineScheduleText(saved)
      : null;
  const draft =
    schedule ??
    channelScheduleDraft(
      saved && saved.kind !== "once" && saved.kind !== "advanced" ? saved : undefined,
    );
  const scheduleReady =
    form.trigger.kind === "webhook" || preserved !== null || channelScheduleValue(draft) !== null;
  const disabled = editor.busy || !editor.canAdmin || editor.phase !== "ready";
  const missing = [
    owner ? null : gt`who does it`,
    form.name.trim() ? null : gt`a name`,
    form.instruction.trim() ? null : gt`what to do`,
  ].filter((field) => field !== null);

  if (!editor.canAdmin)
    return (
      <Muted>
        <T>This phone can’t change bot settings on this computer.</T>
      </Muted>
    );
  if (editor.phase === "loading")
    return editor.error ? (
      <>
        <Problem>{editor.error}</Problem>
        <Button label={gt`Try again`} fullWidth onPress={editor.load} />
      </>
    ) : (
      <Muted>
        <T>Loading…</T>
      </Muted>
    );
  if (editor.phase === "missing")
    return (
      <Muted>
        <T>This routine is no longer on the computer.</T>
      </Muted>
    );
  return (
    <>
      {editor.phase === "locked" && (
        <Muted>
          {editor.routineId
            ? gt`This routine has settings this app can’t change. Edit it on the computer.`
            : gt`Check the list of routines before you try again, so you don’t make it twice.`}
        </Muted>
      )}
      {fixedOwner === null && editor.routineId === null && (
        <OwnerRow
          environmentId={environmentId}
          hostId={hostId}
          owner={owner}
          disabled={disabled}
          onChange={setOwner}
        />
      )}
      <FormField
        label={gt`Name`}
        value={form.name}
        onChangeText={(name) => editor.patch({ name })}
        maxLength={80}
        editable={!disabled}
      />
      <FormField
        label={gt`What to do`}
        value={form.instruction}
        onChangeText={(instruction) => editor.patch({ instruction })}
        multiline
        maxLength={100_000}
        editable={!disabled}
      />
      {editor.routineId === null && (
        <Labelled label={gt`Starts`}>
          <SegmentedControl
            options={[
              { value: "schedule", label: gt`On a schedule` },
              { value: "webhook", label: gt`From an event` },
            ]}
            selected={form.trigger.kind}
            onSelect={(kind) => {
              const { trigger, missedPolicy } = newRoutineForm(kind);
              setSchedule(null);
              editor.patch({ trigger, missedPolicy });
            }}
          />
        </Labelled>
      )}
      {form.trigger.kind === "schedule" ? (
        <BotScheduleFields
          draft={draft}
          preserved={preserved}
          timezone={form.timezone}
          disabled={disabled}
          onTimezoneChange={(timezone) => editor.patch({ timezone })}
          onChange={(next) => {
            setSchedule(next);
            const value = channelScheduleValue(next);
            if (value) editor.patch({ trigger: { kind: "schedule", schedule: value } });
          }}
        />
      ) : (
        <EventTrigger
          trigger={form.trigger}
          saved={editor.routineId !== null}
          disabled={disabled}
          onChange={(trigger) => editor.patch({ trigger })}
        />
      )}
      <SettingsSection>
        {editor.routineId !== null && (
          <SettingsSwitchRow
            label={gt`On`}
            value={form.active}
            disabled={disabled}
            onValueChange={(active) => editor.patch({ active })}
          />
        )}
        {form.trigger.kind === "schedule" && (
          <BotMenuRow
            label={gt`If a run was missed`}
            value={form.missedPolicy ?? null}
            {...(form.missedPolicy ? {} : { detail: gt`Automatic` })}
            options={[
              { id: "run-once", name: gt`Run it once later` },
              { id: "skip", name: gt`Skip it` },
            ]}
            disabled={disabled}
            onChange={(value) =>
              editor.patch({ missedPolicy: value === "skip" ? "skip" : "run-once" })
            }
          />
        )}
        <BotMenuRow
          label={gt`If the bot is busy`}
          value={form.limitPolicy ?? null}
          {...(form.limitPolicy ? {} : { detail: gt`Automatic` })}
          options={[
            { id: "wait", name: gt`Wait` },
            { id: "skip", name: gt`Skip the run` },
          ]}
          disabled={disabled}
          onChange={(value) => editor.patch({ limitPolicy: value === "skip" ? "skip" : "wait" })}
        />
      </SettingsSection>
      <Problem>
        {editor.error ?? (scheduleReady ? null : gt`Finish the schedule before you save.`)}
      </Problem>
      <Button
        tone="primary"
        fullWidth
        label={editor.routineId === null ? gt`Create routine` : gt`Save changes`}
        loading={editor.busy}
        disabled={!editor.canSave || !scheduleReady || !editor.dirty}
        onPress={() =>
          void editor.save().then((result) => {
            if (result?.closes) onDone();
            else if (result) onSaved(form.name.trim());
          })
        }
      />
      {editor.dirty && missing.length > 0 && (
        <Muted>{gt`Still needed: ${{ fields: missing.join(", ") }}.`}</Muted>
      )}
      {editor.routineId !== null && editor.phase === "ready" && (
        <SavedRoutine editor={editor} webhook={form.trigger.kind === "webhook"} onDone={onDone} />
      )}
    </>
  );
}

function OwnerRow({
  environmentId,
  hostId,
  owner,
  disabled,
  onChange,
}: Host & {
  owner: RoutineOwner | null;
  disabled: boolean;
  onChange: (owner: RoutineOwner) => void;
}) {
  const gt = useGT();
  const discovery = useBotRoutineDiscovery(environmentId, hostId);
  const options = [
    ...discovery.agents.map((agent) => ({ id: `agent:${agent.id}`, name: agent.name })),
    ...discovery.channels.map((group) => ({
      id: `channel:${group.id}`,
      name: group.title || group.name,
    })),
  ];
  return (
    <>
      <Problem>{discovery.error}</Problem>
      <SettingsSection>
        <BotMenuRow
          label={gt`Who does it`}
          value={owner && `${owner.kind}:${owner.id}`}
          {...(owner ? {} : { detail: gt`Choose…` })}
          options={options}
          disabled={disabled}
          onChange={(id) => {
            const split = id.indexOf(":");
            onChange({
              kind: id.slice(0, split) === "channel" ? "channel" : "agent",
              id: id.slice(split + 1),
            });
          }}
        />
      </SettingsSection>
    </>
  );
}

type WebhookTrigger = Extract<RoutineForm["trigger"], { kind: "webhook" }>;
function EventTrigger({
  trigger,
  saved,
  disabled,
  onChange,
}: {
  trigger: WebhookTrigger;
  saved: boolean;
  disabled: boolean;
  onChange: (trigger: WebhookTrigger) => void;
}) {
  const gt = useGT();
  return (
    <>
      <FormField
        label={gt`Event type`}
        placeholder={gt`Any event`}
        hint={
          trigger.filters.length > 0
            ? gt`This routine also checks what is inside the event. Change that on the computer.`
            : saved
              ? gt`Leave empty to run for every event.`
              : gt`Another service sends events to this routine. You get its address after you create it.`
        }
        value={trigger.eventType ?? ""}
        onChangeText={(eventType) => onChange({ ...trigger, eventType: eventType || null })}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={256}
        editable={!disabled}
      />
    </>
  );
}

function CopyRow({ label, value, hidden }: { label: string; value: string; hidden?: boolean }) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  return (
    <ListActionRow
      icon={copied ? "checkmark" : "doc.on.doc"}
      label={copied ? gt`Copied` : label}
      {...(hidden ? {} : { description: value })}
      onPress={() =>
        void Clipboard.setStringAsync(value).then(
          () => setCopied(true),
          () => setCopied(false),
        )
      }
    />
  );
}

function SavedRoutine({
  editor,
  webhook,
  onDone,
}: {
  editor: ReturnType<typeof useBotRoutineEditor>;
  webhook: boolean;
  onDone: () => void;
}) {
  const gt = useGT();
  const { endpoint } = editor;
  const disabled = editor.busy || !editor.canRun;
  return (
    <>
      {editor.notice && <Muted>{editor.notice}</Muted>}
      {webhook && endpoint?.connected === false && (
        <Problem>{gt`Events can’t arrive yet. Sign in to an OpenBot account on this computer to get an address for them.`}</Problem>
      )}
      {webhook && (
        <SettingsSection
          title={gt`Where to send events`}
          footer={
            editor.secret
              ? gt`Copy the secret now. It is only shown once.`
              : gt`The other service signs each event with the secret.`
          }
        >
          {endpoint?.url && <CopyRow label={gt`Copy address`} value={endpoint.url} />}
          {editor.secret && <CopyRow label={gt`Copy secret`} value={editor.secret} hidden />}
          <ListActionRow
            icon="lock"
            label={gt`Make a new secret`}
            disabled={disabled}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Make a new secret?`,
                message: gt`The old one stops working right away.`,
                confirmText: gt`Make a new secret`,
                destructive: true,
                onConfirm: editor.newSecret,
              })
            }
          />
        </SettingsSection>
      )}
      <SettingsSection
        {...(editor.dirty ? { footer: gt`Runs the saved version, without your changes.` } : {})}
      >
        <ListActionRow
          icon="play.fill"
          label={gt`Run now`}
          disabled={disabled}
          onPress={editor.runNow}
        />
        {webhook && (
          <ListActionRow
            icon="arrow.up.right"
            label={gt`Send a test event`}
            disabled={disabled || endpoint?.connected === false}
            onPress={editor.sendTestEvent}
          />
        )}
      </SettingsSection>
      {webhook && endpoint && endpoint.activity.length > 0 && (
        <SettingsSection title={gt`Recent events`}>
          {endpoint.activity.map((event) => (
            <ListRowLayout
              key={event.id}
              label={event.eventType || gt`Event`}
              description={runTimeText(event.occurredAt)}
              detail={event.status === "started" ? gt`Started` : gt`Ignored`}
            />
          ))}
        </SettingsSection>
      )}
      {editor.runs.length > 0 && (
        <SettingsSection title={gt`Recent runs`}>
          {editor.runs.slice(0, 10).map((run) => (
            <ListRowLayout
              key={run.id}
              label={runTimeText(run.scheduledFor)}
              {...(run.error ? { description: run.error } : {})}
              detail={runStatusText(run.status)}
            />
          ))}
        </SettingsSection>
      )}
      <SettingsSection>
        <ListActionRow
          icon="trash"
          label={gt`Delete routine`}
          tone="danger"
          disabled={disabled}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Delete routine?`,
              message: gt`The bot stops doing this. Its past chats stay.`,
              confirmText: gt`Delete`,
              destructive: true,
              onConfirm: () =>
                void editor.remove().then((removed) => {
                  if (removed) onDone();
                }),
            })
          }
        />
      </SettingsSection>
    </>
  );
}

/**
 * One bot's or group's routines, and a way to add one. With a `title` it is one of many lists: it
 * stays hidden while empty and leaves adding to the page.
 */
export function BotRoutineList({
  environmentId,
  hostId,
  owner,
  title,
}: Host & { owner: RoutineOwner; title?: string }) {
  const gt = useGT();
  const [open, setOpen] = useState<{ id: string | null; name: string } | null>(null);
  const { routines, error, refresh } = useBotRoutineList(environmentId, hostId, owner);
  if (title && !open && !error && !routines?.length) return null;
  return (
    <>
      <SettingsSection
        {...(title ? { title } : {})}
        {...(routines?.length === 0
          ? {
              footer: gt`A routine is work done on its own, at a set time or when an event arrives.`,
            }
          : {})}
      >
        {routines?.map((routine) => (
          <ListRow
            key={routine.id}
            label={routine.name}
            description={routine.when}
            {...(routine.active ? {} : { detail: gt`Off` })}
            onPress={() => setOpen({ id: routine.id, name: routine.name })}
          />
        ))}
        {!title && (
          <ListActionRow
            icon="plus"
            label={gt`New routine`}
            loading={routines === null && !error}
            onPress={() => setOpen({ id: null, name: gt`New routine` })}
          />
        )}
      </SettingsSection>
      {error && (
        <View className="gap-3">
          <Problem>{error}</Problem>
          <Button label={gt`Try again`} fullWidth onPress={refresh} />
        </View>
      )}
      {open && (
        <BotRoutineSheet
          environmentId={environmentId}
          hostId={hostId}
          owner={owner}
          routineId={open.id}
          title={open.name}
          onClose={() => {
            setOpen(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
