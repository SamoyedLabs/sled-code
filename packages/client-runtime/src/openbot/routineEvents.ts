// oxlint-disable effecttsgo/global-date -- Pure Intl formatting of fixed calendar days outside an Effect runtime.
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import {
  OpenbotEventRoutineInput,
  OpenbotRoutineTriggerInput,
  type OpenbotEventAdminRequest,
} from "@t3tools/contracts/openbotEvents";
import { OpenbotRoutineFlowCanvas } from "@t3tools/contracts/openbotRoutineFlows";
import { mSource, msg } from "gt-i18n";

const decodeInput = Schema.decodeUnknownResult(OpenbotEventRoutineInput);
const decodeCanvas = Schema.decodeUnknownResult(OpenbotRoutineFlowCanvas);
const decodeTrigger = Schema.decodeUnknownResult(OpenbotRoutineTriggerInput);
export const EVENT_ROUTINE_TEMPLATE = JSON.stringify(
  {
    name: "",
    instruction: "",
    active: true,
    timezone: "UTC",
    trigger: { kind: "webhook", eventType: null, filters: [] },
    limitPolicy: "wait",
    missedPolicy: "skip",
  },
  null,
  2,
);
export function eventRoutineRequest(
  text: string,
  owner: { kind: "agent" | "channel"; id: string },
): Extract<OpenbotEventAdminRequest, { operation: "events.save" }> | null {
  try {
    const result = decodeInput({ ...JSON.parse(text), owner }, { onExcessProperty: "error" });
    return Result.isSuccess(result) ? { operation: "events.save", ...result.success } : null;
  } catch {
    return null;
  }
}
export function eventRoutineDraft(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const {
    owner: _owner,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...input
  } = value as Record<string, unknown>;
  if (input.trigger && typeof input.trigger === "object") {
    const trigger = Object.fromEntries(
      Object.entries(input.trigger).filter(([key]) => key !== "url"),
    );
    input.trigger = trigger;
  }
  const draft = JSON.stringify(input, null, 2);
  return eventRoutineRequest(draft, { kind: "agent", id: "validation" }) ? draft : null;
}
export function routineFlowCanvas(value: unknown) {
  const result = decodeCanvas(value);
  return Result.isSuccess(result) ? result.success : null;
}
export function routineRows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((row): row is Record<string, unknown> => row !== null && typeof row === "object")
    : [];
}
type RoutineTrigger = typeof OpenbotRoutineTriggerInput.Type;
type RoutineSchedule = Extract<RoutineTrigger, { kind: "schedule" }>["schedule"];

// 2024-01-07 is a Sunday, and January has every day of the month.
const weekdayDate = (day: number) => new Date(Date.UTC(2024, 0, 7 + day));
const monthDate = (month: number) => new Date(Date.UTC(2024, month - 1, 1));
function clockText(time: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(`2024-01-01T${time}:00Z`));
}
export function weekdayName(day: number, locale?: string, weekday: "long" | "short" = "long") {
  return new Intl.DateTimeFormat(locale, { weekday, timeZone: "UTC" }).format(weekdayDate(day));
}
function everyText(amount: number, unit: "minutes" | "hours" | "days") {
  if (unit === "minutes")
    return amount === 1
      ? mSource(msg("Every minute"))
      : mSource(msg`Every ${{ amount: String(amount) }} minutes`);
  if (unit === "hours")
    return amount === 1
      ? mSource(msg("Every hour"))
      : mSource(msg`Every ${{ amount: String(amount) }} hours`);
  return amount === 1
    ? mSource(msg("Every day"))
    : mSource(msg`Every ${{ amount: String(amount) }} days`);
}
export function routineScheduleText(schedule: RoutineSchedule, locale?: string): string {
  switch (schedule.kind) {
    case "hourly":
      return schedule.minute === 0
        ? mSource(msg("Every hour"))
        : mSource(msg`Every hour at ${{ minute: `:${String(schedule.minute).padStart(2, "0")}` }}`);
    case "daily":
      return mSource(msg`Every day at ${{ time: clockText(schedule.time, locale) }}`);
    case "weekdays":
      return mSource(msg`Weekdays at ${{ time: clockText(schedule.time, locale) }}`);
    case "weekly":
      return mSource(
        msg`Every ${{ day: weekdayName(schedule.weekday, locale) }} at ${{ time: clockText(schedule.time, locale) }}`,
      );
    case "monthly":
      return mSource(
        msg`Every month on day ${{ day: String(schedule.day) }} at ${{ time: clockText(schedule.time, locale) }}`,
      );
    case "interval":
      return everyText(schedule.amount, schedule.unit);
    case "custom":
      return mSource(msg`Custom (${{ expression: schedule.expression }})`);
    case "once":
      return mSource(
        msg`Once on ${{
          date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
            new Date(`${schedule.date}T00:00:00Z`),
          ),
        }} at ${{ time: clockText(schedule.time, locale) }}`,
      );
    case "advanced": {
      const days =
        schedule.days.kind === "every-day"
          ? mSource(msg("Every day"))
          : schedule.days.kind === "days-of-week"
            ? schedule.days.days.map((day) => weekdayName(day, locale, "short")).join(", ")
            : mSource(msg`Days ${{ days: schedule.days.days.join(", ") }} of the month`);
      const time =
        schedule.time.kind === "at-time"
          ? mSource(msg`${{ days }} at ${{ time: clockText(schedule.time.time, locale) }}`)
          : `${days} · ${everyText(schedule.time.amount, schedule.time.unit)}`;
      if (schedule.months.length === 12) return time;
      const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
      return `${time} · ${schedule.months.map((value) => month.format(monthDate(value))).join(", ")}`;
    }
  }
}
export function routineTriggerDescription(value: unknown, locale?: string) {
  const result = decodeTrigger(
    value !== null && typeof value === "object" && "schedule" in value && !("kind" in value)
      ? { ...value, kind: "schedule" }
      : value,
  );
  if (!Result.isSuccess(result)) return mSource(msg("Custom trigger"));
  if (result.success.kind === "schedule")
    return routineScheduleText(result.success.schedule, locale);
  return result.success.eventType
    ? mSource(msg`When “${{ event: result.success.eventType }}” arrives`)
    : mSource(msg("When an event arrives"));
}
const isListedRoutine = Schema.is(
  Schema.Struct({ id: Schema.String, name: Schema.String, active: Schema.Boolean }),
);
/** The routines of one bot or group, with when each one runs in words. */
export function routineSummaries(value: unknown, locale?: string) {
  return Array.isArray(value)
    ? value.filter(isListedRoutine).map((row) => ({
        id: row.id,
        name: row.name || mSource(msg("Untitled routine")),
        active: row.active,
        when: routineTriggerDescription("trigger" in row ? row.trigger : null, locale),
      }))
    : null;
}
