import { m } from "../../../../i18n/messages";
import { msg } from "gt-react";
const messages: Record<string, string | { one: string; other: string }> = {
  "settings.transfer.title": "Move your bots to another computer",
  "settings.transfer.lede":
    "Your bots, their skills, routines, memories, and files go into one file.",
  "settings.transfer.flow.label": "How a transfer works",
  "settings.transfer.flow.export": "Export on the old computer",
  "settings.transfer.flow.copy": "Copy the .zip file",
  "settings.transfer.flow.import": "Import on the new computer",
  "settings.transfer.old.title": "Export from this computer",
  "settings.transfer.old.text": "Save your bots and their shared settings to a file.",
  "settings.transfer.new.title": "Import to this computer",
  "settings.transfer.new.text": "Add bots and shared settings from a file.",
  "settings.transfer.notMoved":
    "API keys, sign-ins, connectors, app preferences, and chat history are not moved. Set them up again on the new computer.",
  "settings.transfer.back": "Back",
  "settings.transfer.loading": "Reading your bots…",
  "settings.transfer.summary.label": "What the file contains",
  "settings.transfer.count.files": "{size} of files",
  "settings.transfer.count.noFiles": "No files",
  "settings.transfer.count.settings": "Shared settings",
  "settings.transfer.count.noSettings": "No shared settings",
  "settings.transfer.includeAgent": "Include {name}",
  "settings.transfer.export.title": "Export your bots",
  "settings.transfer.export.files": "Include workspace files",
  "settings.transfer.export.filesDescription": m(
    msg("Files your bots made, and the Shared folder. Turn off for a small file."),
  ),
  "settings.transfer.export.settings": "Include shared settings",
  "settings.transfer.export.settingsDescription": m(
    msg("MCP tools, custom model providers, sidebar sections, and routine flows."),
  ),
  "settings.transfer.export.chooseAgents": "Choose bots ({selected} of {total})",
  "settings.transfer.export.hideAgents": "Hide bots",
  "settings.transfer.export.agentsLabel": m(msg("Bots to export")),
  "settings.transfer.export.save": "Save export file…",
  "settings.transfer.export.saving": "Exporting…",
  "settings.transfer.export.failed": "The export did not finish",
  "settings.transfer.export.saved": "Export ready",
  "settings.transfer.export.step1": "Copy the file to the new computer",
  "settings.transfer.export.step1Note": "Use a USB drive, AirDrop, or a cloud folder.",
  "settings.transfer.export.step2": "On the new computer, open Settings > Bots > Import & export",
  "settings.transfer.export.step2Note":
    "Choose “Import to this computer” and the file. You see what is in it before anything changes.",
  "settings.transfer.export.show": "Download again",
  "settings.transfer.export.again": "Export again",
  "settings.transfer.import.title": "Import to this computer",
  "settings.transfer.import.lede":
    "Choose the file you exported from the other computer. It ends in .zip.",
  "settings.transfer.import.choose": "Choose file…",
  "settings.transfer.import.reading": "Reading the file…",
  "settings.transfer.import.openFailed": "The file could not be opened",
  "settings.transfer.import.contains": "This file contains",
  "settings.transfer.import.source": "OpenBot {version} · exported {date}",
  "settings.transfer.import.sourceNoDate": "OpenBot {version}",
  "settings.transfer.import.warnings": "Before the import starts",
  "settings.transfer.import.agentsLabel": m(msg("Bots in the file")),
  "settings.transfer.import.nameExists": "Name already used",
  "settings.transfer.import.settings": "Import shared settings",
  "settings.transfer.import.settingsDescription": m(
    msg(
      "Adds the MCP tools, custom model providers, and sidebar sections that this computer does not have.",
    ),
  ),
  "settings.transfer.import.submit": {
    one: "Import {count} bot",
    other: "Import {count} bots",
  },
  "settings.transfer.import.submitSettings": "Import shared settings",
  "settings.transfer.import.importing": "Importing…",
  "settings.transfer.import.failed": "The import did not finish",
  "settings.transfer.result.imported": {
    one: "{count} bot imported",
    other: "{count} bots imported",
  },
  "settings.transfer.result.next": "Imported bots use the approval rules of this computer.",
  "settings.transfer.result.signIn": "Sign in again",
  "settings.transfer.result.signInText": m(
    msg("These providers were signed in on the other computer and are not signed in here."),
  ),
  "settings.transfer.result.signInButton": "Sign in to {provider}",
  "settings.transfer.result.notImported": "Not imported",
  "settings.transfer.result.warnings": "Check these",
  "import.count.agent": { one: "{count} bot", other: "{count} bots" },
  "import.count.channel": { one: "{count} channel", other: "{count} channels" },
  "import.count.skill": { one: "{count} skill", other: "{count} skills" },
  "import.count.routine": { one: "{count} routine", other: "{count} routines" },
  "import.count.memory": { one: "{count} memory", other: "{count} memories" },
  "import.count.file": { one: "{count} file", other: "{count} files" },
  "common.cancel": "Cancel",
  "common.done": "Done",
};
export function t(key: string, values?: Record<string, string | number>): string {
  const entry = messages[key] ?? key;
  const text = typeof entry === "string" ? entry : values?.count === 1 ? entry.one : entry.other;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
}
