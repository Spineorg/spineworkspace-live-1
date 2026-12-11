import { buildHostCatalog, type HostCatalogInput, type HostCatalogSkip } from "./host-catalog";
import { createModelMatcher } from "./match";
import {
  fetchModelsDevPayload,
  parseModelsDevPayload,
  toModelFacts,
  type ModelsDevFetchOptions,
  type ModelsDevFetchResult,
} from "./models-dev";
import {
  CATALOG_CONTRACT_VERSION,
  type CatalogDataClassification,
  type CatalogDataPolicyRule,
  type CatalogHostFilter,
  type CatalogMatchResult,
  type CatalogModel,
  type CatalogModelFacts,
  type CatalogModelQuery,
  type CatalogProvider,
  type CatalogSourceStatus,
  type ModelCatalog,
  type ModelCatalogSnapshot,
} from "./types";

export interface BuildCatalogSnapshotInput {
  /** Result of `fetchModelsDevPayload`, or a stored payload. Omit when Models.dev was not requested. */
  modelsDev?: ModelsDevFetchResult;
  host?: HostCatalogInput;
  /** Trusted operator data-handling rules. Without a matching rule, classification stays unknown. */
  dataPolicy?: CatalogDataPolicyRule[];
  now?: () => Date;
}

export interface BuildCatalogSnapshotResult {
  snapshot: ModelCatalogSnapshot;
  skippedHostEntries: HostCatalogSkip[];
}

function applyDataPolicy(models: CatalogModel[], rules: readonly CatalogDataPolicyRule[]): CatalogModel[] {
  if (!rules.length) return models;
  const providerRules = new Map<string, CatalogDataPolicyRule>();
  const modelRules = new Map<string, CatalogDataPolicyRule>();
  for (const rule of rules) {
    if (rule.modelId) modelRules.set(`${rule.providerId}/${rule.modelId}`, rule);
    else providerRules.set(rule.providerId, rule);
  }
  return models.map((model) => {
    const rule = modelRules.get(model.canonicalId) ?? providerRules.get(model.providerId);
    if (!rule) return model;
    return {
      ...model,
      dataHandling: {
        allowedClassifications: [...new Set(rule.allowedClassifications)],
        source: "policy_overlay",
        policyRevision: rule.policyRevision,
      },
    };
  });
}

/** Pure assembly of the snapshot. Source failures are recorded in `sources`, never hidden. */
export function buildModelCatalogSnapshot(input: BuildCatalogSnapshotInput = {}): BuildCatalogSnapshotResult {
  const generatedAt = (input.now ?? (() => new Date()))().toISOString();
  const sources: CatalogSourceStatus[] = [];

  let providers: CatalogProvider[] = [];
  let models: CatalogModel[] = [];

  if (!input.modelsDev) {
    sources.push({ source: "models.dev", state: "not_requested" });
  } else if (input.modelsDev.state === "unavailable") {
    sources.push({
      source: "models.dev",
      state: "unavailable",
      observedAt: input.modelsDev.observedAt,
      reason: input.modelsDev.reason,
    });
  } else {
    const parsed = parseModelsDevPayload(input.modelsDev.payload, input.modelsDev.observedAt);
    providers = parsed.providers;
    models = applyDataPolicy(parsed.models, input.dataPolicy ?? []);
    sources.push(
      models.length
        ? { source: "models.dev", state: "loaded", observedAt: input.modelsDev.observedAt, entryCount: models.length }
        : {
            source: "models.dev",
            state: "unavailable",
            observedAt: input.modelsDev.observedAt,
            reason: "models.dev payload contained no parseable models",
            entryCount: 0,
          }
    );
  }
  if (input.dataPolicy?.length) {
    sources.push({ source: "policy_overlay", state: "loaded", entryCount: input.dataPolicy.length });
  }

  const match = createModelMatcher(models);
  const factsByCanonical = new Map(models.map((m) => [m.canonicalId, toModelFacts(m)]));
  const host = buildHostCatalog(input.host, {
    match,
    factsFor: (result: CatalogMatchResult) =>
      result.state === "matched" ? factsByCanonical.get(result.match.canonicalId) : undefined,
  });
  sources.push(
    input.host
      ? {
          source: "host_report",
          state: "loaded",
          entryCount: host.hostModels.length + host.hostAgents.length,
        }
      : { source: "host_report", state: "not_requested" }
  );

  return {
    snapshot: {
      contractVersion: CATALOG_CONTRACT_VERSION,
      generatedAt,
      providers,
      models,
      hostModels: host.hostModels,
      hostAgents: host.hostAgents,
      sources,
    },
    skippedHostEntries: host.skipped,
  };
}

/** Fetch Models.dev and assemble a snapshot in one call. A failed fetch yields a snapshot flagged unavailable. */
export async function loadModelCatalog(
  input: Omit<BuildCatalogSnapshotInput, "modelsDev"> & { fetchOptions?: ModelsDevFetchOptions } = {}
): Promise<BuildCatalogSnapshotResult> {
  const { fetchOptions, ...rest } = input;
  const modelsDev = await fetchModelsDevPayload(fetchOptions);
  return buildModelCatalogSnapshot({ ...rest, modelsDev });
}

const lc = (v: string) => v.trim().toLowerCase();

function matchesQuery(model: CatalogModel, q: CatalogModelQuery): boolean {
  if (!q.includeDeprecated && model.lifecycle === "deprecated") return false;
  if (q.providerId && lc(model.providerId) !== lc(q.providerId)) return false;
  if (q.requiredCapabilities?.some((c) => !model.capabilities.includes(c))) return false;
  if (q.requiredInputModalities?.some((m) => !model.inputModalities.includes(m))) return false;
  if (q.minContextWindow !== undefined && (model.limits.contextWindow ?? 0) < q.minContextWindow) return false;
  if (q.dataClassification && !model.dataHandling.allowedClassifications.includes(q.dataClassification)) {
    return false;
  }
  if (q.maxInputPricePerMillion !== undefined) {
    const price = model.pricing?.inputPerMillion;
    if (price === undefined || price > q.maxInputPricePerMillion) return false;
  }
  if (q.text) {
    const needle = lc(q.text);
    const hay = `${model.modelId} ${model.displayName} ${model.family ?? ""}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

export function createModelCatalog(snapshot: ModelCatalogSnapshot): ModelCatalog {
  const matcher = createModelMatcher(snapshot.models);
  const providers = new Map(snapshot.providers.map((p) => [lc(p.providerId), p]));
  const byCanonical = new Map(snapshot.models.map((m) => [lc(m.canonicalId), m]));

  const hostFilter = (f: CatalogHostFilter = {}) => (e: { hostId: string; hostFamily?: string }) =>
    (!f.hostId || e.hostId === f.hostId) && (!f.hostFamily || e.hostFamily === f.hostFamily);

  const getModel = (providerId: string, modelId: string) => {
    const direct = byCanonical.get(lc(`${providerId}/${modelId}`));
    if (direct) return direct;
    const key = lc(modelId);
    return snapshot.models.find(
      (m) => lc(m.providerId) === lc(providerId) && (lc(m.modelId) === key || lc(m.modelKey) === key)
    );
  };

  return {
    snapshot,
    listProviders: () => [...snapshot.providers],
    getProvider: (providerId) => providers.get(lc(providerId)),
    getModel,
    getModelByCanonicalId: (canonicalId) => byCanonical.get(lc(canonicalId)),
    findModels: (query = {}) => snapshot.models.filter((m) => matchesQuery(m, query)),
    resolveReportedModel: (reportedModelId, hostFamily) => matcher(reportedModelId, hostFamily),
    listHostModels: (filter = {}) =>
      snapshot.hostModels.filter((m) => hostFilter(filter)(m) && (filter.includeRevoked || m.status !== "revoked")),
    listHostAgents: (filter = {}) => snapshot.hostAgents.filter(hostFilter(filter)),
    getModelFacts: (providerId, modelId): CatalogModelFacts | undefined => {
      const model = getModel(providerId, modelId);
      return model ? toModelFacts(model) : undefined;
    },
    permitsDataClassification: (model: CatalogModel, classification: CatalogDataClassification) =>
      model.dataHandling.allowedClassifications.includes(classification),
  };
}
