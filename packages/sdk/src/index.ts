/** Public, governed client for the SpineWorkspace Gateway. */
export { ApiError } from "./errors.js";
export { createPlatformClient, SpineWorkspace } from "./platform-client.js";
export type {
  RegisteredCapabilityDescriptor,
  SdkRegistryProfile,
} from "./governed/registry.js";
export type {
  AccessTokenProvider,
  RequestContext,
  RequestContextProvider,
  ReadOptions,
  ActiveWorkbenchContext,
  ApprovedCapabilityPlan,
  CapabilityCategory,
  CapabilityInputField,
  CapabilityManifest,
  CapabilityPlan,
  CapabilityRisk,
  ConnectedEcosystemResponse,
  SpineWorkspaceClientConfig,
  PlatformBehaviorKind,
  PlatformCatalogue,
  PlatformEndpointDescriptor,
  PlatformEndpointsQuery,
  PlatformEndpointsResponse,
  PlatformOperationAsync,
  PlatformOperationContract,
  PlatformPackagesResponse,
  PlatformServiceDescriptor,
  PlatformServicesResponse,
  PlatformStability,
  PublicPlatformPackage,
  PendingCapabilityPlansQuery,
  PreparedCapabilityPlan,
  WorkbenchCapability,
} from "./platform-types.js";
export type { ListWorkOptions } from "./governed/work.js";
export type {
  KnowledgeSearchOptions,
  RegisterConnectorInput,
  WorkspaceEntitiesOptions,
} from "./governed/workspace.js";
export type {
  HostConnectionReport,
  McpServerRegistration,
} from "./governed/integrations.js";
export type {
  ConnectorCatalogEntry,
  ContinuityStatus,
  CreateWorkInput,
  HandoffDecisionResult,
  HandoffHistoryEntry,
  HandoffOutcome,
  HandoffPrepareBody,
  HandoffState,
  HandoffStateResponse,
  PreparedHandoff,
  SessionResponse,
  SessionTenant,
  SessionUser,
  TwinApprovalPosture,
  TwinWorkspaceScope,
  TwinAdmissionSignals,
  TwinAskInput,
  TwinAskResponse,
  TwinEvidenceItem,
  TwinFocus,
  TwinHandoffInput,
  TwinPlanInput,
  TwinPlanResponse,
  TwinProposal,
  TwinProposalAction,
  TwinProposalResponse,
  WorkbenchActor,
  WorkItem,
  WorkListResponse,
  WorkProfile,
} from "./workbench-types.js";
export type * from "./workspace-types.js";
export type * from "./marketplace-types.js";
