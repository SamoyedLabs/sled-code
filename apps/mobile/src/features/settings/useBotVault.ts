import { useEffect, useRef, useState } from "react";
import * as Schema from "effect/Schema";
import {
  OpenbotVaultState,
  OpenbotVaultCodes,
  OpenbotVaultSecret,
  OpenbotVaultOnePasswordStatus,
  OpenbotVaultBitwardenStatus,
  OpenbotVaultImportResult,
  type OpenbotVaultRequest,
} from "@t3tools/contracts/openbotVault";
import type { BotVaultCode } from "./BotVaultTwoStep";
import type { VaultExecute } from "@t3tools/client-runtime/openbot/presentation";
import { useGT } from "gt-react-native";
const decodeVaultBitwardenStatus = Schema.decodeUnknownSync(OpenbotVaultBitwardenStatus);
const decodeVaultImportResult = Schema.decodeUnknownSync(OpenbotVaultImportResult);
const decodeVaultOnePasswordStatus = Schema.decodeUnknownSync(OpenbotVaultOnePasswordStatus);
const decodeVaultSecret = Schema.decodeUnknownSync(OpenbotVaultSecret);
const decodeVaultCodes = Schema.decodeUnknownSync(OpenbotVaultCodes);
const decodeVaultState = Schema.decodeUnknownSync(OpenbotVaultState);
export function useBotVault(execute: VaultExecute) {
  const gt = useGT();
  const [state, setState] = useState<OpenbotVaultState | null>(null);
  const [onepassword, setOnepassword] = useState<typeof OpenbotVaultOnePasswordStatus.Type | null>(
    null,
  );
  const [bitwarden, setBitwarden] = useState<typeof OpenbotVaultBitwardenStatus.Type | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
  const run = async (
    request: OpenbotVaultRequest,
    consume?: (secret: string) => Promise<void> | void,
    receiveCodes?: (codes: typeof OpenbotVaultCodes.Type) => void,
  ) => {
    if (lock.current || !alive.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    // The list is read again right after an import, whose result should stay on screen.
    if (request.operation !== "vault.list") setNotice(null);
    const generation = lifetime.current;
    const success = await execute(request)
      .then(async (result) => {
        if (generation !== lifetime.current) return false;
        if (!result.ok) {
          setError(gt`The bot computer couldn’t do that. Try again.`);
          return false;
        }
        if (request.operation === "vault.reveal") {
          const secret = decodeVaultSecret(result.value);
          if (consume) await consume(secret.value);
        } else if (request.operation === "vault.codes") {
          receiveCodes?.(decodeVaultCodes(result.value));
        } else if (request.operation.startsWith("vault.onepassword."))
          setOnepassword(decodeVaultOnePasswordStatus(result.value));
        else if (request.operation.startsWith("vault.bitwarden."))
          setBitwarden(decodeVaultBitwardenStatus(result.value));
        else if (request.operation === "vault.import") {
          const counts = decodeVaultImportResult(result.value);
          setNotice(
            gt`Imported ${{ imported: counts.imported }}, skipped ${{ skipped: counts.skipped }}.`,
          );
        } else setState(decodeVaultState(result.value));
        return true;
      })
      .catch(() => {
        if (generation === lifetime.current)
          setError(gt`The vault didn’t answer as expected. Try again.`);
        return false;
      });
    // A run from before a remount must not unlock the run that replaced it.
    if (generation === lifetime.current) {
      lock.current = false;
      setBusy(false);
    }
    return success;
  };
  return {
    state,
    onepassword,
    bitwarden,
    busy,
    error,
    notice,
    run,
    getCode: async (version: "v3" | "v4", itemId: string) => {
      let code: BotVaultCode | null = null;
      await run({ operation: "vault.codes", version }, undefined, ({ codes }) => {
        const selected = codes.find((entry) => entry.id === itemId);
        if (selected)
          code = {
            code: selected.code,
            period: selected.period,
            expiresAt: Date.now() + selected.remainingMs,
          };
      });
      return code;
    },
    isActive: () => alive.current,
    clearState: () => setState(null),
  };
}
export type VaultController = ReturnType<typeof useBotVault>;
