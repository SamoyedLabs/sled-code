import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import {
  OpenbotSettingsReadRequest,
  OpenbotSettingsAdminRequest,
  pinnedSetting,
  type OpenbotSettingsRequest,
} from "@t3tools/contracts/openbot-settings";
import { mSource, msg } from "gt-i18n";
import { settingsAdvanced, type SettingControl, type SettingSection } from "./settingsAdvanced.ts";
export type SettingsActions = {
  readonly can: (request: OpenbotSettingsRequest) => boolean;
  readonly execute: (request: OpenbotSettingsRequest) => Promise<unknown>;
};
export function settingRequest(
  operation: OpenbotSettingsRequest["operation"],
  parameters: Schema.Json,
) {
  const entry = pinnedSetting(operation);
  const decoded = Schema.decodeUnknownResult(
    entry?.kind === "read" ? OpenbotSettingsReadRequest : OpenbotSettingsAdminRequest,
  )({ operation, parameters });
  return Result.isSuccess(decoded) ? decoded.success : null;
}
export function settingResult(operation: OpenbotSettingsRequest["operation"], value: unknown) {
  try {
    return pinnedSetting(operation)?.codec.response(200, value) ?? null;
  } catch {
    return null;
  }
}
export function settingIsRead(
  request: OpenbotSettingsRequest,
): request is typeof OpenbotSettingsReadRequest.Type {
  return pinnedSetting(request.operation)?.kind === "read";
}
const decodeCapabilitiesResult = Schema.decodeUnknownResult(
  Schema.Struct({ capabilities: Schema.Array(Schema.String).check(Schema.isMaxLength(512)) }),
);
const decodeSettingRecordResult = Schema.decodeUnknownResult(
  Schema.Record(Schema.String, Schema.Json),
);
export function settingsCapabilities(value: unknown): readonly string[] {
  const decoded = decodeCapabilitiesResult(value);
  return Result.isSuccess(decoded) ? decoded.success.capabilities : [];
}
export type SettingsField = {
  readonly key: string;
  readonly label: string;
  readonly choices?: readonly {
    readonly label: string;
    readonly value: string | number | boolean | null;
  }[];
  readonly hostChoices?: boolean;
  readonly text?: boolean;
  readonly nullable?: boolean;
};
const bool = [
  { label: mSource(msg("On")), value: true },
  { label: mSource(msg("Off")), value: false },
] as const;
export const SETTING_FORMS = [
  {
    id: "agent-host-settings",
    label: mSource(msg("Host tools and incoming messages")),
    agent: true,
    read: "settings.agent-host-settings.settings",
    update: "settings.agent-host-settings.update",
    fields: [
      { key: "computerUse", label: mSource(msg("Computer use")), choices: bool },
      { key: "allowAutomation", label: mSource(msg("Local automation")), choices: bool },
      {
        key: "busyMessageMode",
        label: mSource(msg("Messages while busy")),
        choices: [
          { label: mSource(msg("Follow host default")), value: null },
          { label: mSource(msg("Queue")), value: "queue" },
          { label: mSource(msg("Steer current work")), value: "steer" },
        ],
      },
    ],
  },
  {
    id: "agent-fast-mode",
    label: mSource(msg("Fast mode")),
    agent: true,
    read: "settings.agent-fast-mode.settings",
    update: "settings.agent-fast-mode.update",
    fields: [{ key: "fastMode", label: mSource(msg("Faster replies")), choices: bool }],
  },
  {
    id: "agent-task-limit",
    label: mSource(msg("Concurrent tasks")),
    agent: true,
    read: "settings.agent-task-limit.settings",
    update: "settings.agent-task-limit.update",
    fields: [
      {
        key: "taskLimit",
        label: mSource(msg("Tasks at once")),
        choices: [
          { label: mSource(msg("Host default")), value: null },
          ...[1, 2, 3, 4].map((value) => ({ label: String(value), value })),
        ],
      },
    ],
  },
  {
    id: "agent-new-chat",
    label: mSource(msg("Automatic new chats")),
    agent: true,
    read: "settings.agent-new-chat.settings",
    update: "settings.agent-new-chat.update",
    fields: [
      {
        key: "allowNewChat",
        label: mSource(msg("Let this bot start new chats")),
        choices: bool,
      },
    ],
  },
  {
    id: "agent-plan-card",
    label: mSource(msg("Plan before long work")),
    agent: true,
    read: "settings.agent-plan-card.settings",
    update: "settings.agent-plan-card.update",
    fields: [
      {
        key: "quickAcknowledgement",
        label: mSource(msg("Show a plan before starting")),
        choices: bool,
      },
    ],
  },
  {
    id: "agent-memory-limit",
    label: mSource(msg("Memory capacity")),
    agent: false,
    read: "settings.agent-memory-limit.settings",
    update: "settings.agent-memory-limit.update",
    fields: [{ key: "limit", label: mSource(msg("Memories per agent")), hostChoices: true }],
  },
  {
    id: "memory-review",
    label: mSource(msg("Background memory review")),
    agent: false,
    read: "settings.memory-review.settings",
    update: "settings.memory-review.update",
    fields: [
      {
        key: "interval",
        label: mSource(msg("Completed turns between reviews (0 turns it off)")),
        hostChoices: true,
      },
    ],
  },
  {
    id: "prompt-cache-ttl",
    label: mSource(msg("Prompt cache")),
    agent: false,
    read: "settings.prompt-cache-ttl.settings",
    update: "settings.prompt-cache-ttl.update",
    fields: [
      {
        key: "ttl",
        label: mSource(msg("Keep prompts cached for")),
        choices: [
          { label: mSource(msg("5 minutes")), value: "5m" },
          { label: mSource(msg("1 hour")), value: "1h" },
        ],
      },
    ],
  },
  {
    id: "host-timezone",
    label: mSource(msg("Default routine timezone")),
    agent: false,
    read: "settings.host-timezone.settings",
    update: "settings.host-timezone.update",
    fields: [
      {
        key: "timezone",
        label: mSource(msg("Timezone (blank follows this machine)")),
        text: true,
        nullable: true,
      },
    ],
  },
] as const satisfies readonly {
  readonly id: string;
  readonly label: string;
  readonly agent: boolean;
  readonly read: OpenbotSettingsRequest["operation"];
  readonly update: OpenbotSettingsRequest["operation"];
  readonly fields: readonly SettingsField[];
}[];
export function settingRecord(value: unknown): Record<string, Schema.Json> {
  const decoded = decodeSettingRecordResult(value);
  return Result.isSuccess(decoded) ? decoded.success : {};
}
export function settingOptions(
  field: SettingsField,
  result: unknown,
): readonly { readonly label: string; readonly value: Schema.Json }[] {
  if (field.choices) return field.choices;
  const choices = settingRecord(result).choices;
  return field.hostChoices && Array.isArray(choices)
    ? choices
        .filter((value) => typeof value === "number")
        .map((value) => ({ label: String(value), value }))
    : [];
}

export { settingsAdvanced, type SettingControl, type SettingSection };

const FIRST_READS = new Set([
  "read",
  "refresh",
  "list",
  "disk",
  "models",
  "catalog",
  "options",
  "local-list",
]);
/** The control that reads a section's saved values, run when the section opens. */
export function settingSectionRead(section: SettingSection): SettingControl | undefined {
  return section.controls.find(
    (control) => control.request && settingIsRead(control.request) && FIRST_READS.has(control.id),
  );
}

/** Splits a section's controls so that buttons in a row can share a line. */
export function settingControlGroups(controls: readonly SettingControl[]) {
  const groups: SettingControl[][] = [];
  for (const control of controls) {
    const previous = groups.at(-1);
    if (control.kind === "button" && previous?.[0]?.kind === "button") previous.push(control);
    else groups.push([control]);
  }
  return groups;
}

export function invalidateSettingGroup(
  values: Readonly<Record<string, Schema.Json>>,
  operation: OpenbotSettingsRequest["operation"],
): Readonly<Record<string, Schema.Json>> {
  const group = operation.split(".")[1];
  return Object.fromEntries(
    Object.entries(values).filter(
      ([key]) =>
        !key.startsWith(`settings.${group}.`) &&
        !key.startsWith(`parameters:settings.${group}.`) &&
        key !== `latest:${group}` &&
        key !== `latest-parameters:${group}`,
    ),
  );
}
