import DateTimePicker from "@expo/ui/community/datetime-picker";
import {
  weekdayName,
  type ChannelSchedule,
  type ChannelScheduleDraft,
} from "@t3tools/client-runtime/openbot/presentation";
import { useState } from "react";
import { Keyboard, Platform, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowPressable } from "../../components/ui/RowPressable";
import { FormField } from "./BotFormParts";
import { BotMenuRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { TimeZoneRow } from "./TimeZoneList";
import { useGT } from "gt-react-native";

const weekdays = [1, 2, 3, 4, 5, 6, 0];
const monthDays = Array.from({ length: 31 }, (_, index) => String(index + 1));
const minutes = Array.from({ length: 12 }, (_, index) => String(index * 5));

function clockDate(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return new Date(2024, 0, 1, hour ?? 9, minute ?? 0);
}

/** When a routine runs. A schedule only the computer can edit keeps its value and shows `preserved`. */
export function BotScheduleFields({
  draft,
  preserved,
  timezone,
  disabled,
  onChange,
  onTimezoneChange,
}: {
  draft: ChannelScheduleDraft;
  preserved: string | null;
  timezone: string;
  disabled: boolean;
  onChange: (draft: ChannelScheduleDraft) => void;
  onTimezoneChange: (timezone: string) => void;
}) {
  const gt = useGT();
  const [pickingTime, setPickingTime] = useState(false);
  const kinds: { id: ChannelSchedule["kind"]; name: string }[] = [
    { id: "hourly", name: gt`Every hour` },
    { id: "daily", name: gt`Every day` },
    { id: "weekdays", name: gt`Weekdays` },
    { id: "weekly", name: gt`Every week` },
    { id: "monthly", name: gt`Every month` },
    { id: "interval", name: gt`Every few hours or days` },
    { id: "custom", name: gt`Custom (cron)` },
  ];
  const hasTime =
    preserved === null && ["daily", "weekdays", "weekly", "monthly"].includes(draft.kind);
  return (
    <>
      <SettingsSection>
        <BotMenuRow
          label={gt`Repeats`}
          value={preserved === null ? draft.kind : null}
          {...(preserved === null ? {} : { detail: preserved })}
          options={kinds}
          disabled={disabled}
          onChange={(id) => {
            const kind = kinds.find((option) => option.id === id)?.id;
            if (!kind) return;
            onChange({
              ...draft,
              kind,
              expression: draft.expression || "0 9 * * *",
              anchorAt: draft.anchorAt || new Date().toISOString(),
            });
          }}
        />
        {preserved === null && draft.kind === "hourly" && (
          <BotMenuRow
            label={gt`Minutes past the hour`}
            value={draft.minute}
            options={[...new Set([...minutes, draft.minute])]
              .sort((a, b) => Number(a) - Number(b))
              .map((minute) => ({ id: minute, name: `:${minute.padStart(2, "0")}` }))}
            disabled={disabled}
            onChange={(minute) => onChange({ ...draft, minute })}
          />
        )}
        {preserved === null && draft.kind === "weekly" && (
          <BotMenuRow
            label={gt`Day`}
            value={draft.weekday}
            options={weekdays.map((day) => ({ id: String(day), name: weekdayName(day) }))}
            disabled={disabled}
            onChange={(weekday) => onChange({ ...draft, weekday })}
          />
        )}
        {preserved === null && draft.kind === "monthly" && (
          <BotMenuRow
            label={gt`Day of the month`}
            value={draft.day}
            options={monthDays.map((day) => ({ id: day, name: day }))}
            disabled={disabled}
            onChange={(day) => onChange({ ...draft, day })}
          />
        )}
        {preserved === null && draft.kind === "interval" && (
          <BotMenuRow
            label={gt`Unit`}
            value={draft.unit}
            options={[
              { id: "minutes", name: gt`Minutes` },
              { id: "hours", name: gt`Hours` },
              { id: "days", name: gt`Days` },
            ]}
            disabled={disabled}
            onChange={(unit) =>
              onChange({
                ...draft,
                unit: unit === "minutes" || unit === "days" ? unit : "hours",
              })
            }
          />
        )}
        {hasTime && (
          <RowPressable
            accessibilityRole="button"
            accessibilityLabel={gt`Time`}
            accessibilityState={{ expanded: pickingTime, disabled }}
            disabled={disabled}
            onPress={() => {
              Keyboard.dismiss();
              setPickingTime((open) => !open);
            }}
            className="bg-grouped-card"
          >
            <ListRowLayout
              label={gt`Time`}
              disabled={disabled}
              detail={clockDate(draft.time).toLocaleTimeString(undefined, {
                hour: "numeric",
                minute: "2-digit",
              })}
              accessory={
                <SymbolView
                  name="chevron.up.chevron.down"
                  size={14}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                  weight="semibold"
                />
              }
            />
          </RowPressable>
        )}
        {hasTime && pickingTime && !disabled && (
          <View className="items-center">
            <DateTimePicker
              // Its own width: stretched it draws off-center, and unset it is cut off.
              style={{ width: 320, height: 216 }}
              value={clockDate(draft.time)}
              mode="time"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              onDismiss={() => setPickingTime(false)}
              onValueChange={(_, picked) => {
                if (Platform.OS === "android") setPickingTime(false);
                onChange({
                  ...draft,
                  time: `${String(picked.getHours()).padStart(2, "0")}:${String(picked.getMinutes()).padStart(2, "0")}`,
                });
              }}
            />
          </View>
        )}
        <TimeZoneRow value={timezone} disabled={disabled} onChange={onTimezoneChange} />
      </SettingsSection>
      {preserved === null && draft.kind === "interval" && (
        <FormField
          label={gt`Repeat every`}
          value={draft.amount}
          onChangeText={(amount) => onChange({ ...draft, amount })}
          keyboardType="number-pad"
          maxLength={6}
          editable={!disabled}
        />
      )}
      {preserved === null && draft.kind === "custom" && (
        <FormField
          label={gt`Cron expression`}
          hint={gt`Minute, hour, day, month and weekday. For example, 0 9 * * 1 is Mondays at 9:00.`}
          value={draft.expression}
          onChangeText={(expression) => onChange({ ...draft, expression })}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={255}
          editable={!disabled}
        />
      )}
    </>
  );
}
