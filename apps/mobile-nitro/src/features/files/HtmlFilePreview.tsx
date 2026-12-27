import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";
import { WebView } from "../../ui/WebView.tsx";
import { PageMessage } from "../forge/ForgeUI.tsx";
import { usePinnedUrl } from "./usePinnedUrl.ts";

/** apps/mobile's WorkspaceFileWebPreview: an HTML file rendered from its signed URL. */
export function HtmlFilePreview(props: { readonly url: string | null }) {
  const theme = useTheme();
  const m = useMessages();
  const { url, repin } = usePinnedUrl(props.url);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [generation, setGeneration] = useState(0);
  const reload = () => {
    repin();
    setFailed(false);
    setLoading(true);
    setGeneration((value) => value + 1);
  };

  if (failed) {
    return (
      <View layout={{ alignItems: "center", gap: 16 }}>
        <PageMessage
          icon="doc.richtext"
          title={m(msg("No preview for this file"))}
          detail={m(msg("The file could not be rendered."))}
        />
        <Button label={m(msg("Try again"))} tone="secondary" onPress={reload} />
      </View>
    );
  }

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      {url === null ? null : (
        <WebView
          key={generation}
          source={{ url }}
          opensLinksExternally
          onLoadEnd={() => setLoading(false)}
          onLoadError={() => setFailed(true)}
          onTerminate={reload}
          layout={{ flex: 1 }}
        />
      )}
      {loading ? (
        <View
          layout={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
          }}
          style={{ background: theme.screen }}
        >
          <ActivityIndicator />
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Loading file..."))}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
