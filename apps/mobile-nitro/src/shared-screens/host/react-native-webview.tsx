import { type ReactNode, type Ref, useImperativeHandle, useRef, useState } from "react";

import { type RunScript, WebView as NitroWebView } from "../../ui/WebView.tsx";
import { useFlatStyle, View } from "./react-native/View.tsx";
import type { StyleInput } from "./style.ts";

export interface WebViewMessageEvent {
  readonly nativeEvent: { readonly data: string };
}

export interface WebViewProps {
  readonly source: { readonly html: string } | { readonly uri: string };
  readonly ref?: Ref<WebView>;
  readonly style?: StyleInput;
  readonly accessibilityLabel?: string;
  readonly javaScriptEnabled?: boolean;
  readonly scrollEnabled?: boolean;
  readonly mediaPlaybackRequiresUserAction?: boolean;
  readonly injectedJavaScriptBeforeContentLoaded?: string;
  readonly onMessage?: (event: WebViewMessageEvent) => void;
  readonly onError?: () => void;
  readonly onLoadEnd?: () => void;
  readonly onContentProcessDidTerminate?: () => void;
  // The native view already keeps the top frame on `source`.
  readonly originWhitelist?: ReadonlyArray<string>;
  readonly onShouldStartLoadWithRequest?: (request: { readonly url: string }) => boolean;
  readonly children?: ReactNode;
}

export interface WebView<_Props = object> {
  injectJavaScript(source: string): void;
}

/** A claim link moves on to pages in the folder it sits in, as the computer and browser views do. */
function allowedURLs(uri: string): string[] {
  const folder = uri.replace(/\/claim(?=[?#]|$).*/, "/*");
  return folder === uri ? [uri] : [uri, folder];
}

export function WebView(props: WebViewProps) {
  const flat = useFlatStyle(undefined, props.style ?? { flex: 1 });
  const run = useRef<RunScript | null>(null);
  // Fixed at mount: a new page mounts a new view.
  const [source] = useState(() => props.source);
  useImperativeHandle(
    props.ref,
    () => ({ injectJavaScript: (script: string) => run.current?.(script) }),
    [],
  );
  return (
    <View
      style={flat}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel, accessible: false })}
    >
      <NitroWebView
        key={"html" in props.source ? props.source.html : props.source.uri}
        layout={{ flex: 1 }}
        source={"html" in props.source ? { html: props.source.html } : { url: props.source.uri }}
        allowedURLs={"uri" in source ? allowedURLs(source.uri) : ["about:blank"]}
        ephemeral
        javaScriptEnabled={props.javaScriptEnabled ?? true}
        scrollEnabled={props.scrollEnabled ?? true}
        mediaPlaybackRequiresUserAction={props.mediaPlaybackRequiresUserAction ?? true}
        injectedScript={props.injectedJavaScriptBeforeContentLoaded ?? ""}
        onMessage={(data) => props.onMessage?.({ nativeEvent: { data } })}
        onLoadError={() => props.onError?.()}
        onLoadEnd={() => props.onLoadEnd?.()}
        onTerminate={() => props.onContentProcessDidTerminate?.()}
        onAttach={(_post, script) => {
          run.current = script;
          return () => {
            run.current = null;
          };
        }}
      />
    </View>
  );
}
