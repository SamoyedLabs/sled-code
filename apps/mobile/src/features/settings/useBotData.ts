import { useRef, useState } from "react";
import {
  sharedTables,
  hostedSites,
  dataFailure,
} from "@t3tools/client-runtime/openbot/presentation";
import type { DataActions, DataRequest } from "@t3tools/client-runtime/openbot/presentation";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react-native";

export function useBotData(actions: DataActions) {
  const gt = useGT();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Why one list is missing; the other can still show.
  const [missing, setMissing] = useState<{ tables: string | null; sites: string | null }>({
    tables: null,
    sites: null,
  });
  const [tables, setTables] = useState<ReturnType<typeof sharedTables>>(null);
  const [sites, setSites] = useState<ReturnType<typeof hostedSites>>(null);
  const read = async (kind: "tables" | "sites") => {
    const value = await actions.execute({ operation: `${kind}.list` });
    const next = kind === "tables" ? sharedTables(value) : hostedSites(value);
    if (kind === "tables") setTables(sharedTables(value));
    else setSites(hostedSites(value));
    const reason =
      dataFailure(value) ??
      (next ? null : gt`The bots on this computer need an update before this can show.`);
    setMissing((current) => ({ ...current, [kind]: reason }));
  };
  const run = async (action: () => Promise<string | null | void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const result = await settlePromise(action);
    setError(
      result._tag === "Success"
        ? (result.value ?? null)
        : gt`Couldn’t reach the bots on this computer. Try again.`,
    );
    lock.current = false;
    setBusy(false);
  };
  return {
    tables,
    sites,
    error,
    missing,
    busy,
    refresh: () =>
      void run(async () => {
        if (actions.canReadTables) await read("tables");
        if (actions.canReadSites) await read("sites");
      }),
    remove: (request: Extract<DataRequest, { operation: "tables.delete" | "sites.delete" }>) => {
      if (!actions.canDelete(request)) return;
      void run(async () => {
        const failure = dataFailure(await actions.execute(request));
        if (failure) return failure;
        await read(request.operation === "tables.delete" ? "tables" : "sites");
      });
    },
    openFailed: () => setError(gt`This phone could not open the website.`),
  };
}
