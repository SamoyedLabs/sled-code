import { useState, useSyncExternalStore } from "react";
import { Appearance as NativeAppearance, useRootContext } from "nitro-ui-renderer";

import { useViewControllerSize } from "../../../navigation/createSheetStackNavigator.tsx";
import { currentAppState, onAppStateChange } from "../../../platform/deviceSignals.ts";
import { t3Platform } from "../../../platform/native.ts";
import { useTheme } from "../../../ui/theme.ts";
import { dismissKeyboard, prompt, shareUrl, showAlert } from "../../../ui/uikit.ts";
import { flattenStyle, type StyleInput } from "../style.ts";
import { viewTools } from "../tools.ts";

export interface EventSubscription {
  remove(): void;
}

type PlatformChoice<A> = Readonly<
  Partial<Record<"ios" | "native" | "default" | "android" | "web", A>>
>;

const systemVersion = () => t3Platform().getAppBuild().systemVersion;

export const Platform = {
  OS: "ios" as "ios" | "android",
  get Version() {
    return systemVersion();
  },
  isPad: false,
  isTV: false,
  select: <A>(choice: PlatformChoice<A>): A | undefined =>
    choice.ios ?? choice.native ?? choice.default,
};

const absoluteFill = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const;
export const StyleSheet = {
  create: <Styles>(styles: Styles): Styles => styles,
  flatten: (style: StyleInput) => flattenStyle(style),
  compose: (first: StyleInput, second: StyleInput): StyleInput => [first, second],
  hairlineWidth: 1 / 3,
  absoluteFill,
  absoluteFillObject: absoluteFill,
};

export const Keyboard = { dismiss: dismissKeyboard };

export const Linking = {
  openURL: async (url: string): Promise<void> => {
    if (!(await t3Platform().openURL(url))) throw new Error("Could not open the link.");
  },
  openSettings: async (): Promise<void> => t3Platform().openAppSettings(),
};

export type AppStateStatus = "active" | "inactive" | "background";
export const AppState = {
  get currentState() {
    return currentAppState() as AppStateStatus;
  },
  addEventListener: (
    type: string,
    listener: (state: AppStateStatus) => void,
  ): EventSubscription => ({
    remove:
      type === "change" ? onAppStateChange((state) => listener(state as AppStateStatus)) : () => {},
  }),
};

export interface AlertButton {
  readonly text?: string;
  readonly style?: "default" | "cancel" | "destructive";
  readonly onPress?: (value?: string) => void;
}

export const Alert = {
  alert(
    title: string,
    message?: string,
    buttons: ReadonlyArray<AlertButton> = [],
    options?: { readonly onDismiss?: () => void },
  ): void {
    const actions = buttons.map((button) => ({
      title: button.text ?? "",
      ...(button.style ? { style: button.style } : {}),
    }));
    void showAlert(title, message ?? "", actions).then((index) => {
      if (index === -1) options?.onDismiss?.();
      else buttons[index]?.onPress?.();
    });
  },
  prompt(
    title: string,
    message: string | undefined,
    buttons: ReadonlyArray<AlertButton>,
    _type?: string,
    defaultValue = "",
  ): void {
    const confirm = buttons.find((button) => button.style !== "cancel");
    const cancel = buttons.find((button) => button.style === "cancel");
    void prompt({
      title,
      ...(message ? { message } : {}),
      initialValue: defaultValue,
      confirmText: confirm?.text ?? "",
    }).then((value) => (value === undefined ? cancel?.onPress?.() : confirm?.onPress?.(value)));
  },
};

type AccessibilityEvent =
  | "reduceMotionChanged"
  | "reduceTransparencyChanged"
  | "screenReaderChanged";
export const AccessibilityInfo = {
  isReduceMotionEnabled: async () => viewTools().isReduceMotionEnabled(),
  isScreenReaderEnabled: async () => viewTools().isScreenReaderEnabled(),
  // UIKit's glass and blur views follow Reduce Transparency themselves.
  isReduceTransparencyEnabled: async () => false,
  announceForAccessibility: (message: string) => viewTools().announce(message),
  addEventListener: (
    event: AccessibilityEvent,
    listener: (enabled: boolean) => void,
  ): EventSubscription =>
    viewTools().addOnAccessibilityChanged(() => {
      if (event === "reduceMotionChanged") listener(viewTools().isReduceMotionEnabled());
      else if (event === "screenReaderChanged") listener(viewTools().isScreenReaderEnabled());
    }),
};

export const I18nManager = { isRTL: false };

export const Share = {
  share: async (content: { readonly url?: string; readonly message?: string }): Promise<void> => {
    if (content.url) shareUrl(content.url);
  },
};

/** The size of the screen this renders in, which is the window's for a full-size screen. */
export function useWindowDimensions() {
  const { width, height } = useViewControllerSize(useRootContext());
  return { width, height, scale: 3, fontScale: 1 };
}

export function useColorScheme(): "light" | "dark" {
  return useTheme().appearance;
}

export const Appearance = {
  getColorScheme: () => NativeAppearance.getColorScheme(),
};

function subscribeAccessibility(onChange: () => void) {
  const subscription = viewTools().addOnAccessibilityChanged(onChange);
  return () => subscription.remove();
}

export function useReduceMotionSetting(): boolean {
  const [read] = useState(() => () => viewTools().isReduceMotionEnabled());
  return useSyncExternalStore(subscribeAccessibility, read);
}
