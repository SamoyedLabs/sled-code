import type { ConnectedAppIcon as AppIcon } from "@t3tools/contracts";
import { Image, Text, View } from "nitro-ui-renderer";
import type { ReactNode } from "react";

import { GROUPED_ROW_LAYOUT } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { imageLoaderFor, svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";

const ICON_PIXELS = 120;

export function ConnectedAppIcon({ icon }: { readonly icon: AppIcon | null }) {
  const theme = useTheme();
  const url = theme.appearance === "dark" ? (icon?.darkUrl ?? icon?.url) : icon?.url;
  return (
    <View
      layout={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
      style={{ background: theme.subtle, cornerRadius: 10, cornerCurve: "continuous" }}
    >
      {url === undefined ? (
        <Icon name="square.grid.2x2" size={18} color={theme.icon} />
      ) : (
        <Image
          image={/\.svg$/iu.test(url) ? svgImageLoaderFor(url, ICON_PIXELS) : imageLoaderFor(url)}
          resizeMode="contain"
          layout={{ width: 22, height: 22 }}
        />
      )}
    </View>
  );
}

/** An app with its icon, for the user's own apps and the ones to add. */
export function ConnectedAppRow(props: {
  readonly icon: AppIcon | null;
  readonly name: string;
  readonly detail: string;
  readonly warning?: boolean;
  readonly trailing?: ReactNode;
  readonly onPress?: (() => void) | undefined;
}) {
  const theme = useTheme();
  const size = useTextRoles();
  const content = (
    <View layout={GROUPED_ROW_LAYOUT}>
      <ConnectedAppIcon icon={props.icon} />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text
          iosRenderer="core-text"
          fontSize={size("body")}
          color={theme.foreground}
          numberOfLines={1}
        >
          {props.name}
        </Text>
        <Text
          fontSize={size("footnote")}
          color={props.warning === true ? theme.warning : theme.muted}
          numberOfLines={2}
        >
          {props.detail}
        </Text>
      </View>
      {props.trailing}
    </View>
  );
  return props.onPress === undefined ? (
    content
  ) : (
    <Pressable onPress={props.onPress} accessibility={{ label: props.name, value: props.detail }}>
      {content}
    </Pressable>
  );
}
