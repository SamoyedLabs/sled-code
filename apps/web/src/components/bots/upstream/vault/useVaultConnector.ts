import {
  OpenbotVaultBitwardenStatus,
  OpenbotVaultOnePasswordStatus,
  type OpenbotVaultRequest,
} from "@t3tools/contracts";
import type { VaultExecute } from "@t3tools/client-runtime/openbot/presentation";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

const decodeBitwarden = Schema.decodeUnknownSync(OpenbotVaultBitwardenStatus);
const decodeOnePassword = Schema.decodeUnknownSync(OpenbotVaultOnePasswordStatus);

/** Connects bots to a password manager: one request at a time, and none that outlives the panel. */
export function useVaultConnector(execute: VaultExecute) {
  const gt = useGT();
  const [onepassword, setOnepassword] = useState<typeof OpenbotVaultOnePasswordStatus.Type | null>(
    null,
  );
  const [bitwarden, setBitwarden] = useState<typeof OpenbotVaultBitwardenStatus.Type | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const lifetime = useRef(0);
  const alive = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Invalidate in-flight private responses when this host panel unmounts.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      lifetime.current += 1;
      lock.current = false;
    };
  }, []);
  const run = async (request: OpenbotVaultRequest) => {
    if (lock.current || !alive.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    const generation = lifetime.current;
    const success = await execute(request)
      .then((result) => {
        if (generation !== lifetime.current) return false;
        if (!result.ok) {
          setError(result.error);
          return false;
        }
        if (request.operation.startsWith("vault.onepassword.")) {
          setOnepassword(decodeOnePassword(result.value));
        } else {
          setBitwarden(decodeBitwarden(result.value));
        }
        return true;
      })
      .catch(() => {
        if (generation === lifetime.current) {
          setError(gt`The password manager didn’t answer. Try again.`);
        }
        return false;
      });
    // A run from before a remount must not unlock the run that replaced it.
    if (generation === lifetime.current) {
      lock.current = false;
      setBusy(false);
    }
    return success;
  };
  return { onepassword, bitwarden, busy, error, run };
}
