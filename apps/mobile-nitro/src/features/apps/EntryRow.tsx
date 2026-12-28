import type { SavedLogin } from "@t3tools/client-runtime/saved-logins";
import type { ConnectedAppIcon as AppIcon } from "@t3tools/contracts";
import { Image, Text, View } from "nitro-ui-renderer";
import type { ReactNode } from "react";

import { GROUPED_ROW_LAYOUT } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { imageLoaderFor, svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";

const ICON_PIXELS = 160;
const TILE = 40;
const LARGE_TILE = 72;

function Tile(props: { readonly large?: boolean; readonly children: ReactNode }) {
  const theme = useTheme();
  const size = props.large === true ? LARGE_TILE : TILE;
  return (
    <View
      layout={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      style={{
        background: theme.subtle,
        cornerRadius: Math.round(size * 0.26),
        cornerCurve: "continuous",
      }}
    >
      {props.children}
    </View>
  );
}

export function ConnectedAppIcon(props: {
  readonly icon: AppIcon | null;
  readonly large?: boolean;
}) {
  const { icon, large = false } = props;
  const theme = useTheme();
  const url = theme.appearance === "dark" ? (icon?.darkUrl ?? icon?.url) : icon?.url;
  const size = large ? 40 : 24;
  return (
    <Tile large={large}>
      {url === undefined ? (
        <Icon name="square.grid.2x2" size={large ? 32 : 20} color={theme.icon} />
      ) : (
        <Image
          image={/\.svg$/iu.test(url) ? svgImageLoaderFor(url, ICON_PIXELS) : imageLoaderFor(url)}
          resizeMode="contain"
          layout={{ width: size, height: size }}
        />
      )}
    </Tile>
  );
}

const LOGIN_ICONS = {
  apiKey: "key",
  card: "creditcard",
  contact: "person",
  login: "globe",
} as const;

/** No icon is fetched from a login's site: that would tell others which sites the user has. */
export function SavedLoginIcon({ login }: { readonly login: SavedLogin }) {
  const theme = useTheme();
  const letter =
    login.kind === "login" ? /[\p{L}\p{N}]/u.exec(login.title)?.[0]?.toUpperCase() : undefined;
  return (
    <Tile>
      {letter === undefined ? (
        <Icon name={LOGIN_ICONS[login.kind]} size={20} color={theme.icon} />
      ) : (
        <Text fontSize={18} fontWeight="semibold" color={theme.muted}>
          {letter}
        </Text>
      )}
    </Tile>
  );
}

/** An app or a login: its icon, its name and one line about it. */
export function EntryRow(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly warning?: boolean;
  readonly trailing?: ReactNode;
  readonly onPress?: (() => void) | undefined;
}) {
  const theme = useTheme();
  const size = useTextRoles();
  const content = (
    <View layout={GROUPED_ROW_LAYOUT}>
      {props.icon}
      <View layout={{ flex: 1, gap: 2 }}>
        <Text
          iosRenderer="core-text"
          fontSize={size("body")}
          color={theme.foreground}
          numberOfLines={1}
        >
          {props.title}
        </Text>
        <Text
          iosRenderer="core-text"
          fontSize={size("footnote")}
          color={props.warning === true ? theme.warning : theme.muted}
          numberOfLines={1}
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
    <Pressable onPress={props.onPress} accessibility={{ label: props.title, value: props.detail }}>
      {content}
    </Pressable>
  );
}
