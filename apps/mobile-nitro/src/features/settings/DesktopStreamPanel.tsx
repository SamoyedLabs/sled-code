import {
  desktopGestures,
  desktopQualities,
  desktopRoute,
  desktopSourceKind,
} from "@t3tools/client-runtime/remote-desktop/copy";
import {
  findDesktopSource,
  type DesktopPreferences,
} from "@t3tools/client-runtime/remote-desktop/preferences";
import type { DesktopSource } from "@t3tools/client-runtime/remote-desktop/session";
import { msg } from "gt-i18n";
import {
  AnimationCurve,
  ScrollView,
  ScrollViewContent,
  Text,
  View,
  type ViewProps,
} from "nitro-ui-renderer";
import type { View as NativeView } from "nitro-ui-renderer/hybrids";
import type { ReactNode, Ref } from "react";
import { useCallback, useImperativeHandle, useRef, useState } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ChoiceRow, Note } from "./controls.tsx";

export type DesktopPanelAction =
  | "sendClipboard"
  | "getClipboard"
  | "photos"
  | "file"
  | "receive"
  | "fit";

/** Where the panel opens: over the keys and trackpad of an upright phone, or beside its button. */
export type DesktopPanelPlace =
  | { readonly kind: "drawer"; readonly height: number }
  | {
      readonly kind: "popover";
      readonly top: number;
      readonly right: number;
      readonly width: number;
      readonly height: number;
    };

const POPOVER_WIDTH = 372;
const SELECTED = "#6e6e73";
const TILE = "#ffffff1a";
/** Shorter than this, the panel scrolls. */
const FULL_HEIGHT = 540;
const GESTURE_ICONS = {
  move: "cursorarrow.motionlines",
  click: "cursorarrow.click",
  rightClick: "contextualmenu.and.cursorarrow",
  drag: "hand.draw",
  scroll: "arrow.up.and.down",
  zoom: "plus.magnifyingglass",
  windows: "rectangle.3.group",
  desktops: "arrow.left.and.right",
};
const LEAVE_SECONDS = 0.16;

const hide = (view: NativeView, offset: number) => {
  view.opacity = 0;
  view.setTranslation(0, offset, 0);
};

export interface DesktopPanelHandle {
  /** Moves the panel out of sight, then calls back. */
  readonly leave: (then: () => void) => void;
}

/** Every setting and action of a running desktop, beside its live picture. */
export function DesktopStreamPanel(props: {
  readonly ref: Ref<DesktopPanelHandle>;
  readonly title: string;
  readonly path: "direct" | "relayed" | null;
  readonly trip: number | undefined;
  readonly preferences: DesktopPreferences;
  readonly trackpad: boolean;
  readonly saved: DesktopPreferences["sources"][string] | undefined;
  /** Null until the computer has listed them. */
  readonly sources: readonly DesktopSource[] | null;
  readonly appWindow: boolean;
  readonly place: DesktopPanelPlace;
  readonly onClose: () => void;
  readonly onChange: (patch: Partial<Pick<DesktopPreferences, "audio" | "quality">>) => void;
  readonly onTrackpad: (trackpad: boolean) => void;
  readonly onSource: (source: DesktopSource) => void;
  readonly onAction: (action: DesktopPanelAction) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const [page, setPage] = useState<"display" | "window" | "gestures" | null>(null);
  const { place, trackpad } = props;
  const { quality, audio } = props.preferences;
  const drawer = place.kind === "drawer";
  const native = useRef<NativeView | null>(null);
  const offset = drawer ? 36 : -8;
  const appear = useCallback(
    (view: NativeView | null) => {
      native.current = view;
      if (!view) return;
      hide(view, offset);
      view
        .animateSpring(0.35, 0.86, () => {
          view.opacity = 1;
          view.setTranslation(0, 0, 0);
        })
        .startAnimation();
    },
    [offset],
  );
  useImperativeHandle(props.ref, () => ({
    leave: (then) => {
      const view = native.current;
      view
        ?.animate(LEAVE_SECONDS, AnimationCurve.EaseIn, () => hide(view, offset))
        .startAnimation();
      setTimeout(then, LEAVE_SECONDS * 1000);
    },
  }));

  const sources = props.sources ?? [];
  const current =
    (props.saved && findDesktopSource(sources, props.saved)) ??
    sources.find(({ id }) => desktopSourceKind(id) !== "window");
  const kinds = [
    { value: "virtual" as const, label: m(msg("This screen")) },
    { value: "display" as const, label: m(msg({ context: "a computer screen" })`Monitor`) },
    { value: "window" as const, label: m(msg({ context: "an app window" })`Window`) },
  ].filter(({ value }) => sources.some(({ id }) => desktopSourceKind(id) === value));
  const choose = (kind: (typeof kinds)[number]["value"]) => {
    const matching = sources.filter(({ id }) => desktopSourceKind(id) === kind);
    const only = matching.length === 1 ? matching[0] : undefined;
    if (only && kind !== "window") props.onSource(only);
    else if (kind !== "virtual") setPage(kind);
  };

  const header = (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 }}>
      {page ? <RoundButton icon="chevron.left" onPress={() => setPage(null)} /> : null}
      <View layout={{ flex: 1, gap: 2 }}>
        <Text
          fontSize={19}
          fontWeight="semibold"
          color={theme.foreground}
          numberOfLines={1}
          iosRenderer="core-text"
        >
          {page === "window"
            ? m(msg("Choose a window"))
            : page === "display"
              ? m(msg("Choose a monitor"))
              : page === "gestures"
                ? m(msg("Gestures"))
                : props.title}
        </Text>
        {props.path && !page ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              layout={{ width: 7, height: 7 }}
              style={{
                background: props.path === "direct" ? theme.online : theme.warning,
                cornerRadius: 4,
              }}
            />
            <Text fontSize={13} color={theme.secondary}>
              {m(desktopRoute(props.path, props.trip))}
            </Text>
          </View>
        ) : null}
      </View>
      {drawer ? <RoundButton icon="chevron.down" onPress={props.onClose} /> : null}
    </View>
  );

  const picked = sources.filter(({ id }) => desktopSourceKind(id) === page);
  const gestures = desktopGestures(trackpad || drawer);
  const body =
    page === "gestures" ? (
      <View layout={{ gap: 2 }}>
        {gestures.map(({ icon, how, does }) => (
          <View
            key={icon}
            layout={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52 }}
          >
            <View
              layout={{ width: 38, height: 38, alignItems: "center", justifyContent: "center" }}
              style={{ background: TILE, cornerRadius: 11 }}
            >
              <Icon name={GESTURE_ICONS[icon]} size={18} color={theme.foreground} />
            </View>
            <View layout={{ flex: 1, gap: 1 }}>
              <Text fontSize={16} color={theme.foreground}>
                {m(does)}
              </Text>
              <Text fontSize={13} color={theme.secondary} numberOfLines={0}>
                {m(how)}
              </Text>
            </View>
          </View>
        ))}
      </View>
    ) : page ? (
      <View style={{ background: TILE, cornerRadius: 16 }}>
        {picked.map((source) => (
          <ChoiceRow
            key={source.id}
            title={source.label}
            selected={source.id === current?.id}
            onPress={() => props.onSource(source)}
          />
        ))}
      </View>
    ) : (
      <>
        <View layout={{ gap: 8 }}>
          <View layout={{ flexDirection: "row", gap: 8 }}>
            <Tile
              icon={audio ? "speaker.wave.2.fill" : "speaker.slash.fill"}
              label={m(msg({ context: "plays the computer's audio" })`Sound`)}
              on={audio}
              onPress={() => props.onChange({ audio: !audio })}
            />
            <Tile
              icon="arrow.up.doc.on.clipboard"
              label={m(msg("Send clipboard"))}
              onPress={() => props.onAction("sendClipboard")}
            />
            <Tile
              icon="doc.on.clipboard"
              label={m(msg("Get clipboard"))}
              onPress={() => props.onAction("getClipboard")}
            />
          </View>
          <View layout={{ flexDirection: "row", gap: 8 }}>
            <Tile
              icon="photo"
              label={m(msg("Send photo"))}
              onPress={() => props.onAction("photos")}
            />
            <Tile
              icon="arrow.up.doc"
              label={m(msg("Send file"))}
              onPress={() => props.onAction("file")}
            />
            <Tile
              icon="arrow.down.doc"
              label={m(msg("Get copied file"))}
              onPress={() => props.onAction("receive")}
            />
          </View>
        </View>
        {props.sources === null || kinds.length > 0 ? (
          <Section
            title={m(msg({ context: "what the remote desktop shows" })`Show`)}
            {...(current && current.id !== "virtual" ? { detail: current.label } : {})}
          >
            {props.sources === null ? (
              <View layout={{ height: 38 }} />
            ) : (
              <SegmentedControl
                selectedColor={SELECTED}
                options={kinds}
                selected={current && desktopSourceKind(current.id)}
                onSelect={choose}
              />
            )}
            {props.appWindow ? (
              <LinkRow
                title={m(msg("Fit window to this screen"))}
                icon="rectangle.expand.diagonal"
                onPress={() => props.onAction("fit")}
              />
            ) : null}
          </Section>
        ) : (
          <Note>{m(msg("No displays or windows available"))}</Note>
        )}
        <Section title={m(msg("Picture"))}>
          <SegmentedControl
            selectedColor={SELECTED}
            options={desktopQualities.map(({ value, label }) => ({ value, label: m(label) }))}
            selected={quality}
            fontSize={13}
            onSelect={(value) => props.onChange({ quality: value })}
          />
        </Section>
        {drawer ? null : (
          <Section title={m(msg({ context: "how touches control the pointer" })`Finger`)}>
            <SegmentedControl
              selectedColor={SELECTED}
              options={[
                { value: 0, label: m(msg({ context: "tap directly on the picture" })`Touch`) },
                { value: 1, label: m(msg("Trackpad")) },
              ]}
              selected={trackpad ? 1 : 0}
              onSelect={(value) => props.onTrackpad(value === 1)}
            />
          </Section>
        )}
        <LinkRow
          title={m(msg("Gestures"))}
          icon="hand.tap"
          chevron
          onPress={() => setPage("gestures")}
        />
      </>
    );

  if (drawer) {
    return (
      // Black behind the round corners, where the keys would show.
      <View
        ref={appear}
        layout={{ position: "absolute", left: 0, right: 0, bottom: 0, height: place.height }}
        style={{ background: "#000000" }}
      >
        <View
          layout={{ flex: 1 }}
          style={{
            background: "#1c1c1e",
            cornerRadius: 30,
            cornerCurve: "continuous",
            maskedCorners: ["topLeft", "topRight"],
          }}
        >
          <View layout={{ paddingTop: 14, paddingLeft: 20, paddingRight: 14, paddingBottom: 6 }}>
            {header}
          </View>
          <ScrollView layout={{ flex: 1 }}>
            <ScrollViewContent
              layout={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20, gap: 18 }}
            >
              {body}
            </ScrollViewContent>
          </ScrollView>
        </View>
      </View>
    );
  }
  const width = Math.min(POPOVER_WIDTH, place.width);
  const rows = page === "gestures" ? gestures.length * 54 : page ? picked.length * 48 : null;
  const wanted = rows === null ? (place.height < FULL_HEIGHT ? place.height : null) : rows + 92;
  const height = wanted === null ? undefined : Math.min(place.height, wanted);
  return (
    <View ref={appear} layout={{ position: "absolute", top: place.top, right: place.right, width }}>
      <GlassSurface
        cornerRadius={28}
        tintColor="#1c1c1ed9"
        layout={{ width, ...(height === undefined ? {} : { height }) }}
      >
        {height === undefined ? (
          <View layout={{ padding: 16, gap: 14 }}>
            {header}
            {body}
          </View>
        ) : (
          <ScrollView layout={{ width, height }}>
            <ScrollViewContent layout={{ padding: 16, gap: 14 }}>
              {header}
              {body}
            </ScrollViewContent>
          </ScrollView>
        )}
      </GlassSurface>
    </View>
  );
}

function RoundButton(props: { readonly icon: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <View
        layout={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
        style={{ background: TILE, cornerRadius: 16 }}
      >
        <Icon name={props.icon} size={15} color={theme.foreground} />
      </View>
    </Pressable>
  );
}

function Section(props: {
  readonly title: string;
  readonly detail?: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 8 }}>
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 24 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.secondary}>
          {props.title}
        </Text>
        {props.detail ? (
          <Text fontSize={14} color={theme.secondary} numberOfLines={1} iosRenderer="core-text">
            {props.detail}
          </Text>
        ) : null}
      </View>
      {props.children}
    </View>
  );
}

function LinkRow(props: {
  readonly title: string;
  readonly icon: string;
  readonly chevron?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        height: 46,
        paddingHorizontal: 14,
      }}
      style={{ background: TILE, cornerRadius: 14 }}
    >
      <Icon name={props.icon} size={17} color={theme.foreground} />
      <Text fontSize={15} color={theme.foreground} layout={{ flex: 1 }}>
        {props.title}
      </Text>
      {props.chevron ? <Icon name="chevron.right" size={14} color={theme.secondary} /> : null}
    </Pressable>
  );
}

function Tile(props: {
  readonly icon: string;
  readonly label: string;
  readonly on?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const color = props.on ? "#1c1c1e" : theme.foreground;
  const style: ViewProps["style"] = {
    background: props.on ? "#ffffff" : TILE,
    cornerRadius: 16,
    cornerCurve: "continuous",
  };
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        flex: 1,
        height: 74,
        paddingHorizontal: 4,
        gap: 6,
        alignItems: "center",
        justifyContent: "center",
      }}
      style={style}
    >
      <Icon name={props.icon} size={20} color={color} />
      <Text fontSize={12} color={color} numberOfLines={2} textAlign="center">
        {props.label}
      </Text>
    </Pressable>
  );
}
