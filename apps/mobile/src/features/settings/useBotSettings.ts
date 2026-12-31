import { useRef, useState } from "react";
import type * as Schema from "effect/Schema";
import {
  invalidateSettingGroup,
  settingIsRead,
  settingRequest,
  settingResult,
  type SettingsActions,
} from "@t3tools/client-runtime/openbot/settings";
import type { OpenbotSettingsRequest } from "@t3tools/contracts/openbot-settings";
import { useGT } from "gt-react-native";
export function useBotSettings(actions: SettingsActions) {
  const gt = useGT();
  const [results, setResults] = useState<Readonly<Record<string, Schema.Json>>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const lock = useRef(false);
  const run = async (
    operation: OpenbotSettingsRequest["operation"],
    parameters: Schema.Json,
  ): Promise<Schema.Json | null> => {
    const request = settingRequest(operation, parameters);
    if (!request || lock.current || !actions.can(request)) return null;
    lock.current = true;
    setBusy(true);
    setNotice(null);
    if (!settingIsRead(request))
      setResults((current) => invalidateSettingGroup(current, operation));
    return (async (): Promise<Schema.Json | null> => {
      const value = await actions.execute(request);
      const result = settingResult(operation, value);
      if (result === null && value !== null) throw new Error("Unexpected host result");
      const group = operation.split(".")[1];
      const parametersKey = `parameters:${operation}`;
      const latestKey = `latest:${group}`;
      const latestParametersKey = `latest-parameters:${group}`;
      setResults((current) => ({
        ...current,
        [operation]: result,
        [parametersKey]: parameters,
        [latestKey]: result,
        [latestParametersKey]: parameters,
      }));
      return result;
    })()
      .catch(() => {
        setNotice(
          settingIsRead(request)
            ? gt`This setting didn’t load.`
            : gt`The bot computer didn’t confirm this change. Try again.`,
        );
        return null;
      })
      .finally(() => {
        lock.current = false;
        setBusy(false);
      });
  };
  return { results, busy, notice, run };
}
