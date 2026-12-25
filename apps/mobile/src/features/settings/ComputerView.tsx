import { useRef, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { FormField, Problem } from "./BotFormParts";
import { computerInputScript } from "./computerInputScript";
import { AppText as Text } from "../../components/ui/AppText";
import { T, useGT } from "gt-react-native";
export function ComputerView({ id, url }: { id: string; url: string }) {
  const gt = useGT();
  const [state, setState] = useState("connecting");
  const [text, setText] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [mode, setMode] = useState<"pointAndDrag" | "mouseRelative">("pointAndDrag");
  const viewer = useRef<WebView<object>>(null);
  const send = (command: Parameters<typeof computerInputScript>[1]) => {
    const target = viewer.current;
    if (!target) return;
    try {
      target.injectJavaScript(computerInputScript(id, command));
    } catch {
      setInputError(gt`This input could not be sent.`);
    }
  };
  const target = new URL(url);
  const base = target.pathname.replace(/\/claim$/, "/");
  const connected = state === "connected";
  return (
    <View className="gap-3">
      <Problem>
        {inputError ??
          (state === "error" ? gt`The screen could not be shown. Stop and try again.` : null)}
      </Problem>
      <View className="h-[480px] overflow-hidden rounded-2xl bg-grouped-card">
        <WebView
          ref={viewer}
          source={{ uri: url }}
          originWhitelist={[target.origin]}
          javaScriptEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={(request) =>
            navigationAllowed(request.url, target.origin, base)
          }
          injectedJavaScriptBeforeContentLoaded={`window.addEventListener('message',e=>{if(e.source===window&&e.origin===location.origin)window.ReactNativeWebView.postMessage(JSON.stringify(e.data))});true;`}
          onMessage={(event) => {
            const next = parseState(event.nativeEvent.data, id);
            if (next) {
              setState(next);
              if (next === "connected") send({ kind: "mode", mode });
            }
            const reply = parseInputReply(event.nativeEvent.data, id);
            if (reply) {
              setInputError(
                reply.ok ? null : gt`Computer input is unavailable. Reconnect the viewer.`,
              );
              if (reply.ok && (reply.kind === "text" || reply.kind === "keys")) setText("");
            }
          }}
          onError={() => setState("error")}
        />
        {state === "connecting" && (
          <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
            <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
              <T>Connecting…</T>
            </Text>
          </View>
        )}
      </View>
      <SegmentedControl
        options={[
          { value: "pointAndDrag", label: gt`Tap` },
          { value: "mouseRelative", label: gt`Trackpad` },
        ]}
        selected={mode}
        onSelect={(next) => {
          setMode(next);
          if (connected) send({ kind: "mode", mode: next });
        }}
      />
      <FormField
        label={gt`Type on the computer`}
        hint={gt`Tap a text box on the screen above first.`}
        value={text}
        onChangeText={setText}
        maxLength={64}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="send"
        onSubmitEditing={() => {
          if (connected && text) send({ kind: "text", text });
        }}
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          tone="primary"
          label={gt`Send text`}
          disabled={!connected || !text}
          onPress={() => send({ kind: "text", text })}
        />
        <Button
          size="compact"
          label={gt`Type keys`}
          accessibilityHint={gt`Presses each key instead of pasting. Letters, numbers and spaces only.`}
          disabled={!connected || !/^[a-zA-Z0-9 ]{1,64}$/u.test(text)}
          onPress={() => send({ kind: "keys", text })}
        />
        <Button
          size="compact"
          label={gt`Return`}
          disabled={!connected}
          onPress={() => send({ kind: "key", key: "Enter" })}
        />
        <Button
          size="compact"
          label={gt`Delete`}
          accessibilityLabel={gt`Backspace`}
          disabled={!connected}
          onPress={() => send({ kind: "key", key: "Backspace" })}
        />
      </View>
    </View>
  );
}

function parseInputReply(text: string, id: string) {
  try {
    const value: unknown = JSON.parse(text);
    if (
      typeof value === "object" &&
      value !== null &&
      "source" in value &&
      value.source === "sled-computer-input" &&
      "sessionId" in value &&
      value.sessionId === id &&
      "ok" in value &&
      typeof value.ok === "boolean" &&
      "kind" in value &&
      typeof value.kind === "string"
    )
      return { ok: value.ok, kind: value.kind };
  } catch {}
  return null;
}

function navigationAllowed(value: string, origin: string, base: string) {
  try {
    const next = new URL(value);
    return next.origin === origin && next.pathname.startsWith(base);
  } catch {
    return false;
  }
}
function parseState(text: string, id: string): string | null {
  try {
    const value = JSON.parse(text);
    if (
      value !== null &&
      typeof value === "object" &&
      value.source === "openbot-moonlight" &&
      value.type === "viewer-state" &&
      value.sessionId === id &&
      ["connecting", "connected", "error"].includes(value.state)
    )
      return value.state;
    return null;
  } catch {
    return null;
  }
}
