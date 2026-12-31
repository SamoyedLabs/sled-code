import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import {
  OpenbotEventActivity,
  OpenbotEventReceipt,
  type OpenbotEventAdminRequest,
} from "@t3tools/contracts/openbotEvents";
import type { OpenbotRoutineFlowCommand } from "@t3tools/contracts/openbotRoutineFlows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  channelList,
  workflowAgents,
  routineFlowCanvas,
  routineRows,
  routineSummaries,
  eventRoutineDraft,
  eventRoutineRequest,
} from "@t3tools/client-runtime/openbot/presentation";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT } from "gt-react-native";

type RoutineRequest = Extract<OpenbotEventAdminRequest, { operation: "events.save" }>;
export type RoutineForm = Omit<RoutineRequest, "operation" | "owner" | "includeOneTime">;
export type RoutineOwner = RoutineRequest["owner"];
export type BotRoutineEditTarget = { owner: RoutineOwner; routineId: string };
const decodeStatus = Schema.decodeUnknownOption(
  Schema.Struct({ supported: Schema.Boolean, connected: Schema.Boolean }),
);
const decodeEndpoint = Schema.decodeUnknownOption(
  Schema.Struct({
    webhookUrl: Schema.NullOr(Schema.String),
    relayService: Schema.optional(Schema.Literal("sled-connect")),
  }),
);
const decodeActivity = Schema.decodeUnknownOption(Schema.Array(OpenbotEventActivity));
const decodeRuns = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      scheduledFor: Schema.String,
      status: Schema.String,
      error: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeReceipt = Schema.decodeUnknownOption(OpenbotEventReceipt);
const decodeSecret = Schema.decodeUnknownOption(
  Schema.Struct({ secret: Schema.NullOr(Schema.String) }),
);
const decodeSaved = Schema.decodeUnknownOption(
  Schema.Struct({
    routine: Schema.Struct({
      id: Schema.String,
      owner: Schema.Struct({ kind: Schema.String, id: Schema.String }),
    }),
  }),
);
export function useBotRoutineDiscovery(environmentId: EnvironmentId, hostId: string) {
  const agents = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "agent.list" } },
    }),
  );
  const channels = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "channel.list" } },
    }),
  );
  return {
    agents: workflowAgents(agents.data),
    channels: (channelList(channels.data) ?? []).filter((channel) => !channel.archived),
    error: agents.error ?? channels.error,
    refresh: () => {
      agents.refresh();
      channels.refresh();
    },
  };
}
export function newRoutineForm(kind: "schedule" | "webhook"): RoutineForm {
  const common = {
    name: "",
    instruction: "",
    active: true,
    timezone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    limitPolicy: "wait",
  } as const;
  return kind === "schedule"
    ? {
        ...common,
        missedPolicy: "run-once",
        trigger: { kind: "schedule", schedule: { kind: "daily", time: "09:00" } },
      }
    : {
        ...common,
        missedPolicy: "skip",
        trigger: { kind: "webhook", eventType: null, filters: [] },
      };
}
function savedForm(row: unknown, owner: RoutineOwner): RoutineForm | null {
  const draft = eventRoutineDraft(row);
  const request = draft === null ? null : eventRoutineRequest(draft, owner);
  if (!request) return null;
  const { operation: _operation, owner: _owner, ...form } = request;
  return form;
}
/** Where outside services send events for one routine, and what arrived. */
type RoutineEndpoint = {
  readonly url: string | null;
  readonly connected: boolean;
  readonly activity: readonly (typeof OpenbotEventActivity.Type)[];
};
export function useBotRoutineEditor({
  environmentId,
  hostId,
  owner,
  routineId: initialId,
}: {
  environmentId: EnvironmentId;
  hostId: string;
  owner: RoutineOwner | null;
  routineId: string | null;
}) {
  const gt = useGT();
  const [routineId, setRoutineId] = useState(initialId);
  const [form, setForm] = useState<RoutineForm>(() => newRoutineForm("schedule"));
  const [saved, setSaved] = useState<RoutineForm | null>(null);
  // "locked" is a routine this phone can't edit without losing part of it, or one whose last save
  // may or may not have gone through.
  const [phase, setPhase] = useState<"loading" | "ready" | "locked" | "missing">(
    initialId === null ? "ready" : "loading",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState<RoutineEndpoint | null>(null);
  const lock = useRef(false);
  const canAdmin = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: { operation: "events.status" },
    }),
  );
  const canRun = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, {
      hostId,
      request: {
        operation: "events.test",
        owner: { kind: "agent", id: "permission" },
        id: "permission",
      },
    }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const runs = useEnvironmentQuery(
    owner && routineId
      ? openbot.readFromHost({
          environmentId,
          input: {
            hostId,
            request:
              owner.kind === "agent"
                ? { operation: "routine.runs", agentId: owner.id, routineId }
                : {
                    operation: "channel.routine.runs",
                    channelId: owner.id,
                    routineId,
                    limit: 20,
                  },
          },
        })
      : null,
  );
  const send = async (request: OpenbotEventAdminRequest) => {
    const response = await admin({ environmentId, input: { hostId, request } });
    if (response._tag === "Failure") throw squashAtomCommandFailure(response);
    return response.value;
  };
  const exclusive = async <A>(action: () => Promise<A>): Promise<A | null> => {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    const settled = await settlePromise(action);
    lock.current = false;
    setBusy(false);
    if (settled._tag === "Success") return settled.value;
    const failure = squashAtomCommandFailure(settled);
    setError(failure instanceof Error ? failure.message : String(failure));
    return null;
  };
  const loadEndpoint = async (target: RoutineOwner, id: string) => {
    const address = Option.getOrNull(
      decodeEndpoint(await send({ operation: "events.configuration", owner: target, id })),
    );
    const status =
      address?.relayService === "sled-connect"
        ? null
        : Option.getOrNull(decodeStatus(await send({ operation: "events.status" })));
    const activity = decodeActivity(
      await send({ operation: "events.activity", owner: target, routineId: id, limit: 10 }),
    );
    setEndpoint({
      url: address?.webhookUrl ?? null,
      connected: status?.connected ?? true,
      activity: Option.getOrElse(activity, () => []),
    });
  };
  const load = () =>
    exclusive(async () => {
      if (!owner || !routineId) return;
      const row = routineRows(await send({ operation: "events.list", owner })).find(
        (entry) => entry.id === routineId,
      );
      if (!row) {
        setPhase("missing");
        return;
      }
      const next = savedForm(row, owner);
      if (!next) {
        setForm((current) => ({ ...current, name: String(row.name ?? "") }));
        setPhase("locked");
        return;
      }
      setForm(next);
      setSaved(next);
      setPhase("ready");
      if (next.trigger.kind === "webhook") await loadEndpoint(owner, routineId);
    });
  const request =
    owner && phase === "ready" && form.name.trim() && form.instruction.trim()
      ? eventRoutineRequest(
          JSON.stringify({ ...form, name: form.name.trim(), instruction: form.instruction.trim() }),
          owner,
        )
      : null;
  const save = () =>
    exclusive(async () => {
      if (!request || !owner) return null;
      // A failed creation may still have reached the computer, so it can't be sent twice.
      if (!request.id) setPhase("locked");
      const value = await send(request);
      const result = Option.getOrNull(decodeSaved(value));
      if (
        !result ||
        result.routine.owner.kind !== owner.kind ||
        result.routine.owner.id !== owner.id
      ) {
        setPhase("locked");
        throw new Error(
          gt`Saved, but the routine could not be read back. Close and open it again.`,
        );
      }
      const { id } = result.routine;
      const { operation: _operation, owner: _owner, ...next } = { ...request, id };
      setRoutineId(id);
      setForm(next);
      setSaved(next);
      setPhase("ready");
      const created = Option.getOrNull(decodeSecret(value))?.secret ?? null;
      setSecret(created);
      if (created) await loadEndpoint(owner, id);
      return { closes: created === null };
    });
  const withRoutine = <A>(action: (target: RoutineOwner, id: string) => Promise<A>) =>
    exclusive(async () => (owner && routineId ? action(owner, routineId) : null));
  return {
    routineId,
    form,
    patch: (fields: Partial<RoutineForm>) => setForm((current) => ({ ...current, ...fields })),
    phase,
    busy,
    error,
    notice,
    secret,
    endpoint,
    canAdmin,
    canRun,
    load: () => void load(),
    canSave: canAdmin && canRun && !busy && request !== null,
    dirty: saved === null || JSON.stringify(saved) !== JSON.stringify(form),
    save,
    runs: Option.getOrElse(decodeRuns(runs.data), () => []),
    runNow: () =>
      void withRoutine(async (target, id) => {
        await send({ operation: "events.test", owner: target, id });
        setNotice(gt`Started.`);
        runs.refresh();
      }),
    sendTestEvent: () =>
      void withRoutine(async (target, id) => {
        const receipt = Option.getOrNull(
          decodeReceipt(await send({ operation: "events.sendTest", owner: target, id })),
        );
        setNotice(
          receipt?.status === "ignored"
            ? gt`The test event arrived, but this routine ignored it.`
            : gt`The test event arrived and the bot started.`,
        );
        runs.refresh();
        await loadEndpoint(target, id);
      }),
    newSecret: () =>
      void withRoutine(async (target, id) => {
        const value = await send({ operation: "events.rotateSecret", owner: target, id });
        setSecret(Option.getOrNull(decodeSecret(value))?.secret ?? null);
      }),
    remove: () =>
      withRoutine(async (target, id) => {
        await send({ operation: "events.delete", owner: target, id });
        return true;
      }),
  };
}
export function useBotRoutineFlows(environmentId: EnvironmentId, hostId: string, agentId: string) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    agentId
      ? openbot.readFromHost({
          environmentId,
          input: { hostId, request: { operation: "routineFlow.canvas", agentId } },
        })
      : null,
  );
  const canWrite = useAtomValue(openbot.writeToHost.permissionAtom(environmentId));
  const write = useAtomCommand(openbot.writeToHost, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const act = async (request: OpenbotRoutineFlowCommand) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    const settled = await settlePromise(async () => {
      const response = await write({ environmentId, input: { hostId, request } });
      query.refresh();
      return response._tag === "Success";
    });
    const done = settled._tag === "Success" && settled.value;
    if (!done)
      setError(gt`That didn’t work. Bots can’t pass answers in a circle, and both must be yours.`);
    lock.current = false;
    setBusy(false);
    return done;
  };
  return {
    canvas: routineFlowCanvas(query.data),
    error: error ?? query.error,
    refresh: query.refresh,
    busy,
    canWrite,
    act,
  };
}

/**
 * One bot's or group's routines. The plain read leaves out routines that events start, so it only
 * says when to ask for the full list, and stands in for it where the phone may not ask.
 */
export function useBotRoutineList(
  environmentId: EnvironmentId,
  hostId: string,
  owner: RoutineOwner,
) {
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: {
        hostId,
        request:
          owner.kind === "agent"
            ? { operation: "routine.list", agentId: owner.id }
            : { operation: "channel.routines", channelId: owner.id },
      },
    }),
  );
  const request = { operation: "events.list" as const, owner };
  const allowed = useAtomValue(
    openbot.adminToHost.permissionAtom(environmentId, { hostId, request }),
  );
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [full, setFull] = useState<ReturnType<typeof routineSummaries>>(null);
  const [failed, setFailed] = useState(false);
  const read = useEffectEvent(() => admin({ environmentId, input: { hostId, request } }));
  const { successResult } = query;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the full list from the bot computer each time the live read reports a change.
  useEffect(() => {
    if (!allowed || !successResult) return;
    let current = true;
    void read().then((result) => {
      if (!current) return;
      const listed = result._tag === "Success" ? routineSummaries(result.value) : null;
      setFailed(listed === null);
      if (listed) setFull(listed);
    });
    return () => {
      current = false;
    };
  }, [allowed, successResult]);
  const waiting = allowed && !failed && full === null;
  return {
    routines: full ?? (waiting ? null : routineSummaries(query.data)),
    error: query.error,
    refresh: query.refresh,
  };
}
