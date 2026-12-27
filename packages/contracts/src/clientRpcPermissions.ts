import { settingsRequiredScopes } from "./openbotSettings.ts";
import { templateRequiredScopes } from "./openbotTemplates.ts";
import { catalogRequiredScopes } from "./openbotCatalog.ts";
import * as Schema from "effect/Schema";
import { OpenbotSledToolsConnectInput } from "./openbotSledTools.ts";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthDesktopOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.openbotComputerViewCommand]: AuthDesktopOperateScope,
  [WS_METHODS.openbotLiveVoiceCommand]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotBrowserViewCommand]: AuthSettingsWriteScope,
  [WS_METHODS.openbotAttentionRespond]: AuthSettingsWriteScope,
  [WS_METHODS.openbotContinuityCommand]: AuthSettingsWriteScope,
  [WS_METHODS.openbotMaintenanceCommand]: AuthEnvironmentMaintainScope,
  [WS_METHODS.openbotUpstreamCheck]: AuthSettingsWriteScope,
  [WS_METHODS.openbotUpstreamStage]: AuthSettingsWriteScope,
  [WS_METHODS.openbotUpstreamInstall]: AuthEnvironmentMaintainScope,
  [WS_METHODS.openbotRuntimeActivate]: AuthEnvironmentMaintainScope,
  [WS_METHODS.openbotRuntimeRollback]: AuthEnvironmentMaintainScope,
  [WS_METHODS.openbotImportExecute]: AuthSettingsWriteScope,
  [WS_METHODS.openbotNewTaskStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotInstanceTransfer]: AuthSettingsWriteScope,
  [WS_METHODS.openbotArchiveUpload]: AuthSettingsWriteScope,
  [WS_METHODS.openbotFilesMaterialize]: AuthFilesystemReadScope,
  [WS_METHODS.openbotPrivilegedExecute]: AuthSettingsWriteScope,
  [WS_METHODS.openbotQueueAttachmentContext]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotQueueAttachmentSave]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotQueueAttachmentResult]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesOriginalUpload]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesRecoverUpload]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesCancelUpload]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesUploadDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesSendDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotFilesDiscardDraft]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotCodingPolicyEnable]: AuthSettingsWriteScope,
  [WS_METHODS.openbotCodingPolicyDisable]: AuthSettingsWriteScope,
  [WS_METHODS.openbotWrite]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotWriteToHost]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotAdmin]: AuthSettingsWriteScope,
  [WS_METHODS.openbotAdminToHost]: AuthSettingsWriteScope,
  [WS_METHODS.openbotCodingLaunch]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotCodingSend]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotCodingCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.openbotSledToolsConnect]: AuthAccessWriteScope,
  [WS_METHODS.openbotSledToolsDisconnect]: AuthAccessWriteScope,
  [WS_METHODS.openbotStart]: AuthSettingsWriteScope,
  [WS_METHODS.openbotStop]: AuthSettingsWriteScope,
  [WS_METHODS.remoteDesktopStatus]: AuthDesktopOperateScope,
  [WS_METHODS.remoteDesktopStart]: AuthDesktopOperateScope,
  [WS_METHODS.remoteDesktopRenew]: AuthDesktopOperateScope,
  [WS_METHODS.remoteDesktopStop]: AuthDesktopOperateScope,
  [WS_METHODS.remoteDesktopRestart]: AuthDesktopOperateScope,
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // Agents use saved keys and synced MCP servers and skills without asking, as they do settings.
  [WS_METHODS.machineSyncSetMachine]: AuthSettingsWriteScope,
  [WS_METHODS.savedKeysSet]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsSetEnabled]: AuthSettingsWriteScope,
  // The link signs a browser in to every account connected there.
  [WS_METHODS.connectedAppsOpen]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsAdd]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsRemove]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsSignIn]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsSaveKey]: AuthSettingsWriteScope,
  [WS_METHODS.connectedAppsRemoveAccount]: AuthSettingsWriteScope,
  [WS_METHODS.savedKeysRemove]: AuthSettingsWriteScope,
  // The agent's commands can read the stored key, as they can read what a sent message names.
  [WS_METHODS.secretsStorePasted]: AuthOrchestrationOperateScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  // The server runs an approved layout command: approving one is running code there, as a terminal does.
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.homeWidgetsApplyEdits]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Moving a thread ends its work here and starts it on the linked environment.
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
  [WS_METHODS.agentFeedbackAnswerRequest]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodeSledToolsConnect = Schema.decodeUnknownSync(OpenbotSledToolsConnectInput);
const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (
    method === WS_METHODS.attachmentsCreateUploadUrl &&
    typeof input === "object" &&
    input !== null &&
    "purpose" in input &&
    input.purpose === "openbot"
  )
    return [AuthOrchestrationOperateScope, AuthFilesystemReadScope];
  if (
    method === WS_METHODS.assetsCreateUrl &&
    typeof input === "object" &&
    input !== null &&
    "resource" in input &&
    typeof input.resource === "object" &&
    input.resource !== null &&
    "_tag" in input.resource &&
    input.resource._tag === "bot-library-image"
  )
    return [AuthOrchestrationReadScope, AuthFilesystemReadScope];
  if (method === WS_METHODS.openbotRead || method === WS_METHODS.openbotReadToHost) {
    const request =
      method === WS_METHODS.openbotReadToHost &&
      typeof input === "object" &&
      input !== null &&
      "request" in input
        ? input.request
        : input;
    if (typeof request === "object" && request !== null && "operation" in request) {
      const settingsScopes = settingsRequiredScopes(request.operation, "read");
      if (settingsScopes) return settingsScopes;
      const templateScopes = templateRequiredScopes(request.operation, "read");
      if (templateScopes) return templateScopes;
      const catalogScopes = catalogRequiredScopes(request.operation, "read");
      if (catalogScopes) return catalogScopes;
      if (request.operation === "tables.list")
        return [AuthSettingsWriteScope, AuthOrchestrationReadScope];
      if (request.operation === "sites.list") return [AuthOrchestrationReadScope];
      if (
        request.operation === "library.folders.read" ||
        request.operation === "library.files.list" ||
        request.operation === "library.files.preview"
      )
        return [AuthOrchestrationReadScope, AuthFilesystemReadScope];
      if (
        request.operation === "conversation.pins.list" ||
        request.operation === "conversation.pins.readThread"
      )
        return [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
    }
  }
  if (method === WS_METHODS.openbotComputerViewCommand) return [AuthDesktopOperateScope];
  if (method === WS_METHODS.openbotBrowserViewCommand)
    return [AuthSettingsWriteScope, AuthPreviewOperateScope];
  if (
    method === WS_METHODS.openbotCodingPolicyEnable ||
    method === WS_METHODS.openbotCodingPolicyDisable
  )
    return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.openbotPrivilegedExecute)
    return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.openbotArchiveUpload)
    return [AuthSettingsWriteScope, AuthFilesystemWriteScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.openbotImportExecute)
    return [AuthSettingsWriteScope, AuthFilesystemReadScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.openbotFilesMaterialize) {
    if (
      typeof input === "object" &&
      input !== null &&
      "source" in input &&
      typeof input.source === "object" &&
      input.source !== null &&
      "kind" in input.source &&
      (input.source.kind === "local-skill" || input.source.kind === "stored")
    )
      return [AuthFilesystemReadScope, AuthSettingsWriteScope, AuthProvidersManageScope];
    return [AuthFilesystemReadScope, AuthOrchestrationReadScope];
  }
  if (
    [
      WS_METHODS.openbotQueueAttachmentContext,
      WS_METHODS.openbotQueueAttachmentSave,
      WS_METHODS.openbotQueueAttachmentResult,
    ].some((value) => value === method)
  )
    return [AuthOrchestrationOperateScope, AuthFilesystemReadScope];
  if (
    method === WS_METHODS.openbotFilesUploadDraft ||
    method === WS_METHODS.openbotFilesOriginalUpload ||
    method === WS_METHODS.openbotFilesRecoverUpload ||
    method === WS_METHODS.openbotFilesCancelUpload
  )
    return [AuthOrchestrationOperateScope, AuthFilesystemReadScope];
  if (method === WS_METHODS.openbotAdmin || method === WS_METHODS.openbotAdminToHost) {
    const request =
      method === WS_METHODS.openbotAdminToHost &&
      typeof input === "object" &&
      input !== null &&
      "request" in input
        ? input.request
        : input;
    // Inspect metadata without decoding credential values into validation errors.
    if (
      typeof request === "object" &&
      request !== null &&
      "operation" in request &&
      typeof request.operation === "string"
    ) {
      const settingsScopes = settingsRequiredScopes(request.operation, "admin");
      if (settingsScopes) return settingsScopes;
      const templateScopes = templateRequiredScopes(request.operation, "admin");
      if (templateScopes) return templateScopes;
      const catalogScopes = catalogRequiredScopes(request.operation, "admin");
      if (catalogScopes) return catalogScopes;
      if (request.operation === "library.files.delete")
        return [AuthSettingsWriteScope, AuthOrchestrationOperateScope, AuthFilesystemReadScope];
      if (request.operation === "library.folders.change")
        return [AuthOrchestrationOperateScope, AuthFilesystemReadScope];
      if (request.operation === "tables.delete" || request.operation === "sites.delete")
        return [AuthSettingsWriteScope, AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
      if (request.operation === "computer.setup" || request.operation === "computer.display")
        return [AuthDesktopOperateScope];
      if (request.operation.startsWith("provider."))
        return [AuthSettingsWriteScope, AuthProvidersManageScope];
      if (request.operation.startsWith("browser."))
        return [AuthSettingsWriteScope, AuthPreviewOperateScope];
      if (
        request.operation.startsWith("vault.onepassword.") ||
        request.operation === "vault.bitwarden.connect" ||
        request.operation === "vault.bitwarden.disconnect" ||
        request.operation.startsWith("conversation.") ||
        request.operation.startsWith("queue.") ||
        request.operation.startsWith("thread.") ||
        request.operation.startsWith("task.") ||
        request.operation === "events.save" ||
        request.operation === "events.delete" ||
        request.operation === "events.test" ||
        request.operation === "events.sendTest" ||
        request.operation.startsWith("routineFlow.") ||
        request.operation === "agent.create" ||
        request.operation === "workflow.startRun" ||
        request.operation === "workflow.runStep" ||
        request.operation === "workflow.stopRun" ||
        request.operation === "workflow.stopStep" ||
        request.operation === "workflow.retryStep" ||
        request.operation === "workflow.decide" ||
        request.operation === "channel.routine.test" ||
        request.operation === "channel.routine.create" ||
        request.operation === "channel.routine.update" ||
        request.operation === "channel.routine.delete" ||
        request.operation.startsWith("routine.") ||
        request.operation === "channel.grants" ||
        request.operation === "channel.send" ||
        request.operation === "channel.stop" ||
        request.operation === "channel.resume" ||
        request.operation === "channel.reassign" ||
        request.operation === "channel.cancel" ||
        request.operation === "channel.archive" ||
        request.operation === "channel.delete" ||
        request.operation === "channel.message.delete" ||
        request.operation === "channel.save"
      )
        return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
    }
    return [AuthSettingsWriteScope];
  }
  if (
    method === WS_METHODS.openbotSledToolsConnect ||
    method === WS_METHODS.openbotSledToolsDisconnect
  )
    return [
      ...new Set([
        AuthAccessWriteScope,
        AuthSettingsWriteScope,
        ...(method === WS_METHODS.openbotSledToolsConnect && input !== undefined
          ? mcpClientScopes(decodeSledToolsConnect(input).access)
          : []),
      ]),
    ];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Handing out access takes holding it: the caller gets back a credential it can spend itself.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined) {
    const held = mcpClientScopes(decodeLinkPairing(input).access);
    return [AuthAccessWriteScope, ...held];
  }
  if (method === WS_METHODS.guestShareCreate) {
    return [AuthAccessWriteScope, AuthOrchestrationReadScope];
  }
  // Checking a secret source resolves a caller-named reference and applies it to providers.
  if (method === WS_METHODS.serverCheckSecretSource) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
