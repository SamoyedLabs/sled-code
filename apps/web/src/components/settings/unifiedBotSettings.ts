import { m } from "../../i18n/messages";
import { msg } from "gt-react";

export const BOT_HOST_SETTINGS = [
  {
    id: "general",
    keywords: "timezone memories openbot engine",
    label: m(msg("Bot hosting")),
    navLabel: m(msg("Hosting")),
    description: m(msg("Choose where your bots run and set their shared defaults.")),
  },
  {
    id: "agents",
    keywords: "permissions memory skills instructions files folders routines avatar backup models",
    label: m(msg("Your bots")),
    navLabel: m(msg("Your bots")),
    description: m(msg("Change what a bot is called, what it knows and what it can do.")),
  },
  {
    id: "providers",
    keywords: "providers accounts api",
    label: m(msg("Bot models")),
    navLabel: m(msg("Models")),
    description: m(msg("Connect the model providers your bots can use.")),
  },
  {
    id: "mcp",
    keywords: "servers connectors",
    label: m(msg("Bot tools & MCP")),
    navLabel: m(msg("Tools & MCP")),
    description: m(msg("Connect tools and choose what your bots can access.")),
  },
  {
    id: "vault",
    keywords: "vault passwords logins cards api keys",
    label: m(msg("Passwords")),
    navLabel: m(msg("Passwords")),
    description: m(msg("The passwords, keys and cards your bots and other agents can use.")),
  },
  {
    id: "browser-profiles",
    keywords: "sign-ins cookies",
    label: m(msg("Bot browser profiles")),
    navLabel: m(msg("Browser profiles")),
    description: m(msg("Keep browser sessions and signed-in accounts separate.")),
  },
  {
    id: "desktop",
    keywords: "remote desktop screen control",
    label: m(msg("Bot computer access")),
    navLabel: m(msg("Computer access")),
    description: m(msg("See and control the desktop of the computer that runs your bots.")),
  },
  {
    id: "storage",
    keywords: "disk space logs",
    label: m(msg("Bot storage")),
    navLabel: m(msg("Storage")),
    description: m(msg("See how much disk space your bots use.")),
  },
  {
    id: "transfer",
    keywords: "template share move backup zip",
    label: m(msg("Import & export bots")),
    navLabel: m(msg("Import & export")),
    description: m(msg("Move bots between computers, or add and share them as templates.")),
  },
  {
    id: "account",
    keywords: "sign in login",
    label: m(msg("OpenBot account")),
    navLabel: m(msg("OpenBot account")),
    description: m(msg("Sign in to OpenBot on the computer that runs your bots.")),
  },
] as const;
export type UnifiedBotSettingsSection = (typeof BOT_HOST_SETTINGS)[number]["id"];

/** Links saved before these pages moved still open the page that took them over. */
const MOVED_SECTIONS: Readonly<Record<string, UnifiedBotSettingsSection>> = {
  "bot-host-import": "transfer",
  "bot-host-routines": "agents",
};

export function botHostSettingsSection(hash: string): UnifiedBotSettingsSection {
  if (hash.startsWith("bot-agent-")) return "agents";
  return (
    MOVED_SECTIONS[hash] ??
    BOT_HOST_SETTINGS.find((item) => `bot-host-${item.id}` === hash)?.id ??
    "general"
  );
}
