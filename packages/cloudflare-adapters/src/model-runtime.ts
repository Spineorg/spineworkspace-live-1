/**
 * Model runtime surface for services and apps that must not import
 * `@spineworkspace/model-gateway` directly (GATE-13: the runtime is a
 * replaceable adapter, not a canonical dependency). This package is the
 * adapter boundary, so these re-exports are the only sanctioned path.
 */
export {
  actorGatewayOptions,
  buildRouteInventory,
  createAISDKLanguageModel,
  fetchModelsDevCatalog,
  HostModelHandoffRequiredError,
  InMemoryRunLedger,
  loadModelsDevCatalog,
  PostgresRunLedger,
  runIntelligence,
} from "@spineworkspace/model-gateway";
export type {
  EvidenceAnchor,
  IntelligenceActor,
  IntelligenceRunRecord,
  ModelGatewayFailureCode,
  ModelRouteBlockState,
  ModelRouteInventoryResolver,
  ProviderCredentialBinding,
  ResolvedModelCredential,
  RouteLoadResult,
  RunIntent,
  RunLedger,
  RunResult,
  SqlQueryClient,
  TrustedModelActor,
  VerifiedModelConnection,
} from "@spineworkspace/model-gateway";
