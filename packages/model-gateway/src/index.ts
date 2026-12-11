/**
 * @spineworkspace/model-gateway — the canonical AI runtime adapter boundary.
 *
 * Canonical surfaces import ONLY this package (the port), never a concrete
 * runtime (GATE-13). The OmniRoute binding lives here and is swappable.
 */
export type {
  ToolCallerIdentity,
  ToolInvocationRequest,
  ToolInvocationResult,
  ToolRuntimePort,
  ToolRuntimePortFactory,
} from "./tool-runtime-port";

export { ToolRuntimeAdapter } from "./tool-runtime-adapter";

// ─── Scoped Connected Model Routes & Dynamic Resolution ───────────────────────

export { resolveConnectedModelRoute, isVerifiedModelRoute } from "./connected-model-routes";

export {
  createAISDKLanguageModel,
  resolveProviderBaseUrl,
  DEFAULT_PROVIDER_BASE_URLS,
} from "./ai-sdk-factory";
export type { ResolvedModelCredential } from "./ai-sdk-factory";

export { UniversalAISDKGenerator } from "./universal-generator";
export type { UniversalGeneratorOptions } from "./universal-generator";

export {
  convertOpenRouterCatalog,
  convertWorkersAICatalog,
  convertStandardProviderCatalog,
} from "./providers/catalog-adapter";
export type { TenantRouteContext } from "./providers/catalog-adapter";

export {
  parseModelsDevCatalog,
  npmToDriver,
  deriveProviderRoutes,
} from "./providers/models-dev-catalog";
export type {
  ModelsDevCatalog,
  ModelsDevModelInfo,
  ModelsDevProviderInfo,
} from "./providers/models-dev-catalog";

export {
  loadModelsDevCatalog,
  clearModelsDevCatalogCache,
} from "./providers/models-dev-source";
export type {
  ModelsDevCatalogSnapshot,
  LoadModelsDevCatalogOptions,
} from "./providers/models-dev-source";

export { deriveHostModelRoutes } from "./providers/host-model-routes";
export type {
  HostReportedModel,
  HostEstateEntry,
  HostEstateReport,
  HostRouteDerivationOptions,
} from "./providers/host-model-routes";

export {
  bindProviderRoutes,
  createProviderCredentialResolver,
  providerDriverAdapterId,
} from "./providers/provider-route-bindings";
export type {
  ProviderCredentialBinding,
  ProviderRouteScope,
} from "./providers/provider-route-bindings";

export type {
  ModelRoute,
  ModelRoutingAuthority,
  IntelligenceRequirements,
  IntelligenceCapabilityFloor,
  ModelRouteResolution,
  ModelSourceKind,
  ModelExecutionMode,
  ModelDriverType,
  ModelCostBasis,
  ModelTier,
  ModelRequest,
  ModelResponse,
  ModelChunk,
  ModelGateway,
} from "@spineworkspace/contracts/infrastructure";

// ─── Governed Platform Bootstrap Routes ───────────────────────────────────────

export {
  getGovernedBootstrapRoutes,
  DEFAULT_ONBOARDING_TURNS_ALLOWANCE,
} from "./bootstrap-routes";
export type { BootstrapRouteOptions } from "./bootstrap-routes";

// ─── Platform Intelligence Runtime (shared contract + governed executor) ─────
// The single run/outcome/blocked-reason/provenance shape. Every consumer — the
// executor, the Platform API and the shared Twin Workbench — imports it here.

export * from "./intelligence/contract";
export * from "./intelligence/effect-contract";
export * from "./intelligence/memory-contract";
export * from "./intelligence/memory-port";
export {
  authorizeRun,
  dispositionFor,
  verifyGrounding,
} from "./intelligence/policy";
export type { PolicyDecision, GroundingResult } from "./intelligence/policy";
export {
  MODELS_DEV_API_URL,
  fetchModelsDevCatalog,
  buildRouteInventory,
  summarizeInventory,
} from "./intelligence/route-inventory";
export type {
  CatalogResult,
  VerifiedModelConnection,
  HostModelConnection,
  RouteInventoryInput,
} from "./intelligence/route-inventory";
export { runIntelligence } from "./intelligence/executor";
export type { RunDeps, RunInput, RunResult, RunIntent, RouteLoadResult } from "./intelligence/executor";
export { assembleContext, renderContext, fingerprint } from "./intelligence/context";
export type { BoundedContext, AssembleContextOptions } from "./intelligence/context";
export { InMemoryRunLedger, PostgresRunLedger } from "./intelligence/ledger";
export type { SqlQueryClient } from "./intelligence/ledger";

// ─── Tenant Model Gateway Factory (Backend Services) ─────────────────────────

export {
  createTenantModelGateway,
  HostModelHandoffRequiredError,
  actorGatewayOptions,
  classifyModelGatewayError,
  resolvePlatformInferenceEndpoint,
} from "./tenant-model-gateway";
export type {
  ModelGatewayFailureCode,
  ModelRouteBlockState,
  ModelRouteInventoryResolver,
  TenantModelGatewayEnv,
  TenantModelGatewayOptions,
  TrustedModelActor,
} from "./tenant-model-gateway";

// ─── Models.dev Catalog ───────────────────────────────────────────────────────

export * from "./catalog";


// Free-model routing (ADR-2026-11-16-05): free models only, never a paid fallback.
export {
  FreeModelRouter,
  FreeModelError,
  estimateTokens,
  type FreeEndpoint,
  type FreeEndpointKind,
  type FreeModel,
  type FreeChatRequest,
  type FreeChatResult,
  type FreeChatAttempt,
  type FreeModelErrorCode,
  type DeclaredModel,
} from "./free-models";
