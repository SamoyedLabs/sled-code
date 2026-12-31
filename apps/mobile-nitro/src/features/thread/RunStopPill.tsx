import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, part, plural } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { orchestrationEnvironment } from "../../state/orchestration.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirm, showAlert } from "../../ui/uikit.ts";

async function forceStop(threadRef: ScopedThreadRef, runId: RunId) {
  const confirmed = await confirm({
    title: mNow(msg("Force stop the agent?")),
    message: mNow(
      msg(
        "It has not answered Stop. Force stop ends the turn and kills the agent's processes, unless other working threads share them.",
      ),
    ),
    confirmText: mNow(msg("Force stop")),
    destructive: true,
  });
  if (!confirmed) return;
  // The run that ignored Stop, so a confirmation left open cannot hit a newer run.
  const result = await runAtomCommand(
    appAtomRegistry,
    orchestrationEnvironment.forceStopThread,
    { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId, runId } },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    if (!isAtomCommandInterrupted(result)) {
      void showAlert(mNow(msg("Could not force stop the agent")), "");
    }
    return;
  }
  if (result.value.outcome === "releasing") {
    void showAlert(mNow(msg("Turn stopped; the agent is still shutting down")), "");
  }
  if (result.value.outcome === "shared") {
    const others = result.value.sharedWithThreadIds.length;
    void showAlert(
      mNow(msg("Turn stopped; the agent process kept running")),
      mNow(
        msg`${plural(
          { count: others },
          {
            "=0": "It is shared with other working threads. Stop those to free it.",
            one: part`It is shared with ${{ count: others }} working thread. Stop that thread to free it.`,
            other: part`It is shared with ${{ count: others }} working threads. Stop those to free it.`,
          },
        )}`,
      ),
    );
  }
}

/** apps/mobile's Stop status: the agent is winding down, or ignored Stop and can be force stopped. */
export function RunStopPill(props: {
  readonly threadRef: ScopedThreadRef;
  readonly hasBackgroundWork: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { environmentId } = props.threadRef;
  const stop = useAtomValue(environmentThreadDetails.runStopAtom(props.threadRef));
  const permitted = useAtomValue(
    orchestrationEnvironment.forceStopThread.permissionAtom(environmentId),
  );
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.threadForceStop === true,
  );
  const [forcing, setForcing] = useState(false);
  // A background Stop matters only while that work is still pending.
  if (stop === null || (stop.background && !props.hasBackgroundWork)) return null;
  const unresponsive = stop.state === "unresponsive";
  return (
    <View layout={{ alignItems: "center" }}>
      <GlassSurface
        cornerRadius={22}
        interactive={false}
        layout={{
          height: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 14,
          paddingRight: 14,
        }}
      >
        {unresponsive ? null : <ActivityIndicator />}
        <Text fontSize={12} fontWeight="medium" color={theme.foreground}>
          {unresponsive ? m(msg("Not responding to Stop")) : m(msg("Stopping…"))}
        </Text>
        {unresponsive && permitted && supported ? (
          <Pressable
            disabled={forcing}
            onPress={() => {
              setForcing(true);
              void forceStop(props.threadRef, stop.runId).finally(() => setForcing(false));
            }}
            layout={{ height: 44, justifyContent: "center", paddingLeft: 6 }}
            accessibility={{ label: m(msg("Force stop the agent")), disabled: forcing }}
          >
            <Text fontSize={12} fontWeight="medium" color={theme.danger}>
              {forcing ? m(msg("Force stopping...")) : m(msg("Force stop"))}
            </Text>
          </Pressable>
        ) : null}
      </GlassSurface>
    </View>
  );
}
