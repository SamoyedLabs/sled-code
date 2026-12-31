import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { settingsCapabilities } from "@t3tools/client-runtime/openbot/settings";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";
import { View } from "react-native";
import { ListRow } from "../../components/ui/ListRow";
import { Sheet } from "../../components/ui/Sheet";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { selectionAsync } from "../bots/botFeedback";
import { timeZoneLabel } from "../bots/upstream/openbot-mobile/servers/time-zones";
import { Muted, Problem } from "./BotFormParts";
import { TimeZoneList } from "./TimeZoneList";
import { SettingsSection } from "./components/SettingsSection";
import { T, useGT } from "gt-react-native";

type Host = { environmentId: EnvironmentId; hostId: string };
const readRequest = { operation: "settings.host-timezone.settings", parameters: {} } as const;
const TimezoneSettings = Schema.Struct({
  timezone: Schema.NullOr(Schema.String),
  systemTimezone: Schema.String,
});
const readTimezone = Schema.decodeUnknownOption(TimezoneSettings);

export function BotHostTimezone(host: Host) {
  const gt = useGT();
  const { environmentId, hostId } = host;
  const [open, setOpen] = useState(false);
  const canRead = useAtomValue(
    openbot.settingsRead.permissionAtom(environmentId, { hostId, request: readRequest }),
  );
  const compatibility = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "compatibility.read" } },
    }),
  );
  const enabled = canRead && settingsCapabilities(compatibility.data).includes("host-timezone-v1");
  const query = useEnvironmentQuery(
    enabled
      ? openbot.readFromHost({ environmentId, input: { hostId, request: readRequest } })
      : null,
  );
  const decoded = readTimezone(query.data);
  if (!enabled) return null;
  const settings = decoded._tag === "Some" ? decoded.value : null;
  return (
    <SettingsSection>
      <ListRow
        label={gt`Time zone`}
        detail={
          settings?.timezone
            ? timeZoneLabel(settings.timezone)
            : settings
              ? gt`Automatic`
              : undefined
        }
        onPress={() => setOpen(true)}
      />
      {open && (
        <Sheet title={gt`Time zone`} onClose={() => setOpen(false)}>
          <TimezonePicker
            {...host}
            settings={settings}
            loadError={query.error}
            loading={query.isPending}
            refresh={query.refresh}
          />
        </Sheet>
      )}
    </SettingsSection>
  );
}

function TimezonePicker({
  environmentId,
  hostId,
  settings,
  loadError,
  loading,
  refresh,
}: Host & {
  settings: typeof TimezoneSettings.Type | null;
  loadError: string | null;
  loading: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const canWrite = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "settings.host-timezone.update", parameters: { timezone: null } },
    }),
  );
  const update = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const choose = async (timezone: string | null) => {
    if (saving.current || loading || !settings || !canWrite || timezone === settings.timezone)
      return;
    saving.current = true;
    setBusy(true);
    setError(null);
    void selectionAsync();
    await (async () => {
      const result = await update({
        environmentId,
        input: {
          hostId,
          request: { operation: "settings.host-timezone.update", parameters: { timezone } },
        },
      });
      if (result._tag === "Failure") setError(gt`The bot computer did not save the time zone.`);
      refresh();
    })().finally(() => {
      saving.current = false;
      setBusy(false);
    });
  };
  const problem = error || loadError;
  if (!settings)
    return (
      <View className="px-5 pt-20">
        {loadError ? (
          <Problem>{loadError}</Problem>
        ) : (
          <Muted>
            <T>Loading…</T>
          </Muted>
        )}
      </View>
    );
  return (
    <TimeZoneList
      value={settings.timezone}
      automatic={gt`Same as the computer: ${{ zone: timeZoneLabel(settings.systemTimezone) }}`}
      disabled={!canWrite || busy || loading}
      before={<Problem>{problem}</Problem>}
      footer={gt`Used when a bot sets up a routine without a time zone.`}
      onChoose={(zone) => void choose(zone)}
    />
  );
}
