import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { validatePersonalRelay } from "@t3tools/shared/sledConnect";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Application, Text, TextInput, View } from "nitro-ui-renderer";

import { CLERK_PUBLISHABLE_KEY, RELAY_URL, savePersonalRelayUrl } from "../../cloud/config.ts";
import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { platformFetch } from "../../platform/globals.ts";
import { copyText } from "../../platform/native.ts";
import { cloudAccountAtom } from "../../state/cloud.ts";
import { environmentCatalog } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

/** apps/mobile's PersonalRelaySettings: the relay this device reaches Sled Connect through. */
export function PersonalRelaySettings() {
  const theme = useTheme();
  const m = useMessages();
  const userId = useAtomValue(cloudAccountAtom)?.userId ?? null;
  const [address, setAddress] = useState(RELAY_URL);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const save = async () => {
    setError(null);
    setPending(true);
    try {
      const url = await validatePersonalRelay(address, CLERK_PUBLISHABLE_KEY, platformFetch);
      if (url !== RELAY_URL) {
        const removed = await runAtomCommand(
          appAtomRegistry,
          environmentCatalog.removeRelayEnvironments,
          undefined,
          { reportFailure: false },
        );
        if (removed._tag !== "Success") {
          setError(mNow(msg("Could not disconnect the previous relay. Try again.")));
          setPending(false);
          return;
        }
      }
      savePersonalRelayUrl(url);
      Application.reloadRuntime();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : mNow(msg("Could not save the relay.")));
      setPending(false);
    }
  };

  const disabled = pending || address.trim() === "";
  return (
    <View layout={{ gap: 12, paddingLeft: 24, paddingRight: 24, paddingTop: 16 }}>
      <Text fontSize={16} color={theme.clerkForeground}>
        {m(msg("Your Sled Connect relay"))}
      </Text>
      <TextInput
        defaultValue={RELAY_URL}
        placeholder="https://connect.example.com"
        onTextChanged={(change) => setAddress(change.text)}
        layout={{ height: 48, paddingLeft: 12, paddingRight: 12 }}
        style={{ cornerRadius: 8, background: theme.clerkBorder }}
      />
      {userId === null ? null : (
        <Pressable onPress={() => copyText(userId)}>
          <Text fontSize={14} color={theme.clerkForegroundMuted} numberOfLines={0}>
            {`${m(msg("Your Sled user ID:"))} ${userId}`}
          </Text>
        </Pressable>
      )}
      <Text fontSize={14} color={theme.clerkForegroundMuted} numberOfLines={0}>
        {m(
          msg(
            "Changing relays reconnects this app. Background push notifications are not available yet.",
          ),
        )}
      </Text>
      {error === null ? null : (
        <Text fontSize={14} color={theme.danger} numberOfLines={0}>
          {error}
        </Text>
      )}
      <Pressable
        onPress={() => {
          if (!disabled) void save();
        }}
        layout={{ minHeight: 44, justifyContent: "center" }}
        style={{ opacity: disabled ? 0.5 : 1 }}
      >
        <Text fontSize={16} fontWeight="semibold" color={theme.clerkForeground}>
          {pending ? m(msg("Checking relay…")) : m(msg("Save and reconnect"))}
        </Text>
      </Pressable>
    </View>
  );
}
