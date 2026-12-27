import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { formatRelativeTimeSentence, openedAgo } from "@t3tools/client-runtime/relative-time";
import { desktopSetupCopy } from "@t3tools/client-runtime/remote-desktop/copy";
import type { EnvironmentId, ExecutionEnvironmentPlatformOs } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { Platform } from "nitro-ui-core";
import { Image, Text, View } from "nitro-ui-renderer";
import { useMemo } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { preferencesAtom } from "../../state/preferences.ts";
import {
  desktopCommands,
  desktopPreview,
  desktopStill,
  forgetDesktop,
} from "../../state/remoteDesktop.ts";
import { ContextMenu, type MenuEntry } from "../../ui/ContextMenu.tsx";
import { GroupedRow } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { SettingsPage } from "./controls.tsx";

interface Computer {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly os: ExecutionEnvironmentPlatformOs | undefined;
  readonly online: boolean;
  /** When it was last on this screen. */
  readonly opened: string | undefined;
}

// One opened before stays listed while it is offline, when the grant can't be read.
const computersAtom = Atom.make((get): readonly Computer[] => {
  const { opened } = get(preferencesAtom).remoteDesktop;
  return [...get(environmentPresentations.presentationsAtom)]
    .flatMap(([environmentId, { entry, connection, serverConfig }]) => {
      const allowed = get(desktopCommands.start.permissionAtom(environmentId));
      const connected = connection.phase === "connected";
      const last = opened?.[environmentId];
      if (!allowed && (connected || !last)) return [];
      return {
        environmentId,
        label: entry.target.label,
        os: serverConfig?.environment.platform.os,
        online: allowed && connected,
        opened: last,
      };
    })
    .sort(
      (a, b) =>
        Number(b.online) - Number(a.online) || (b.opened ?? "").localeCompare(a.opened ?? ""),
    );
}).pipe(Atom.withLabel("nitro:desktop-computers"));

export function DesktopComputersScreen() {
  const computers = useAtomValue(computersAtom);
  return (
    <SettingsPage>
      {computers.length === 0 ? (
        <NoComputers />
      ) : (
        <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
          {computers.map((computer) => (
            <ComputerCard key={computer.environmentId} {...computer} />
          ))}
        </View>
      )}
    </SettingsPage>
  );
}

const FILL = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;
const WALLPAPERS = [
  ["#1e3a5f", "#4f6fa8"],
  ["#3b2a5c", "#8a5fa3"],
  ["#134e4a", "#3f8f86"],
  ["#5b2c39", "#b0667a"],
];
const wallpaperOf = (id: string) =>
  WALLPAPERS[[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % WALLPAPERS.length]!;

function ComputerCard({ environmentId, label, os, online, opened }: Computer) {
  const m = useMessages();
  const theme = useTheme();
  const hostAtom = desktopCommands.hostAtom(environmentId);
  const host = AsyncResult.getOrElse(useAtomValue(hostAtom), () => null);
  const check = useAtomRefresh(hostAtom);
  const now = host?.still;
  const setup = online ? (host?.setup ?? null) : null;
  // A session that ended since then left a newer picture.
  const still = now && (!opened || now.at > opened) ? now.jpeg : null;
  const picture = useMemo(
    () => (still ? desktopStill(still) : opened ? desktopPreview(environmentId) : null),
    [environmentId, still, opened],
  );
  const menu: MenuEntry[] = [
    ...(online && !setup
      ? [{ id: "open", title: m(msg("Connect")), systemImage: "play.fill" }]
      : []),
    ...(opened && !still
      ? [
          {
            id: "forget",
            title: m(msg("Remove picture")),
            systemImage: "trash",
            destructive: true,
          },
        ]
      : []),
  ];
  const open = () => openAppLink({ kind: "desktop", environmentId });
  return (
    <ContextMenu
      items={menu}
      onSelect={(id) => (id === "open" ? open() : void forgetDesktop(environmentId))}
      layout={{ width: 300, flexGrow: 1, maxWidth: 480 }}
    >
      <Pressable onPress={setup ? check : open} disabled={!online}>
        <View
          layout={{
            width: "100%",
            aspectRatio: 16 / 9,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            paddingHorizontal: 24,
          }}
          style={{
            background: {
              type: "linear-gradient",
              colors: wallpaperOf(environmentId),
              start: { x: 0, y: 0 },
              end: { x: 1, y: 1 },
            },
            cornerRadius: 20,
            cornerCurve: "continuous",
            opacity: online ? 1 : 0.45,
          }}
        >
          <Icon name={os === "windows" ? "pc" : "desktopcomputer"} size={44} color="#ffffffb3" />
          {setup ? (
            <Text fontSize={14} color="#ffffffd9" textAlign="center" numberOfLines={0}>
              {m(desktopSetupCopy[setup].help)}
            </Text>
          ) : picture ? (
            <Image image={picture} resizeMode="cover" layout={FILL} />
          ) : null}
        </View>
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingTop: 12,
            paddingBottom: 8,
          }}
        >
          <View layout={{ flex: 1, gap: 3 }}>
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <Text
                fontSize={17}
                fontWeight="semibold"
                color={theme.foreground}
                numberOfLines={1}
                iosRenderer="core-text"
                layout={{ flexShrink: 1 }}
              >
                {label}
              </Text>
              <View
                layout={{ width: 8, height: 8 }}
                style={{
                  background: setup ? theme.warning : online ? theme.online : theme.tertiary,
                  cornerRadius: 4,
                }}
              />
            </View>
            <Text fontSize={14} color={theme.muted} numberOfLines={1} iosRenderer="core-text">
              {[
                setup
                  ? m(desktopSetupCopy[setup].status)
                  : online
                    ? m(msg("Online"))
                    : m(msg("Offline")),
                !setup && opened && formatRelativeTimeSentence(opened, openedAgo, m),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          {online ? (
            <Icon
              name={setup ? "arrow.clockwise" : "chevron.right"}
              size={16}
              color={theme.chevron}
            />
          ) : null}
        </View>
      </Pressable>
    </ContextMenu>
  );
}

function NoComputers() {
  const m = useMessages();
  const theme = useTheme();
  return (
    <View layout={{ alignItems: "center", gap: 10, paddingTop: 72, paddingHorizontal: 20 }}>
      <Icon name="desktopcomputer" size={52} color={theme.tertiary} />
      <Text
        fontSize={20}
        fontWeight="semibold"
        color={theme.foreground}
        textAlign="center"
        layout={{ marginTop: 6 }}
      >
        {m(msg("No computers yet"))}
      </Text>
      <Text fontSize={15} color={theme.muted} textAlign="center" numberOfLines={0}>
        {m(
          msg(
            "Turn on Remote Desktop in Sled’s settings on your computer, and allow this device to control it.",
          ),
        )}
      </Text>
    </View>
  );
}

export function DesktopStreamRow({ environmentId }: { environmentId: EnvironmentId }) {
  const m = useMessages();
  const allowed = useAtomValue(desktopCommands.start.permissionAtom(environmentId));
  if (Platform.OS !== "ios" || !allowed) return null;
  return (
    <GroupedRow
      title={m(msg("Remote Desktop"))}
      icon="desktopcomputer"
      chevron
      onPress={() => openAppLink({ kind: "desktop", environmentId })}
    />
  );
}
