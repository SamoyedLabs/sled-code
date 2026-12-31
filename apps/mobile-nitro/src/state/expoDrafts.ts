import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextRecord } from "@t3tools/contracts/composerContext";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ComposerDraft } from "./composerDrafts.ts";

const NEW_TASK_PREFIX = "new-task:";

const Context = Schema.Struct({ records: Schema.Array(Schema.Unknown) });

const Workspace = {
  branch: Schema.NullOr(Schema.String),
  startFromOrigin: Schema.optional(Schema.Boolean),
  pullRequestReference: Schema.optional(Schema.String),
  repositories: Schema.optional(Schema.Array(Schema.String)),
};
const WorkspaceMode = Schema.Literals(["local", "worktree"]);

const Message = {
  text: Schema.String,
  context: Schema.optional(Context),
  modelSelection: Schema.optional(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
};
const ExpoDraft = Schema.Struct({
  ...Message,
  workspaceSelection: Schema.optional(Schema.Struct({ mode: WorkspaceMode, ...Workspace })),
  project: Schema.optional(Schema.Struct({ environmentId: EnvironmentId, projectId: ProjectId })),
});
const ExpoQueuedMessage = Schema.Struct({
  ...Message,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  createdAt: Schema.String,
  creation: Schema.optional(
    Schema.Struct({ projectId: ProjectId, workspaceMode: WorkspaceMode, ...Workspace }),
  ),
});
const decodeDraftsFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ drafts: Schema.Record(Schema.String, Schema.Unknown) })),
);
const decodeDraft = Schema.decodeUnknownOption(ExpoDraft);
const decodeQueuedMessage = Schema.decodeUnknownOption(Schema.fromJsonString(ExpoQueuedMessage));
const decodeRecord = Schema.decodeUnknownOption(ComposerContextRecord);

type Workspace = {
  readonly branch: string | null;
  readonly startFromOrigin?: boolean | undefined;
  readonly pullRequestReference?: string | undefined;
  readonly repositories?: ReadonlyArray<string> | undefined;
};

function content(message: Pick<typeof ExpoDraft.Type, "text" | "context">) {
  const attached = (message.context?.records ?? []).flatMap((record) =>
    Option.toArray(decodeRecord(record)),
  );
  const known = new Set(attached.map((record) => record.contextId));
  // Chips of files and images named only an attachment, which stays behind.
  const text = replaceComposerContextReferences(message.text, (reference) =>
    known.has(reference.contextId) ? reference.source : "",
  );
  const named = new Set(collectComposerContextReferences(text).map((ref) => ref.contextId));
  return { text, records: attached.filter((record) => named.has(record.contextId)) };
}

function newChat(
  message: Pick<typeof ExpoDraft.Type, "modelSelection" | "runtimeMode">,
  target: Pick<NonNullable<ComposerDraft["newChat"]>, "environmentId" | "projectId" | "threadId">,
  workspaceMode: "local" | "worktree" | null,
  workspace: Workspace | undefined,
): Pick<ComposerDraft, "newChat" | "newChatFromCache" | "newChatPicks"> {
  return {
    newChat: {
      ...target,
      workspaceMode,
      baseBranch: workspace?.branch ?? null,
      startFromOrigin: workspace?.startFromOrigin ?? null,
      repositories: workspace?.repositories ?? null,
      ...(workspace?.pullRequestReference === undefined
        ? {}
        : { pullRequestReference: workspace.pullRequestReference }),
    },
    newChatFromCache: true,
    newChatPicks: {
      ...(message.modelSelection ? { modelSelection: message.modelSelection } : {}),
      ...(message.runtimeMode ? { runtimeMode: message.runtimeMode } : {}),
      attachments: [],
    },
  };
}

/**
 * apps/mobile's saved drafts and unsent messages as this app's drafts. An unsent message comes back
 * as a draft for the user to send: the old app may have been replaced just after the server took it.
 */
function convertExpoDrafts(
  draftsFile: string | undefined,
  queuedMessages: ReadonlyArray<string>,
): Record<string, ComposerDraft> {
  const drafts: Record<string, ComposerDraft> = {};
  const queued = queuedMessages
    .flatMap((raw) => Option.toArray(decodeQueuedMessage(raw)))
    .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
  const add = (key: string, draft: ComposerDraft) => {
    if (draft.text.trim() === "") return;
    const earlier = drafts[key];
    drafts[key] = earlier
      ? {
          ...draft,
          ...earlier,
          text: `${earlier.text}\n\n${draft.text}`,
          records: [
            ...earlier.records,
            ...draft.records.filter(
              (record) => !earlier.records.some((saved) => saved.contextId === record.contextId),
            ),
          ],
        }
      : draft;
  };

  for (const message of queued) {
    const { environmentId, threadId, creation } = message;
    add(`${environmentId}:${threadId}`, {
      ...content(message),
      ...(creation
        ? newChat(
            message,
            { environmentId, threadId, projectId: creation.projectId },
            creation.workspaceMode,
            creation,
          )
        : {}),
    });
  }

  const file = draftsFile === undefined ? Option.none() : decodeDraftsFile(draftsFile);
  for (const [key, value] of Object.entries(Option.isSome(file) ? file.value.drafts : {})) {
    const decoded = decodeDraft(value);
    if (Option.isNone(decoded) || key.includes("~queued-edit~")) continue;
    const draft = decoded.value;
    if (!key.startsWith(NEW_TASK_PREFIX)) {
      add(key, content(draft));
    } else if (draft.project) {
      const threadId = ThreadId.make(key.slice(NEW_TASK_PREFIX.length));
      add(`${draft.project.environmentId}:${threadId}`, {
        ...content(draft),
        ...newChat(
          draft,
          { ...draft.project, threadId },
          draft.workspaceSelection?.mode ?? null,
          draft.workspaceSelection,
        ),
      });
    }
  }
  return drafts;
}

/** `T3ExpoUpgrade.swift`'s copy of both, each still the text of its own file. */
const ExpoDrafts = Schema.Struct({
  drafts: Schema.optional(Schema.String),
  queued: Schema.Array(Schema.String),
});
const decodeCopy = Schema.decodeUnknownOption(Schema.fromJsonString(ExpoDrafts));

/** What apps/mobile had saved, from that copy. */
export function decodeExpoDrafts(raw: string | undefined): Record<string, ComposerDraft> {
  const saved = raw === undefined ? Option.none() : decodeCopy(raw);
  return Option.isSome(saved) ? convertExpoDrafts(saved.value.drafts, saved.value.queued) : {};
}
