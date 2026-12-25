import { useMemo, useState, type ReactNode } from "react";
import { Pressable } from "react-native";
import { AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import {
  knownTimeZones,
  matchTimeZones,
  timeZoneLabel,
} from "../bots/upstream/openbot-mobile/servers/time-zones";
import { Muted } from "./BotFormParts";
import { SettingsSection } from "./components/SettingsSection";
import { T, useGT } from "gt-react-native";

const matchLimit = 50;

/** Time zones to pick from, with a search. `null` is the automatic choice, when there is one. */
export function TimeZoneList({
  value,
  automatic,
  disabled = false,
  before,
  footer,
  onChoose,
}: {
  value: string | null;
  automatic?: string;
  disabled?: boolean;
  before?: ReactNode;
  footer?: string;
  onChoose: (zone: string | null) => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const zones = useMemo(() => knownTimeZones(), []);
  const phoneZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const suggestions = [
    ...new Set([value, phoneZone, "UTC"].filter((zone): zone is string => !!zone)),
  ];
  const matches = search.trim() ? matchTimeZones(zones, search, matchLimit) : null;
  const row = (zone: string | null, label: string, description?: string) => (
    <Pressable
      key={zone ?? "automatic"}
      accessibilityRole="button"
      accessibilityState={{ selected: value === zone, disabled }}
      disabled={disabled}
      onPress={() => onChoose(zone)}
      className="active:bg-subtle"
    >
      <ListRowLayout
        label={label}
        description={description}
        accessory={value === zone ? <SymbolView name="checkmark" size={16} /> : undefined}
      />
    </Pressable>
  );
  return (
    <ScreenScrollView
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-3 px-5 py-4"
    >
      <AppTextInput
        accessibilityLabel={gt`Search time zones`}
        placeholder={gt`Search time zones`}
        value={search}
        onChangeText={setSearch}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        className="min-h-11 rounded-xl bg-grouped-card px-4"
      />
      {before}
      {matches?.length === 0 ? (
        <Muted>
          <T>No matching time zones.</T>
        </Muted>
      ) : (
        <SettingsSection {...(matches === null && footer ? { footer } : {})}>
          {matches === null && automatic !== undefined && row(null, gt`Automatic`, automatic)}
          {(matches ?? suggestions).map((zone) =>
            row(
              zone,
              timeZoneLabel(zone),
              matches === null && zone === phoneZone ? gt`This phone` : undefined,
            ),
          )}
        </SettingsSection>
      )}
      {matches?.length === matchLimit && (
        <Muted>
          <T>Narrow your search to see more.</T>
        </Muted>
      )}
    </ScreenScrollView>
  );
}

export function TimeZoneRow({
  value,
  disabled = false,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (zone: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow
        label={gt`Time zone`}
        detail={timeZoneLabel(value)}
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      {open && (
        <Sheet title={gt`Time zone`} onClose={() => setOpen(false)}>
          <TimeZoneList
            value={value}
            onChoose={(zone) => {
              if (zone) onChange(zone);
              setOpen(false);
            }}
          />
        </Sheet>
      )}
    </>
  );
}
