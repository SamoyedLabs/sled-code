import { DiscordAccess } from "./DiscordAccess";
/* oxlint-disable shadcn/no-unknown-classes -- Source GitHubConnectorPanel, ChannelPage/ChannelParts and Slack/Telegram panels. */
import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import type { OpenbotAdminRequest } from "@t3tools/contracts/openbotApi";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  botConnectionAgents,
  botConnectionUrl,
  botMessagingGrant,
  botMessagingOrchestrator,
  botMessagingOrchestratorRequest,
  type BotMessagingPlatform,
} from "@t3tools/client-runtime/openbot/presentation";
import { Copy, ExternalLink, Lock, Check } from "lucide-react";
import { useBotConnections } from "../../../settings/useBotConnections";
import { openbot } from "../../../../state/openbot";
import { useEnvironmentQuery } from "../../../../state/query";
import { DetailHeader } from "../marketplace/MarketplaceParts";
import type { MarketplaceApp } from "../marketplace/marketplace-model";
import {
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SourceButton,
} from "../settings/SettingsParts";
import { SourceConfirmDialog } from "../data/SourceConfirmDialog";
import { t } from "../vault/connector-text";
import { GitHubMark, SlackMark, DiscordMark, TelegramMark, WhatsAppMark } from "./BrandMarks";
import type { McpExecute } from "./SourceMcpRelay";
import "../OpenbotSidebarDeleteDialog.css";
import "./github-connector.css";
import "./slack-integration.css";
import "./integration-layout.css";
import { T, Var, useGT } from "gt-react";
type Props = {
  environmentId: EnvironmentId;
  hostId: string;
  hostName: string;
  execute: McpExecute;
  allowed: boolean;
  revision: unknown;
  onSignIn?: (() => void) | undefined;
};
type Controller = ReturnType<typeof useBotConnections>;
function useController(execute: McpExecute) {
  const gt = useGT();
  return useBotConnections(async (request) => {
    try {
      return { ok: true, value: await execute(request) };
    } catch (cause) {
      return {
        ok: false,
        error: cause instanceof Error ? cause.message : gt`Could not update the connection.`,
      };
    }
  });
}
function Link({
  url,
  variant = "outline",
  children,
}: {
  url: string | null | undefined;
  variant?: "outline" | "default";
  children: ReactNode;
}) {
  const safe = botConnectionUrl(url ?? null);
  return safe ? (
    <a
      className={`ui-button ui-button-variant-${variant} ui-button-size-sm`}
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ExternalLink size={14} />
    </a>
  ) : null;
}
function Failure({
  error,
  retry,
  onSignIn,
}: {
  error: string | null;
  retry: () => void;
  onSignIn?: (() => void) | undefined;
}) {
  const signIn = error?.startsWith("Sign in to OpenBot") ? onSignIn : undefined;
  return error ? (
    <div className="ui-alert" data-tone="warning" role="alert">
      <div className="ui-alert-content">
        <p className="ui-alert-description">{error}</p>
      </div>
      <div className="ui-alert-actions">
        <SourceButton onClick={signIn ?? retry}>
          {signIn ? <T>Sign in</T> : <T>Retry</T>}
        </SourceButton>
      </div>
    </div>
  ) : null;
}
export function Wizard({
  title,
  description,
  children,
  close,
  closeLabel,
  busy = false,
}: {
  title: string;
  description: string;
  children: ReactNode;
  close: () => void;
  closeLabel?: string;
  busy?: boolean;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <Dialog.Portal>
        <div className="openbot-react">
          <Dialog.Viewport className="ui-dialog-overlay integration-dialog-backdrop">
            <Dialog.Popup className="integration-wizard-dialog">
              <div className="integration-wizard">
                <header className="integration-wizard-head">
                  <Dialog.Title className="ui-heading" data-size="md">
                    {title}
                  </Dialog.Title>
                  <Dialog.Description className="ui-text" data-variant="caption" data-tone="muted">
                    {description}
                  </Dialog.Description>
                </header>
                <div className="integration-wizard-body">{children}</div>
                <footer className="integration-wizard-foot">
                  <SourceButton variant="ghost" disabled={busy} onClick={close}>
                    {closeLabel ?? <T>Close</T>}
                  </SourceButton>
                </footer>
              </div>
            </Dialog.Popup>
          </Dialog.Viewport>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Stepper({ labels, current }: { labels: readonly string[]; current: number }) {
  return (
    <ol className="integration-stepper">
      {labels.map((label, index) => (
        <li
          key={label}
          className="integration-step"
          data-state={index < current ? "done" : index === current ? "current" : "next"}
        >
          <span className="integration-step-index">{index < current ? <Check /> : index + 1}</span>
          <span className="marketplace-visually-hidden">{label}</span>
        </li>
      ))}
    </ol>
  );
}
function useGithub(props: Props) {
  const gt = useGT();
  const c = useController(props.execute),
    [dialog, setDialog] = useState(false),
    [copied, setCopied] = useState(false),
    [confirm, setConfirm] = useState(false);
  const state = c.state.github,
    connected = state?.state === "connected",
    pending = state?.state === "pending";
  const readRepositories = async () => {
    await c.run([{ operation: "connector.github.repositories" }]);
  };
  const refresh = async () => {
    await c.run([{ operation: "connector.github.status" }]);
    if (connected) await readRepositories();
  };
  const read = useEffectEvent(refresh);
  const readConnected = useEffectEvent(readRepositories);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the host's current GitHub state; no sign-in starts on mount.
  useEffect(() => {
    void props.revision;
    if (props.allowed) void read();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A configuration notification invalidates this external host read.
  }, [props.allowed, props.revision]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- GitHub's repositories are readable only once the host reports a connected account.
  useEffect(() => {
    if (connected) void readConnected();
  }, [connected]);
  const poll = useEffectEvent(() => c.poll({ operation: "connector.github.status" }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A pending host device sign-in needs status reads until it ends.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void poll(), 1500);
    return () => clearInterval(timer);
  }, [pending]);
  const connect = async () => {
    setDialog(true);
    setCopied(false);
    if (!pending) await c.run([{ operation: "connector.github.connect" }]);
  };
  const close = async () => {
    setDialog(false);
    if (!connected && (pending || c.busy)) await c.run([{ operation: "connector.github.cancel" }]);
    await refresh();
  };
  const status: MarketplaceApp["status"] =
    state?.state === "pending"
      ? "connecting"
      : state?.state === "expired" || (connected && c.error)
        ? "attention"
        : connected
          ? "connected"
          : "idle";
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      c.setError(gt`Could not copy the code.`);
    }
  };
  const app: MarketplaceApp = {
    id: "github",
    name: "GitHub",
    tagline: "Repositories, issues and pull requests",
    category: "coding",
    icon: <GitHubMark />,
    status,
    ...(props.allowed && state?.available && state.state !== "connected" ? { connect } : {}),
    detail: (
      <GithubPage
        c={c}
        hostName={props.hostName}
        allowed={props.allowed}
        status={status}
        connect={connect}
        refresh={refresh}
        dialogOpen={dialog}
        disconnect={() => setConfirm(true)}
      />
    ),
  };
  const overlay = (
    <>
      {dialog && (
        <Wizard
          title={t("connector.github.connect")}
          description={
            connected
              ? t("connector.github.repositoriesDescription")
              : t("connector.github.pendingDescription")
          }
          closeLabel={connected ? t("connector.github.done") : t("connector.github.cancel")}
          close={() => void close()}
        >
          <Stepper
            labels={[t("connector.github.stepSignIn"), t("connector.github.stepConnected")]}
            current={state?.state === "connected" ? 1 : 0}
          />
          {connected ? (
            <div className="github-connector-done">
              <GitHubMark />
              <div>
                <strong>{t("connector.github.connectedAs", { login: state.login ?? "" })}</strong>
              </div>
              <Link url={state.installUrl}>{t("connector.github.chooseRepositories")}</Link>
            </div>
          ) : pending && state.userCode ? (
            <>
              <div className="github-connector-center">
                <output className="github-connector-code" aria-label={state.userCode}>
                  {Array.from(state.userCode, (character, index) => (
                    <span
                      className="github-connector-code-char"
                      data-separator={character === "-" ? "true" : undefined}
                      key={`${index}:${character}`}
                    >
                      {character}
                    </span>
                  ))}
                </output>
              </div>
              <div className="github-connector-waiting">
                <SourceButton onClick={() => void copy(state.userCode ?? "")}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? t("connector.github.codeCopied") : t("connector.github.copyCode")}
                </SourceButton>
                <Link variant="default" url={state.verificationUri}>
                  {t("connector.github.openGitHub")}
                </Link>
              </div>
              <p
                className="ui-text github-connector-waiting"
                data-variant="caption"
                data-tone="muted"
                role="status"
              >
                {t("connector.github.waiting")}…
              </p>
            </>
          ) : c.busy ? (
            <div className="github-connector-center">
              <p className="ui-text" data-variant="caption" data-tone="muted" role="status">
                <T>Getting a code from GitHub…</T>
              </p>
            </div>
          ) : (
            !c.error && (
              <Failure
                error={state?.error ?? gt`This code has expired.`}
                retry={() => void connect()}
              />
            )
          )}
          <Failure error={c.error} retry={() => void connect()} />
        </Wizard>
      )}
      <SourceConfirmDialog
        open={confirm}
        title={t("connector.github.disconnectTitle")}
        description={t("connector.github.disconnectSummary")}
        confirmLabel={t("connector.github.disconnect")}
        pending={c.busy}
        error={c.error}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          if (await c.run([{ operation: "connector.github.disconnect" }])) setConfirm(false);
        }}
      />
    </>
  );
  return { app, overlay };
}
function GithubPage({
  c,
  hostName,
  allowed,
  status,
  connect,
  refresh,
  dialogOpen,
  disconnect,
}: {
  c: Controller;
  hostName: string;
  allowed: boolean;
  status: MarketplaceApp["status"];
  connect: () => Promise<void>;
  refresh: () => Promise<void>;
  dialogOpen: boolean;
  disconnect: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const state = c.state.github,
    rows = c.state.repositories?.repositories.filter((row) =>
      row.fullName.toLowerCase().includes(query.trim().toLowerCase()),
    );
  return (
    <div className="integration-page github-connector">
      <DetailHeader
        name="GitHub"
        logo={<GitHubMark />}
        subtitle={t("connector.github.descriptionHost", { host: hostName })}
        status={state && !state.available ? "unavailable" : status}
        statusLabel={
          !state
            ? c.error
              ? gt`Connection unknown`
              : gt`Loading connection…`
            : !state.available
              ? gt`Unavailable`
              : status === "connected"
                ? gt`Connected`
                : status === "connecting"
                  ? gt`Connecting`
                  : status === "attention"
                    ? gt`Needs attention`
                    : gt`Not connected`
        }
        actions={
          allowed && state?.available && state.state !== "connected" ? (
            <SourceButton
              variant="default"
              disabled={c.busy && status !== "connecting"}
              onClick={() => void connect()}
            >
              {status === "connecting"
                ? gt`Show code`
                : state.state === "expired"
                  ? gt`Reconnect`
                  : gt`Connect GitHub`}
            </SourceButton>
          ) : null
        }
      />
      <Failure
        error={
          !allowed
            ? gt`You do not have permission to manage this connection.`
            : dialogOpen
              ? null
              : c.error
        }
        retry={() => void refresh()}
      />
      {state && !state.available && (
        <p className="integration-card-note">
          <T>GitHub isn’t set up on this computer.</T>
        </p>
      )}
      {state?.state === "expired" && (
        <div className="ui-alert" data-tone="warning">
          <strong>{t("connector.github.expiredTitle")}</strong>
          <p>{t("connector.github.expiredDescription", { login: state.login ?? "" })}</p>
        </div>
      )}
      {(state?.state === "connected" || state?.state === "expired") && (
        <SettingsSection title={t("connector.github.accountTitle")}>
          <SettingsCard>
            <SettingsRow title={`@${state.login ?? ""}`} />
          </SettingsCard>
        </SettingsSection>
      )}
      {state?.state === "connected" && (
        <SettingsSection
          title={t("connector.github.repositoriesTitle")}
          description={t("connector.github.repositoriesDescription")}
          actions={<Link url={state.installUrl}>{t("connector.github.chooseRepositories")}</Link>}
        >
          <SettingsCard>
            <div className="integration-card-body">
              <input
                className="ui-input"
                type="search"
                aria-label={gt`Filter repositories`}
                placeholder={gt`Filter ${{ value: c.state.repositories?.total ?? 0 }} repositories`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {!rows ? (
              <p className="integration-card-note">
                <T>Reading repositories…</T>
              </p>
            ) : rows.length ? (
              rows.map((row) => (
                <SettingsRow key={row.fullName} title={row.fullName}>
                  {row.private && (
                    <span className="z-badge">
                      <Lock size={12} />
                      <T>Private</T>
                    </span>
                  )}
                </SettingsRow>
              ))
            ) : (
              <p className="integration-card-note">
                {query
                  ? gt`No repository matches “${{ query }}”.`
                  : t("connector.github.noRepositories")}
              </p>
            )}
          </SettingsCard>
        </SettingsSection>
      )}
      {state && (state.state === "connected" || state.state === "expired") && (
        <SettingsSection title={gt`Danger zone`}>
          <SettingsCard>
            <SettingsRow
              title={t("connector.github.disconnectTitle")}
              description={t("connector.github.disconnectSummary")}
            >
              <SourceButton
                variant="destructive-ghost"
                disabled={!allowed || c.busy}
                onClick={disconnect}
              >
                {t("connector.github.disconnect")}
              </SourceButton>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
    </div>
  );
}
const NAMES = { slack: "Slack", discord: "Discord", telegram: "Telegram" };
const MARKS = { slack: SlackMark, discord: DiscordMark, telegram: TelegramMark };
function useMessaging(props: Props, platform: BotMessagingPlatform) {
  const gt = useGT();
  const c = useController(props.execute),
    [dialog, setDialog] = useState(false),
    [callback, setCallback] = useState(""),
    [callbackRefused, setCallbackRefused] = useState(false),
    [place, setPlace] = useState<"group" | "direct" | null>(null),
    [known, setKnown] = useState<readonly string[]>([]),
    [removing, setRemoving] = useState<readonly string[] | null>(null);
  const query = useEnvironmentQuery(
    openbot.readFromHost({
      environmentId: props.environmentId,
      input: { hostId: props.hostId, request: { operation: "agent.list" } },
    }),
  );
  const agents = botConnectionAgents(query.data),
    rows = c.state.messaging[platform]?.connections ?? null;
  const name = NAMES[platform],
    Mark = MARKS[platform];
  const refresh = async () => {
    await c.run([{ operation: "connector.messaging.overview", platform }]);
  };
  const read = useEffectEvent(refresh);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the host's actual channel connections on first permitted mount.
  useEffect(() => {
    void props.revision;
    if (props.allowed) void read();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A configuration notification invalidates this external host read.
  }, [props.allowed, props.revision]);
  const poll = useEffectEvent(() =>
    c.poll({ operation: "connector.messaging.overview", platform }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The explicitly opened connect wizard follows host-side completion.
  useEffect(() => {
    if (!dialog) return;
    const timer = setInterval(() => void poll(), 2000);
    return () => clearInterval(timer);
  }, [dialog]);
  const page = c.state.page?.platform === platform ? c.state.page : null;
  const assignments =
    rows?.map((row) => ({
      row,
      agent: agents ? botMessagingOrchestrator(platform, row.workspaceId, rows, agents) : null,
    })) ?? [];
  const missing = assignments.find((entry) => !entry.agent),
    attention = assignments.filter(
      (entry) => !["connected", "paused"].includes(entry.row.state) || !entry.agent,
    ).length;
  const status: MarketplaceApp["status"] = !rows?.length
    ? "idle"
    : c.error || attention
      ? "attention"
      : "connected";
  const linked =
    rows?.some((row) => !known.includes(row.workspaceId) && row.state === "connected") ?? false;
  const prefix = `connector.${platform}`;
  const start = async (next: "group" | "direct") => {
    setPlace(next);
    await c.run([{ operation: "connector.messaging.connect", platform, place: next }]);
  };
  const connect = async () => {
    setDialog(true);
    setCallback("");
    setCallbackRefused(false);
    setPlace(null);
    setKnown(rows?.map((row) => row.workspaceId) ?? []);
    c.clearFeedback();
    if (platform !== "telegram") await start("group");
  };
  const addAgent = async () => {
    if (!missing) return;
    const request = botMessagingOrchestratorRequest(platform, missing.row.workspaceId);
    if (
      request &&
      (await c.run([request, { operation: "connector.messaging.overview", platform }]))
    )
      query.refresh();
  };
  const toggle = async (id: string, enabled: boolean) => {
    await c.run([
      { operation: "connector.messaging.enabled", platform, workspaceId: id, enabled },
      { operation: "connector.messaging.overview", platform },
    ]);
  };
  const reconnect = async (id: string) => {
    if (!(await c.run([{ operation: "connector.messaging.reconnect", platform, workspaceId: id }])))
      return;
    setKnown(rows?.flatMap((row) => (row.workspaceId === id ? [] : [row.workspaceId])) ?? []);
    setPlace("group");
    setDialog(true);
  };
  const stateLabel = (state: string) => {
    switch (state) {
      case "connected":
        return gt`Connected`;
      case "reconnecting":
        return gt`Reconnecting…`;
      case "paused":
        return gt`Paused`;
      case "invalid_token":
      case "removed":
      case "not_linked":
        return gt`No longer linked. Connect it again.`;
      case "relay_unavailable":
      case "rate_limited":
        return gt`Can’t reach ${{ name }} right now. It keeps trying.`;
      default:
        return gt`Not working. Try Reconnect.`;
    }
  };
  const app: MarketplaceApp = {
    id: platform,
    name,
    tagline:
      platform === "slack"
        ? "Mentions and direct messages in Slack"
        : platform === "discord"
          ? "Mentions and direct messages in Discord"
          : "Groups and direct chats in Telegram",
    category: "productivity",
    icon: <Mark />,
    status,
    ...(props.allowed && rows ? { connect } : {}),
    detail: (
      <div className="integration-page channel-page">
        <DetailHeader
          name={name}
          logo={<Mark />}
          subtitle={t(`${prefix}.description`)}
          status={status}
          statusLabel={
            !rows
              ? c.error
                ? gt`Connection unknown`
                : gt`Loading connection…`
              : status === "attention"
                ? gt`Needs attention`
                : status === "connected"
                  ? gt`Connected`
                  : gt`Not connected`
          }
          actions={
            rows?.length === 0 && props.allowed ? (
              <SourceButton variant="default" disabled={c.busy} onClick={() => void connect()}>
                {t(`${prefix}.connect`)}
              </SourceButton>
            ) : null
          }
        />
        <Failure
          error={
            !props.allowed
              ? gt`You do not have permission to manage this connection.`
              : dialog
                ? null
                : c.error
          }
          retry={() => void refresh()}
        />
        {attention > 0 && (
          <div className="ui-alert" data-tone="warning">
            <strong>{t(`${prefix}.attentionTitle`, { count: attention })}</strong>
            <p>{t(`${prefix}.attentionDescription`)}</p>
          </div>
        )}
        {rows && rows.length > 0 && (
          <>
            <SettingsSection
              title={
                platform === "telegram"
                  ? gt`Chats`
                  : platform === "discord"
                    ? gt`Servers`
                    : gt`Workspaces`
              }
              actions={
                <SourceButton disabled={!props.allowed || c.busy} onClick={() => void connect()}>
                  {platform === "telegram"
                    ? gt`Add chat`
                    : platform === "discord"
                      ? gt`Add server`
                      : gt`Add workspace`}
                </SourceButton>
              }
            >
              <SettingsCard>
                {rows.map((row) => (
                  <SettingsRow
                    key={row.workspaceId}
                    title={row.workspaceName}
                    description={
                      row.missingScopes.length
                        ? gt`Missing permissions: ${{ value: row.missingScopes.join(", ") }}`
                        : row.retryAt
                          ? gt`Retry at ${{ value: new Date(row.retryAt).toLocaleTimeString() }}`
                          : platform === "telegram" && row.state === "connected"
                            ? row.workspaceId.startsWith("-")
                              ? t("connector.telegram.groupDescription")
                              : t("connector.telegram.directDescription")
                            : stateLabel(row.state)
                    }
                  >
                    <SourceButton
                      disabled={!props.allowed || c.busy}
                      onClick={() => void toggle(row.workspaceId, !row.enabled)}
                    >
                      {row.enabled ? gt`Pause` : gt`Resume`}
                    </SourceButton>
                    {!["connected", "paused"].includes(row.state) && (
                      <SourceButton
                        disabled={!props.allowed || c.busy}
                        onClick={() => void reconnect(row.workspaceId)}
                      >
                        <T>Reconnect</T>
                      </SourceButton>
                    )}
                    <SourceButton
                      variant="ghost"
                      disabled={!props.allowed || c.busy}
                      onClick={() => setRemoving([row.workspaceId])}
                    >
                      <T>Disconnect</T>
                    </SourceButton>
                  </SettingsRow>
                ))}
              </SettingsCard>
            </SettingsSection>
            <SettingsSection
              title={t(`${prefix}.orchestratorTitle`)}
              description={t(`${prefix}.orchestratorDescription`)}
            >
              <SettingsCard>
                {assignments
                  .filter(
                    (entry, index, list) =>
                      entry.agent &&
                      list.findIndex((other) => other.agent?.id === entry.agent?.id) === index,
                  )
                  .map((entry) => (
                    <SettingsRow key={entry.agent!.id} title={entry.agent!.name} />
                  ))}
                {missing && (
                  <SettingsRow
                    title={t(`${prefix}.orchestratorNone`)}
                    description={t(`${prefix}.orchestratorNoneDescription`)}
                  >
                    <SourceButton
                      disabled={!props.allowed || c.busy || !agents}
                      onClick={() => void addAgent()}
                    >
                      {t(`${prefix}.addAgent`)}
                    </SourceButton>
                  </SettingsRow>
                )}
                <p className="integration-card-note">
                  {platform === "slack"
                    ? t("connector.slack.inviteNote")
                    : platform === "telegram"
                      ? t("connector.telegram.mentionNote")
                      : t("connector.discord.channelsNote")}
                </p>
              </SettingsCard>
            </SettingsSection>
            {platform === "discord" && (
              <DiscordAccess
                environmentId={props.environmentId}
                hostId={props.hostId}
                hostName={props.hostName}
                connections={rows}
                execute={props.execute}
              />
            )}
            <SettingsSection title={gt`Danger zone`}>
              <SettingsCard>
                <SettingsRow
                  title={t(`${prefix}.disconnectAllTitle`)}
                  description={gt`Disconnecting removes every linked place. An orchestrator used by no remaining place is also deleted.`}
                >
                  <SourceButton
                    variant="destructive-ghost"
                    disabled={!props.allowed || c.busy}
                    onClick={() => setRemoving(rows.map((row) => row.workspaceId))}
                  >
                    <T>Disconnect</T>
                  </SourceButton>
                </SettingsRow>
              </SettingsCard>
            </SettingsSection>
          </>
        )}
      </div>
    ),
  };
  const complete = async () => {
    if (!page?.nonce || platform === "telegram") return;
    const request = botMessagingGrant(platform, callback, page.nonce);
    if (!request) {
      setCallbackRefused(true);
      return;
    }
    setCallback("");
    await c.run([request, { operation: "connector.messaging.overview", platform }]);
  };
  const overlay = (
    <>
      {dialog && (
        <Wizard
          title={t(`${prefix}.connect`)}
          description={t(`${prefix}.description`)}
          closeLabel={linked ? gt`Done` : gt`Cancel`}
          close={() => setDialog(false)}
        >
          <Stepper
            labels={[
              platform === "telegram"
                ? gt`Chat`
                : platform === "discord"
                  ? gt`Server`
                  : gt`Workspace`,
              gt`Orchestrator`,
            ]}
            current={linked ? (missing ? 1 : 2) : 0}
          />
          {linked && !missing && (
            <div className="github-connector-done">
              <Mark />
              <div>
                <strong>
                  <T>
                    <Var>{name}</Var> is connected
                  </T>
                </strong>
              </div>
            </div>
          )}
          {platform === "telegram" && !place && !linked && (
            <SettingsCard>
              <SettingsRow title={gt`Group`} description={t("connector.telegram.groupDescription")}>
                <SourceButton onClick={() => void start("group")}>
                  <T>Add to group</T>
                </SourceButton>
              </SettingsRow>
              <SettingsRow title={gt`Direct chat`} description={gt`Every message goes to the bot.`}>
                <SourceButton onClick={() => void start("direct")}>
                  <T>Open chat</T>
                </SourceButton>
              </SettingsRow>
            </SettingsCard>
          )}
          {place && !linked && c.busy && (
            <div className="github-connector-center">
              <p className="ui-text" data-variant="caption" data-tone="muted" role="status">
                <T>
                  Contacting <Var>{name}</Var>…
                </T>
              </p>
            </div>
          )}
          {place && page && !linked && !c.busy && !c.error && (
            <>
              <ol className="channel-checklist">
                {[
                  gt`Open ${{ name }}`,
                  platform === "telegram"
                    ? place === "direct"
                      ? gt`Press Start in the chat`
                      : gt`Select the group`
                    : t(`${prefix}.connectStepAllow`),
                  gt`Come back here to finish`,
                ].map((step, index) => (
                  <li key={step}>
                    <span className="whatsapp-link-step-index">{index + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
              <div className="github-connector-waiting">
                <Link variant="default" url={page.url}>
                  <T>
                    Open <Var>{name}</Var>
                  </T>
                </Link>
              </div>
              {page.nonce && platform !== "telegram" && (
                <form
                  className="integration-wizard-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void complete();
                  }}
                >
                  <label className="ui-field">
                    <span className="ui-label">
                      <T>If this doesn’t continue, paste the link that starts with openbot://</T>
                    </span>
                    <input
                      className="ui-input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={callback}
                      aria-invalid={callbackRefused || undefined}
                      onChange={(event) => {
                        setCallback(event.target.value);
                        setCallbackRefused(false);
                      }}
                    />
                    {callbackRefused && (
                      <span className="ui-field-error" role="alert">
                        <T>
                          That isn’t the link for this connection. Copy the one that starts with
                          openbot:// and try again.
                        </T>
                      </span>
                    )}
                  </label>
                  {callback.trim() && (
                    <SourceButton type="submit">
                      <T>Finish connecting</T>
                    </SourceButton>
                  )}
                </form>
              )}
            </>
          )}
          {linked && missing && (
            <div className="channel-orchestrator-card">
              <h4>{t(`${prefix}.orchestratorName`)}</h4>
              <p>{t(`${prefix}.orchestratorRole`)}</p>
              <ul>
                <li>{t(`${prefix}.orchestratorDoesReceive`)}</li>
                <li>{t(`${prefix}.orchestratorDoesDelegate`)}</li>
                <li>{t(`${prefix}.orchestratorDoesAnswer`)}</li>
              </ul>
              <SourceButton
                variant="default"
                disabled={c.busy || !agents}
                onClick={() => void addAgent()}
              >
                {t(`${prefix}.addAgent`)}
              </SourceButton>
            </div>
          )}
          <Failure
            error={c.error}
            onSignIn={props.onSignIn}
            retry={() => void (place && !linked ? start(place) : refresh())}
          />
        </Wizard>
      )}
      <SourceConfirmDialog
        open={removing !== null}
        title={gt`Disconnect ${{ name }}?`}
        description={gt`This removes the selected connections from ${{ hostName: props.hostName }}. If no other linked place uses an orchestrator, that bot is also deleted. Active work may need to finish first.`}
        confirmLabel={gt`Disconnect`}
        pending={c.busy}
        error={c.error}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const requests: OpenbotAdminRequest[] = removing.map((workspaceId) => ({
            operation: "connector.messaging.disconnect",
            platform,
            workspaceId,
          }));
          if (await c.run([...requests, { operation: "connector.messaging.overview", platform }])) {
            setRemoving(null);
            query.refresh();
          }
        }}
      />
    </>
  );
  return { app, overlay };
}
export function useBuiltinApps(props: Props) {
  const gt = useGT();
  const github = useGithub(props),
    slack = useMessaging(props, "slack"),
    discord = useMessaging(props, "discord"),
    telegram = useMessaging(props, "telegram");
  const whatsapp: MarketplaceApp = {
    id: "whatsapp",
    name: "WhatsApp",
    tagline: "Your own chat and the people you allow in WhatsApp",
    category: "productivity",
    icon: <WhatsAppMark />,
    status: "idle",
    detail: (
      <div className="integration-page channel-page">
        <DetailHeader
          name="WhatsApp"
          logo={<WhatsAppMark />}
          status="unavailable"
          statusLabel={gt`Not available here`}
          subtitle={t("connector.whatsapp.description")}
        />
        <div className="ui-alert" data-tone="warning" role="status">
          <div className="ui-alert-content">
            <strong>
              <T>Set up WhatsApp in the OpenBot app</T>
            </strong>
            <p className="ui-alert-description">
              <T>
                WhatsApp links by scanning a code, which only the OpenBot app can show. Open OpenBot
                on <Var>{props.hostName}</Var> to connect it.
              </T>
            </p>
          </div>
        </div>
      </div>
    ),
  };
  return {
    apps: [slack.app, discord.app, telegram.app, whatsapp, github.app],
    overlay: (
      <>
        {github.overlay}
        {slack.overlay}
        {discord.overlay}
        {telegram.overlay}
      </>
    ),
  };
}
