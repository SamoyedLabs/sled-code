// The apps/mobile modules this app imports by name (bundler/sharedMobileScreens.ts). Their own
// types need React Native, so only what is used here is declared.

declare module "mobile:screens" {
  import type { ReactNode } from "react";

  /** A screen reads its route's params itself, from the untyped `route` a navigator gives it. */
  export type SharedMobileScreen = (props: {
    readonly route: { readonly params?: object };
  }) => ReactNode;
}

declare module "mobile:features/bots/bots-edge-gesture" {
  export const BOTS_SCREEN_EDGE_WIDTH: number;
  export const isCommittedRightSwipe: (
    translationX: number,
    translationY: number,
    velocityX: number,
  ) => boolean;
}
declare module "mobile:features/bots/BotsRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotWorkspaceRouteScreen: SharedMobileScreen;
  export const SettingsBotsRouteScreen: SharedMobileScreen;
  export const SettingsBotNewRouteScreen: SharedMobileScreen;
  export const SettingsBotDetailRouteScreen: SharedMobileScreen;
  export const SettingsBotProvidersRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/bots/BotGroupChat" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotGroupChatRoute: SharedMobileScreen;
  export const BotGroupsRoute: SharedMobileScreen;
}
declare module "mobile:features/bots/BotLibrary" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotLibraryRoute: SharedMobileScreen;
}
declare module "mobile:features/bots/BotNotificationRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotNotificationRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/bots/BotPinnedMessages" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotPinnedMessagesRoute: SharedMobileScreen;
}
declare module "mobile:features/bots/BotThreadsRoute" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotAgentThreadRoute: SharedMobileScreen;
  export const BotThreadsRoute: SharedMobileScreen;
}
declare module "mobile:features/bots/BotWorkspaceUtility" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotScheduleRoute: SharedMobileScreen;
  export const BotWorkspaceUtilityRoute: SharedMobileScreen;
}
declare module "mobile:features/keyboard/useBotPaletteItems" {
  import type { CommandPaletteItem } from "@t3tools/client-runtime/command-palette";
  export function useBotPaletteItems(navigation: {
    readonly navigate: (name: string, params?: object) => void;
  }): ReadonlyArray<CommandPaletteItem>;
}
declare module "mobile:features/settings/BotBrowser" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const BotBrowserRoute: SharedMobileScreen;
}
declare module "mobile:features/settings/SettingsAppLockRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const SettingsAppLockRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/settings/SettingsBotConversationsRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const SettingsBotConversationsRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/settings/SettingsBotFeedbackRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const SettingsBotHapticsRouteScreen: SharedMobileScreen;
  export const SettingsBotMotionRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/settings/SettingsBotQuickActionsRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const SettingsBotQuickActionsRouteScreen: SharedMobileScreen;
}
declare module "mobile:features/settings/SettingsBotVoiceRouteScreen" {
  import type { SharedMobileScreen } from "mobile:screens";
  export const SettingsBotVoiceRouteScreen: SharedMobileScreen;
}

declare module "mobile:features/app-lock/AppLockHost" {
  import type { ReactNode } from "react";
  export const AppLockHost: ComponentType;
}
declare module "mobile:features/app-lock/appLockRuntime" {
  export function installMobileAppLock(): () => void;
  export function whenMobileAppUnlocked(action: () => void): void;
}
declare module "mobile:features/bots/BotOutboxSync" {
  import type { ReactNode } from "react";
  export const BotOutboxSync: ComponentType;
}
declare module "mobile:features/bots/upstream/openbot-mobile/chat-preview/mermaid-renderer-host" {
  import type { ReactNode } from "react";
  export const MermaidRendererHost: ComponentType;
}
declare module "mobile:features/settings/settings-environment-filter" {
  import type { ComponentType, ReactNode } from "react";
  export const SettingsEnvironmentFilterProvider: ComponentType<{
    readonly open: boolean;
    readonly children: ReactNode;
  }>;
}
declare module "mobile:features/shortcuts/botQuickActionsRuntime" {
  export function installBotQuickActions(navigate: (href: string) => void): () => void;
}

declare module "mobile:features/sharing/IncomingShareProvider" {
  import type { ParsedIncomingShare } from "../features/sharing/incomingShareModel.ts";
  export function addBotShare(share: ParsedIncomingShare): Promise<void>;
}
declare module "mobile:features/sharing/incoming-share-model" {
  export interface IncomingShareDraft {
    readonly schemaVersion: 1;
    readonly id: string;
    readonly createdAt: string;
    readonly text: string;
    readonly attachments: ReadonlyArray<{
      readonly id: string;
      readonly type: "image" | "file";
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly fileUri?: string;
    }>;
    readonly warnings: ReadonlyArray<string>;
  }
  export function decodeIncomingShareDraft(value: unknown): IncomingShareDraft;
}
declare module "mobile:features/sharing/incoming-share-inbox" {
  import type { IncomingShareDraft } from "mobile:features/sharing/incoming-share-model";
  type Drafts = ReadonlyArray<IncomingShareDraft>;
  export class IncomingShareInbox {
    constructor(dependencies: {
      readonly loadDrafts: () => Promise<Drafts>;
      readonly writeDraft: (draft: IncomingShareDraft) => Promise<void>;
      readonly removeDraft: (shareId: string) => Promise<void>;
      readonly getPayloads: () => ReadonlyArray<never>;
      readonly clearPayloads: () => void;
      readonly buildDraft: () => never;
      readonly idForPayloads: () => never;
      readonly now: () => string;
    });
    refresh(options: { readonly ingestNative: boolean }): Promise<Drafts>;
  }
}
declare module "mobile:features/sharing/incoming-share-storage" {
  import type { IncomingShareDraft } from "mobile:features/sharing/incoming-share-model";
  export function loadIncomingShareDrafts(): Promise<ReadonlyArray<IncomingShareDraft>>;
  export function writeIncomingShareDraft(draft: IncomingShareDraft): Promise<void>;
  export function removeIncomingShareDraft(shareId: string): Promise<void>;
}

declare module "mobile:lib/appearancePreferences" {
  export function resolveNativeMarkdownTypography(baseFontSize: number): {
    readonly fontSize: number;
    readonly lineHeight: number;
  };
}
declare module "mobile:lib/composerAttachmentFiles" {
  export const COMPOSER_ATTACHMENT_DIRECTORY: string;
  export function resolveOwnedComposerAttachmentFileUri(
    uri: string,
    documentDirectoryUri: string,
  ): string | null;
}
declare module "mobile:components/ui/ScreenScrollView" {
  import type { Context } from "react";
  export const ScreenScrollViewSurface: Context<string | undefined>;
}
declare module "mobile:components/ui/SegmentedControl.shared" {
  import type { ReactNode } from "react";
  export const SegmentedControl: ComponentType<object>;
}
declare module "mobile:components/ui/FilePreviewModal.types" {
  export interface FilePreviewImage {
    readonly uri?: string;
    readonly name?: string;
    readonly failed?: boolean;
  }
  interface FilePreviewDocument {
    readonly kind: "pdf" | "document";
    readonly uri: string;
    readonly name?: string;
  }
  interface FilePreviewImages {
    readonly kind: "image";
    readonly images: ReadonlyArray<FilePreviewImage>;
    readonly selectedIndex: number;
  }
  export interface FilePreviewModalProps {
    readonly source: object | null;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
  }
  export interface FilePreviewViewerProps {
    readonly source: FilePreviewDocument | FilePreviewImages;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
    readonly onPresent?: (isFinished: () => boolean) => void;
  }
}
declare module "mobile:components/ui/FilePreviewSession" {
  import type { ReactNode } from "react";
  import type {
    FilePreviewModalProps,
    FilePreviewViewerProps,
  } from "mobile:components/ui/FilePreviewModal.types";
  export const FilePreviewSession: ComponentType<
    FilePreviewModalProps & {
      readonly progressiveGallery: boolean;
      readonly Viewer: ComponentType<FilePreviewViewerProps>;
    }
  >;
}
declare module "mobile:features/settings/appearance/sections/BotChatAppearanceSection" {
  import type { ReactNode } from "react";
  export const BotChatAppearanceSection: () => ReactNode;
}
