import { useRef, useState } from "react";
import type { OpenbotCatalogRequest } from "@t3tools/contracts/openbot-catalog";
import {
  EMPTY_CATALOG,
  catalogRecovered,
  catalogResult,
  catalogRequestValid,
  type CatalogActions,
} from "@t3tools/client-runtime/openbot/catalog";
import { useGT } from "gt-react-native";
export function useBotCatalog(actions: CatalogActions) {
  const gt = useGT();
  const [state, setState] = useState(EMPTY_CATALOG);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const latest = useRef(state);
  const store = (next: typeof state) => {
    latest.current = next;
    setState(next);
  };
  const run = async (request: OpenbotCatalogRequest) => {
    if (lock.current || !catalogRequestValid(request) || !actions.can(request)) return;
    const mutation =
      request.operation !== "registry.search" &&
      request.operation !== "registry.installed" &&
      request.operation !== "registry.status";
    if (mutation && uncertain) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const next = await actions
      .execute(request)
      .then((value) => catalogResult(latest.current, request, value))
      .catch(() => null);
    if (next) {
      store(next);
      setUncertain(mutation || (uncertain && !catalogRecovered(next)));
    } else {
      if (mutation) {
        setUncertain(true);
        store({ ...latest.current, installed: null, status: null, notice: null });
      }
      setError(
        mutation
          ? gt`The bot computer didn’t confirm this change. Check again before retrying.`
          : gt`The registry didn’t load. This bot engine may not support it, or you may need permission.`,
      );
    }
    lock.current = false;
    setBusy(false);
  };
  return { state, busy, error, uncertain, run };
}
