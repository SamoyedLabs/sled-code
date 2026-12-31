import { expect, it } from "@effect/vitest";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { decodeExpoDrafts } from "./expoDrafts.ts";

const environmentId = EnvironmentId.make("env");
const record = threadContextRecord({ environmentId, threadId: ThreadId.make("other") }, "Build");
const chip = formatComposerContextReference(record);
const modelSelection = { instanceId: "codex", model: "gpt-5" };

const queued = (fields: object) =>
  JSON.stringify({
    schemaVersion: 4,
    environmentId,
    messageId: "message",
    commandId: "command",
    attachments: [],
    ...fields,
  });

it("keeps the text apps/mobile had not sent, with unsent messages ahead of the draft", () => {
  const drafts = decodeExpoDrafts(
    JSON.stringify({
      drafts: JSON.stringify({
        schemaVersion: 1,
        drafts: {
          "env:thread": {
            text: `draft ${chip} [shot.png](t3-context://v1/image/att-1)`,
            context: { version: 1, records: [record] },
            attachments: [],
          },
          "env:thread~queued-edit~run": {
            text: "an edit that ended with the app",
            attachments: [],
          },
          "env:broken": { attachments: [] },
          "new-task:one": {
            text: "new task",
            attachments: [],
            modelSelection,
            project: { environmentId, projectId: "project", createdAt: "2026-12-01T00:00:00.000Z" },
            workspaceSelection: { mode: "worktree", branch: "main", worktreePath: null },
          },
        },
      }),
      queued: [
        queued({ threadId: "thread", text: "second", createdAt: "2026-12-02T00:00:00.000Z" }),
        queued({ threadId: "thread", text: "first", createdAt: "2026-12-01T00:00:00.000Z" }),
        queued({
          threadId: "offline",
          text: "started offline",
          createdAt: "2026-12-01T00:00:00.000Z",
          creation: {
            projectId: "project",
            workspaceMode: "local",
            branch: null,
            worktreePath: null,
          },
        }),
        "not json",
      ],
    }),
  );

  expect(drafts["env:thread"]).toEqual({
    text: `first\n\nsecond\n\ndraft ${chip} `,
    records: [record],
  });
  expect(drafts["env:offline"]).toMatchObject({
    text: "started offline",
    newChat: { projectId: "project", threadId: "offline", workspaceMode: "local" },
  });
  expect(drafts["env:one"]).toMatchObject({
    text: "new task",
    newChat: {
      threadId: "one",
      projectId: "project",
      workspaceMode: "worktree",
      baseBranch: "main",
    },
    newChatPicks: { modelSelection, attachments: [] },
  });
  expect(Object.keys(drafts)).toHaveLength(3);
});
