/**
 * Model/agent catalog contract (Platform Intelligence Runtime, Chat 08 catalog slice).
 *
 * The catalog DESCRIBES what exists. It is never a route inventory:
 * - no entry carries a route_id, endpoint, credential, authorization state or "ready" status;
 * - eligibility for an actor is decided by the route inventory, not by anything here;
 * - every entry carries provenance, and anything the sources do not state stays `undefined`
 *   or `"unknown"` instead of being defaulted to a permissive value.
 */
import type { IntelligenceRequirements, ModelRoute } from "@spineworkspace/contracts/infrastructure";

export const CATALOG_CONTRACT_VERSION = "model-catalog/v1" as const;

export type CatalogDataClassification = NonNullable<IntelligenceRequirements["dataClassification"]>;

/** Literal marker so consumers cannot mistake a catalog entry for an eligible route. */
export type CatalogAvailability = "catalogue_only";

export type CatalogSourceKind = "models.dev" | "host_report" | "policy_overlay";

export interface CatalogProvenance {
  source: CatalogSourceKind;
  /** When this snapshot observed the entry (ISO-8601). Host entries use the host report time. */
  observedAt: string;
  sourceUrl?: string;
  /** Host-reported entries only. */
  hostId?: string;
  reportId?: string;
  attestationLevel?: "self_reported" | "server_verified" | "curated";
}

/** USD per million tokens as published by Models.dev. Absent fields are unknown, not zero. */
export interface CatalogPricing {
  inputPerMillion?: number;
  outputPerMillion?: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
  currency: "USD";
}

export interface CatalogLimits {
  contextWindow?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

/**
 * Models.dev publishes no data-handling terms. The classification set stays empty
 * (`source: "unknown"`) until a trusted policy overlay states otherwise.
 */
export interface CatalogDataHandling {
  allowedClassifications: CatalogDataClassification[];
  source: "unknown" | "policy_overlay";
  policyRevision?: string;
}

export type CatalogLifecycle = "active" | "alpha" | "beta" | "deprecated" | "unknown";

export interface CatalogModel {
  kind: "catalog_model";
  availability: CatalogAvailability;
  /** `${providerId}/${modelId}`. Stable lookup key; not a route id. */
  canonicalId: string;
  providerId: string;
  /** Key under the provider in Models.dev. */
  modelKey: string;
  /** Verbatim model id as the provider API expects it. */
  modelId: string;
  displayName: string;
  family?: string;
  capabilities: string[];
  inputModalities: string[];
  outputModalities: string[];
  limits: CatalogLimits;
  pricing?: CatalogPricing;
  openWeights?: boolean;
  knowledgeCutoff?: string;
  releaseDate?: string;
  lastUpdated?: string;
  lifecycle: CatalogLifecycle;
  dataHandling: CatalogDataHandling;
  provenance: CatalogProvenance;
}

export interface CatalogProvider {
  kind: "catalog_provider";
  availability: CatalogAvailability;
  providerId: string;
  displayName: string;
  /** AI SDK npm package named by Models.dev. Informational: a package name is not a supported driver. */
  npmPackage?: string;
  /** Provider-published API base URL. Informational: not a serving endpoint for this tenant. */
  documentedApiUrl?: string;
  /** Names of environment variables the provider documents. Names only; never values. */
  credentialEnvVarNames: string[];
  docsUrl?: string;
  modelCount: number;
  provenance: CatalogProvenance;
}

export type CatalogMatchBasis = "provider_and_id" | "canonical_id" | "bare_id_unique" | "provider_prefixed_id";

export interface CatalogModelMatch {
  providerId: string;
  modelKey: string;
  canonicalId: string;
  basis: CatalogMatchBasis;
}

/** Outcome of mapping a verbatim reported model id onto the Models.dev catalog. */
export type CatalogMatchResult =
  | { state: "matched"; match: CatalogModelMatch }
  | { state: "ambiguous"; candidates: CatalogModelMatch[] }
  | { state: "not_in_catalog" };

export type HostModelStatus = "reported" | "revoked";

/**
 * A model a connected host reported. Reporting a model is not subscription, quota,
 * consent or execution authority; `executable` is intentionally absent.
 */
export interface CatalogHostModel {
  kind: "host_model";
  availability: CatalogAvailability;
  hostId: string;
  hostFamily?: string;
  /** Verbatim id reported by the host. */
  reportedModelId: string;
  status: HostModelStatus;
  isActiveModel: boolean;
  enumerationComplete: boolean;
  match: CatalogMatchResult;
  /** Descriptive facts copied from the matched Models.dev entry; undefined when not matched. */
  facts?: CatalogModelFacts;
  provenance: CatalogProvenance;
}

export interface CatalogHostAgent {
  kind: "host_agent";
  availability: CatalogAvailability;
  hostId: string;
  hostFamily?: string;
  /** Canonical fabric object key, e.g. `agent:claude-code:reviewer`. */
  objectKey: string;
  displayName: string;
  status: string;
  description?: string;
  /** Model id the agent definition names, verbatim. Not resolved or verified. */
  declaredModelId?: string;
  declaredModelMatch?: CatalogMatchResult;
  /** Tool names the agent definition declares. Declarations are not grants. */
  declaredToolNames: string[];
  provenance: CatalogProvenance;
}

/** Descriptive, route-compatible facts. Shares ModelRoute field names so the route slice can reuse them. */
export interface CatalogModelFacts {
  providerId: string;
  modelId: string;
  canonicalModelId: string;
  displayName: string;
  capabilities: string[];
  modalities: string[];
  contextWindow?: number;
  maxOutputTokens?: number;
  costBasis?: NonNullable<ModelRoute["cost_basis"]>;
  /** Heuristic bucket derived from pricing/limits; undefined when the inputs are unknown. */
  tierClass?: ModelRoute["tier_class"];
  dataHandling: CatalogDataHandling;
  metadataSource: "models.dev";
}

export type CatalogSourceState = "loaded" | "unavailable" | "not_requested";

export interface CatalogSourceStatus {
  source: CatalogSourceKind;
  state: CatalogSourceState;
  observedAt?: string;
  /** Present when state is "unavailable": the actual failure, never masked. */
  reason?: string;
  entryCount?: number;
}

export interface ModelCatalogSnapshot {
  contractVersion: typeof CATALOG_CONTRACT_VERSION;
  generatedAt: string;
  providers: CatalogProvider[];
  models: CatalogModel[];
  hostModels: CatalogHostModel[];
  hostAgents: CatalogHostAgent[];
  sources: CatalogSourceStatus[];
}

export interface CatalogModelQuery {
  providerId?: string;
  /** Every listed capability must be present. */
  requiredCapabilities?: string[];
  /** Every listed input modality must be present. */
  requiredInputModalities?: string[];
  minContextWindow?: number;
  /** Only models whose policy overlay explicitly allows this classification. */
  dataClassification?: CatalogDataClassification;
  /** Excludes models with unknown pricing as well as those above the bound. */
  maxInputPricePerMillion?: number;
  /** Case-insensitive substring over id, display name and family. */
  text?: string;
  includeDeprecated?: boolean;
}

export interface CatalogHostFilter {
  hostId?: string;
  hostFamily?: string;
  includeRevoked?: boolean;
}

/** Operator/policy-supplied data-handling statement for a provider or one model. */
export interface CatalogDataPolicyRule {
  providerId: string;
  /** Omit to apply to every model of the provider. A model-level rule overrides a provider-level one. */
  modelId?: string;
  allowedClassifications: CatalogDataClassification[];
  policyRevision: string;
}

export interface ModelCatalog {
  readonly snapshot: ModelCatalogSnapshot;
  listProviders(): CatalogProvider[];
  getProvider(providerId: string): CatalogProvider | undefined;
  getModel(providerId: string, modelId: string): CatalogModel | undefined;
  getModelByCanonicalId(canonicalId: string): CatalogModel | undefined;
  findModels(query?: CatalogModelQuery): CatalogModel[];
  /** Map a verbatim host/provider-reported id onto the catalog, preferring the host family's provider. */
  resolveReportedModel(reportedModelId: string, hostFamily?: string): CatalogMatchResult;
  listHostModels(filter?: CatalogHostFilter): CatalogHostModel[];
  listHostAgents(filter?: CatalogHostFilter): CatalogHostAgent[];
  /** Descriptive facts for the route slice. Never a route and never grants eligibility. */
  getModelFacts(providerId: string, modelId: string): CatalogModelFacts | undefined;
  permitsDataClassification(model: CatalogModel, classification: CatalogDataClassification): boolean;
}
