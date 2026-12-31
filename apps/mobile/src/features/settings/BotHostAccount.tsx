import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  accountCallbackQuery,
  decodeHostAccount,
  normalizeAccountCode,
  normalizeAccountEmail,
  type HostAccountView,
} from "@t3tools/client-runtime/openbot/host-account";
import {
  settingIsRead,
  settingRequest,
  settingsCapabilities,
} from "@t3tools/client-runtime/openbot/settings";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import { T, Var, msg, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Keyboard, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { openbot } from "../../state/openbot";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ExternalLink } from "./BotConnectionControls";
import { FormField, Muted, Problem } from "./BotFormParts";
import { BotSheetRow } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";

type Host = { environmentId: EnvironmentId; hostId: string };
type AccountAction =
  | "emailStart"
  | "emailVerify"
  | "retry"
  | "logout"
  | "companyOpen"
  | "companyComplete"
  | "cancel";

const readRequest = { operation: "settings.host-account.status", parameters: {} } as const;

/** The OpenBot account of one bot computer. Slack, Discord and Telegram connect through it. */
export function BotHostAccount({ environmentId, hostId }: Host) {
  const gt = useGT();
  const canRead = useAtomValue(
    openbot.settingsRead.permissionAtom(environmentId, { hostId, request: readRequest }),
  );
  const compatibility = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId,
      input: { hostId, request: { operation: "compatibility.read" } },
    }),
  );
  const enabled = canRead && settingsCapabilities(compatibility.data).includes("host-account-v1");
  const query = useEnvironmentQuery(
    enabled
      ? openbot.readFromHost({ environmentId, input: { hostId, request: readRequest } })
      : null,
  );
  if (!enabled) return null;
  const view = Option.getOrNull(Result.getSuccess(decodeHostAccount(query.data)));
  return (
    <SettingsSection>
      <BotSheetRow
        icon="person.crop.circle"
        label={gt`OpenBot account`}
        detail={
          view?.state.status === "signed_in"
            ? view.state.user.email
            : view
              ? gt`Not signed in`
              : undefined
        }
      >
        <AccountPanel
          environmentId={environmentId}
          hostId={hostId}
          view={view}
          loadError={query.error}
          refresh={query.refresh}
        />
      </BotSheetRow>
    </SettingsSection>
  );
}

function AccountPanel({
  environmentId,
  hostId,
  view,
  loadError,
  refresh,
}: Host & { view: HostAccountView | null; loadError: string | null; refresh: () => void }) {
  const gt = useGT();
  const allowed = useAtomValue(openbot.adminToHost.permissionAtom(environmentId));
  const admin = useAtomCommand(openbot.adminToHost, { reportFailure: false });
  const [pending, setPending] = useState<AccountAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const running = useRef(false);
  const state = view?.state;
  const flow = view?.flow;
  const elsewhere = state?.status === "company_sign_in" || state?.status === "signing_in";
  const check = useEffectEvent(refresh);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A company sign-in finishes in the browser; reread it until the bot computer reports the result.
  useEffect(() => {
    if (!elsewhere) return;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") check();
    }, 2000);
    return () => clearInterval(timer);
  }, [elsewhere]);

  const run = async (action: AccountAction, parameters: Schema.Json = {}) => {
    const request = settingRequest(`settings.host-account.${action}`, parameters);
    if (!request || settingIsRead(request) || running.current) return;
    running.current = true;
    setPending(action);
    setError(null);
    const result = await admin({ environmentId, input: { hostId, request } });
    if (result._tag === "Failure") setError(atomCommandFailureMessage(result));
    refresh();
    running.current = false;
    setPending(null);
  };
  const disabled = !allowed || pending !== null;

  if (!state)
    return loadError ? (
      <>
        <Problem>{loadError}</Problem>
        <Button label={gt`Try again`} onPress={refresh} />
      </>
    ) : (
      <Muted>
        <T>Loading…</T>
      </Muted>
    );

  const issue = "issue" in state ? state.issue?.message : undefined;
  const problem = (
    <Problem>
      {error ?? issue ?? (allowed ? null : gt`You need permission to change this.`)}
    </Problem>
  );

  if (state.status === "signed_in")
    return (
      <>
        <View className="gap-1 px-2">
          <Text className="font-t3-medium text-lg">{state.user.name ?? state.user.email}</Text>
          {state.user.name && <Text className="text-foreground-muted">{state.user.email}</Text>}
        </View>
        <Muted>
          <T>Slack, Discord and Telegram connect through this account.</T>
        </Muted>
        {problem}
        <Button
          label={gt`Sign out`}
          tone="danger"
          fullWidth
          loading={pending === "logout"}
          disabled={disabled}
          onPress={() =>
            Dialog.alert(
              m(msg("Sign out of OpenBot?")),
              m(msg("Slack, Discord and Telegram stop working for the bots on this computer.")),
              [
                { text: m(msg("Cancel")), style: "cancel" },
                {
                  text: m(msg("Sign out")),
                  style: "destructive",
                  onPress: () => void run("logout"),
                },
              ],
            )
          }
        />
      </>
    );

  if (state.status === "company_sign_in")
    return (
      <>
        <Text className="px-2">
          <T>
            <Var>{state.email}</Var> signs in with a company account. Finish signing in on its page.
          </T>
        </Text>
        <ExternalLink
          address={flow?.authorizeUrl ?? null}
          label={gt`Open sign-in page`}
          primary
          disabled={disabled}
          onFailure={() => setError(gt`Could not open the connection page.`)}
        />
        {flow?.callback && (
          <>
            <FormField
              label={gt`Browser address`}
              hint={gt`After you sign in, copy the address from your browser and paste it here.`}
              value={address}
              onChangeText={setAddress}
              editable={!disabled}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <Button
              label={gt`Finish signing in`}
              fullWidth
              loading={pending === "companyComplete"}
              disabled={disabled || !address.trim()}
              onPress={() => {
                const query = flow.callback && accountCallbackQuery(address, flow.callback);
                if (!query) {
                  setError(gt`That isn’t the address from this sign-in page.`);
                  return;
                }
                setAddress("");
                void run("companyComplete", { flowId: flow.id, callbackQuery: query });
              }}
            />
          </>
        )}
        {problem}
        <Button
          label={gt`Use another email`}
          tone="text"
          disabled={disabled}
          onPress={() => void (flow ? run("cancel", { flowId: flow.id }) : run("logout"))}
        />
      </>
    );

  if (state.status === "code_sent") {
    const normalized = normalizeAccountCode(code);
    const verify = () => {
      if (!normalized || !flow) return;
      Keyboard.dismiss();
      void run("emailVerify", {
        flowId: flow.id,
        challengeId: state.challengeId,
        code: normalized,
      });
    };
    return (
      <>
        <FormField
          label={gt`Code`}
          hint={gt`We sent a code to ${{ email: state.email }}.`}
          value={code}
          onChangeText={setCode}
          onSubmitEditing={verify}
          editable={!disabled}
          autoFocus
          autoCapitalize="characters"
          autoCorrect={false}
          textContentType="oneTimeCode"
          returnKeyType="go"
          maxLength={12}
          className="text-center text-2xl tracking-widest"
        />
        {problem}
        <Button
          label={gt`Sign in`}
          tone="primary"
          fullWidth
          loading={pending === "emailVerify"}
          disabled={disabled || !normalized || !flow}
          onPress={verify}
        />
        <View className="flex-row flex-wrap justify-between">
          <Button
            label={gt`Use another email`}
            tone="text"
            disabled={disabled}
            onPress={() => {
              setCode("");
              void (flow ? run("cancel", { flowId: flow.id }) : run("logout"));
            }}
          />
          <Button
            label={gt`Send a new code`}
            tone="text"
            loading={pending === "emailStart"}
            disabled={disabled}
            onPress={() => {
              setCode("");
              void run("emailStart", { email: state.email });
            }}
          />
        </View>
      </>
    );
  }

  if (state.status === "loading")
    return (
      <Muted>
        <T>Loading…</T>
      </Muted>
    );

  const send = () => {
    const value = normalizeAccountEmail(email);
    if (!value) {
      setError(gt`Enter a valid email address.`);
      return;
    }
    void run("emailStart", { email: value });
  };
  const unavailable = state.status === "error" && state.issue.code === "auth_api_unavailable";
  return (
    <>
      <Text className="px-2 text-foreground-muted">
        <T>
          Bots use this account to connect Slack, Discord and Telegram. Enter your email to sign in
          or create an account.
        </T>
      </Text>
      {!unavailable && (
        <FormField
          label={gt`Email`}
          value={email}
          onChangeText={setEmail}
          onSubmitEditing={send}
          editable={!disabled}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="emailAddress"
          autoComplete="email"
          returnKeyType="send"
          placeholder="you@example.com"
        />
      )}
      {problem}
      {unavailable ? (
        <Button
          label={gt`Try again`}
          fullWidth
          loading={pending === "retry"}
          disabled={disabled}
          onPress={() => void run("retry")}
        />
      ) : (
        <Button
          label={gt`Send sign-in code`}
          tone="primary"
          fullWidth
          loading={pending === "emailStart" || state.status === "signing_in"}
          disabled={disabled || !email.trim()}
          onPress={send}
        />
      )}
    </>
  );
}
