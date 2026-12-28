import type { AgentStepKind } from "@t3tools/shared/agentStep";
import { msg } from "gt-i18n";

import { m, type MessageResolver } from "../i18n/messages.ts";
import { t3Platform } from "../platform/native.ts";

/** Characters of the widget's own icon font, SledCardIcons.ttf. */
const ICONS = {
  ask: "\ue000",
  bars: "\ue001",
  box: "\ue002",
  branch: "\ue003",
  bulb: "\ue004",
  camera: "\ue005",
  clock: "\ue006",
  code: "\ue007",
  desktop: "\ue008",
  doc: "\ue009",
  down: "\ue00a",
  eye: "\ue00b",
  film: "\ue00c",
  finger: "\ue00d",
  folder: "\ue00e",
  globe: "\ue00f",
  pen: "\ue010",
  phone: "\ue011",
  picture: "\ue012",
  play: "\ue013",
  plug: "\ue014",
  prompt: "\ue015",
  pull: "\ue016",
  save: "\ue017",
  send: "\ue018",
  shield: "\ue019",
  team: "\ue01a",
  tune: "\ue01b",
  view: "\ue01c",
} as const;

interface StepText {
  readonly icon: string;
  /** While it is under way, then once it is over. */
  readonly doing: string;
  readonly did: string;
  /** Used every other time, so a run that keeps coming back to a step does not read the same. */
  readonly doingAgain?: string;
  readonly didAgain?: string;
}

const steps = (t: MessageResolver) =>
  ({
    start: {
      icon: ICONS.view,
      doing: t(msg({ context: "live agent step" })`Getting started`),
      did: t(msg({ context: "finished agent step" })`Got started`),
    },
    read: {
      icon: ICONS.doc,
      doing: t(msg({ context: "live agent step" })`Reading the code`),
      did: t(msg({ context: "finished agent step" })`Read the code`),
    },
    review: {
      icon: ICONS.view,
      doing: t(msg({ context: "live agent step" })`Going over the changes`),
      did: t(msg({ context: "finished agent step" })`Went over the changes`),
    },
    edit: {
      icon: ICONS.tune,
      doing: t(msg({ context: "live agent step" })`Making changes`),
      did: t(msg({ context: "finished agent step" })`Made changes`),
      doingAgain: t(msg({ context: "live agent step" })`Editing the code`),
      didAgain: t(msg({ context: "finished agent step" })`Edited the code`),
    },
    files: {
      icon: ICONS.folder,
      doing: t(msg({ context: "live agent step" })`Sorting out files`),
      did: t(msg({ context: "finished agent step" })`Sorted out files`),
    },
    look: {
      icon: ICONS.eye,
      doing: t(msg({ context: "live agent step" })`Checking how it looks`),
      did: t(msg({ context: "finished agent step" })`Checked how it looks`),
    },
    app: {
      icon: ICONS.play,
      doing: t(msg({ context: "live agent step" })`Running the app`),
      did: t(msg({ context: "finished agent step" })`Ran the app`),
    },
    browser: {
      icon: ICONS.globe,
      doing: t(msg({ context: "live agent step" })`Using the browser`),
      did: t(msg({ context: "finished agent step" })`Used the browser`),
    },
    test: {
      icon: ICONS.code,
      doing: t(msg({ context: "live agent step" })`Running the tests`),
      did: t(msg({ context: "finished agent step" })`Ran the tests`),
      doingAgain: t(msg({ context: "live agent step" })`Testing it again`),
      didAgain: t(msg({ context: "finished agent step" })`Tested it again`),
    },
    check: {
      icon: ICONS.shield,
      doing: t(msg({ context: "live agent step" })`Checking for errors`),
      did: t(msg({ context: "finished agent step" })`Checked for errors`),
    },
    verify: {
      icon: ICONS.view,
      doing: t(msg({ context: "live agent step" })`Checking the details`),
      did: t(msg({ context: "finished agent step" })`Checked the details`),
    },
    build: {
      icon: ICONS.box,
      doing: t(msg({ context: "live agent step" })`Running the build`),
      did: t(msg({ context: "finished agent step" })`Ran the build`),
    },
    install: {
      icon: ICONS.down,
      doing: t(msg({ context: "live agent step" })`Installing packages`),
      did: t(msg({ context: "finished agent step" })`Installed packages`),
    },
    web: {
      icon: ICONS.globe,
      doing: t(msg({ context: "live agent step" })`Looking it up online`),
      did: t(msg({ context: "finished agent step" })`Looked it up online`),
    },
    github: {
      icon: ICONS.branch,
      doing: t(msg({ context: "live agent step" })`Checking GitHub`),
      did: t(msg({ context: "finished agent step" })`Checked GitHub`),
    },
    issue: {
      icon: ICONS.ask,
      doing: t(msg({ context: "live agent step" })`Working on the issue`),
      did: t(msg({ context: "finished agent step" })`Worked on the issue`),
    },
    pr: {
      icon: ICONS.pull,
      doing: t(msg({ context: "live agent step" })`Working on the PR`),
      did: t(msg({ context: "finished agent step" })`Worked on the PR`),
    },
    save: {
      icon: ICONS.save,
      doing: t(msg({ context: "live agent step" })`Saving the changes`),
      did: t(msg({ context: "finished agent step" })`Saved the changes`),
      doingAgain: t(msg({ context: "live agent step" })`Saving the work`),
      didAgain: t(msg({ context: "finished agent step" })`Saved the work`),
    },
    release: {
      icon: ICONS.send,
      doing: t(msg({ context: "live agent step" })`Shipping it`),
      did: t(msg({ context: "finished agent step" })`Shipped it`),
    },
    team: {
      icon: ICONS.team,
      doing: t(msg({ context: "live agent step" })`Asking another agent`),
      did: t(msg({ context: "finished agent step" })`Asked another agent`),
    },
    threads: {
      icon: ICONS.team,
      doing: t(msg({ context: "live agent step" })`Checking other threads`),
      did: t(msg({ context: "finished agent step" })`Checked other threads`),
    },
    "new-thread": {
      icon: ICONS.team,
      doing: t(msg({ context: "live agent step" })`Starting a new thread`),
      did: t(msg({ context: "finished agent step" })`Started a new thread`),
    },
    schedule: {
      icon: ICONS.clock,
      doing: t(msg({ context: "live agent step" })`Scheduling it for later`),
      did: t(msg({ context: "finished agent step" })`Scheduled it for later`),
    },
    setup: {
      icon: ICONS.desktop,
      doing: t(msg({ context: "live agent step" })`Checking the setup`),
      did: t(msg({ context: "finished agent step" })`Checked the setup`),
    },
    show: {
      icon: ICONS.picture,
      doing: t(msg({ context: "live agent step" })`Showing you something`),
      did: t(msg({ context: "finished agent step" })`Showed you something`),
    },
    wait: {
      icon: ICONS.clock,
      doing: t(msg({ context: "live agent step" })`Waiting for results`),
      did: t(msg({ context: "finished agent step" })`Waited for results`),
    },
    data: {
      icon: ICONS.bars,
      doing: t(msg({ context: "live agent step" })`Checking the numbers`),
      did: t(msg({ context: "finished agent step" })`Checked the numbers`),
    },
    machine: {
      icon: ICONS.desktop,
      doing: t(msg({ context: "live agent step" })`Checking the computer`),
      did: t(msg({ context: "finished agent step" })`Checked the computer`),
    },
    media: {
      icon: ICONS.picture,
      doing: t(msg({ context: "live agent step" })`Creating the media`),
      did: t(msg({ context: "finished agent step" })`Created the media`),
    },
    tool: {
      icon: ICONS.plug,
      doing: t(msg({ context: "live agent step" })`Using a connected tool`),
      did: t(msg({ context: "finished agent step" })`Used a connected tool`),
    },
    script: {
      icon: ICONS.prompt,
      doing: t(msg({ context: "live agent step" })`Running a script`),
      did: t(msg({ context: "finished agent step" })`Ran a script`),
    },
    plan: {
      icon: ICONS.doc,
      doing: t(msg({ context: "live agent step" })`Planning the work`),
      did: t(msg({ context: "finished agent step" })`Planned the work`),
    },
    think: {
      icon: ICONS.bulb,
      doing: t(msg({ context: "live agent step" })`Thinking it through`),
      did: t(msg({ context: "finished agent step" })`Thought it through`),
    },
    write: {
      icon: ICONS.pen,
      doing: t(msg({ context: "live agent step" })`Writing the reply`),
      did: t(msg({ context: "finished agent step" })`Wrote the reply`),
    },
    recap: {
      icon: ICONS.doc,
      doing: t(msg({ context: "live agent step" })`Summing up so far`),
      did: t(msg({ context: "finished agent step" })`Summed up so far`),
    },
    simulator: {
      icon: ICONS.phone,
      doing: t(msg({ context: "live agent step" })`Using the simulator`),
      did: t(msg({ context: "finished agent step" })`Used the simulator`),
    },
    tap: {
      icon: ICONS.finger,
      doing: t(msg({ context: "live agent step" })`Trying out the app`),
      did: t(msg({ context: "finished agent step" })`Tried out the app`),
    },
    screenshot: {
      icon: ICONS.camera,
      doing: t(msg({ context: "live agent step" })`Taking screenshots`),
      did: t(msg({ context: "finished agent step" })`Took screenshots`),
    },
    record: {
      icon: ICONS.film,
      doing: t(msg({ context: "live agent step" })`Recording the screen`),
      did: t(msg({ context: "finished agent step" })`Recorded the screen`),
    },
    "install-app": {
      icon: ICONS.down,
      doing: t(msg({ context: "live agent step" })`Installing the app`),
      did: t(msg({ context: "finished agent step" })`Installed the app`),
    },
    computer: {
      icon: ICONS.desktop,
      doing: t(msg({ context: "live agent step" })`Using the computer`),
      did: t(msg({ context: "finished agent step" })`Used the computer`),
    },
  }) satisfies Record<AgentStepKind | "start", StepText>;

/** Every word the Live Activity can show. The host and the relay only name what happened. */
export function liveCardText(t: MessageResolver = m) {
  const all = steps(t);
  return {
    steps: all,
    starting: all.start,
    working: t(msg({ context: "agent status" })`Working`),
    chats: t(msg({ context: "after a number of chats" })`chats`),
    failed: t(msg({ context: "agent work status" })`Failed`),
    done: t(msg({ context: "agent work status" })`Done`),
    needsOK: t(msg({ context: "agent status" })`Needs your OK`),
    asking: t(msg({ context: "agent status" })`Asking`),
    aSecret: t(msg({ context: "agent asks for a password or key" })`Requesting a secret`),
    secrets: t(msg({ context: "agent asks for several passwords or keys" })`Requesting secrets`),
    cannotConnectTo: t(msg({ context: "before a device's name" })`Can’t connect to`),
    yourDevices: t(msg({ context: "after 'Can’t connect to'" })`your devices`),
    canIRun: t(msg({ context: "agent asks to run a command" })`Can I run this?`),
    canIRead: t(msg({ context: "agent asks to read a file" })`Can I read this?`),
    canIChange: t(msg({ context: "agent asks to change a file" })`Can I change this?`),
    canIDoThis: t(msg({ context: "agent asks for permission" })`Can I do this?`),
    deny: t(msg("Deny")),
    approve: t(msg("Approve")),
    answer: t(msg({ context: "button that opens an agent's question" })`Answer`),
    tryAgain: t(msg("Try again")),
  };
}

/** Hands the words to the widget. They have to be there before a card starts. */
export function publishLiveCardText(t: MessageResolver = m): void {
  try {
    t3Platform().setWidgetSnapshot("LiveCardText", JSON.stringify(liveCardText(t)), []);
  } catch {
    // Non-fatal in test/headless environments without native widget host.
  }
}
