import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import {
  parseModelsDevCatalog,
  type ModelsDevModelInfo,
} from "../providers/models-dev-catalog";
import type {
  CatalogDataHandling,
  CatalogLifecycle,
  CatalogModel,
  CatalogModelFacts,
  CatalogPricing,
  CatalogProvider,
  CatalogProvenance,
} from "./types";

export const MODELS_DEV_API_URL = "https://models.dev/api.json";

const UNKNOWN_DATA_HANDLING: CatalogDataHandling = {
  allowedClassifications: [],
  source: "unknown",
};

const price = (value: number | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

function lifecycleOf(value: string | undefined): CatalogLifecycle {
  const status = value?.trim() || undefined;
  switch (status) {
    case "alpha":
      return "alpha";
    case "beta":
      return "beta";
    case "deprecated":
      return "deprecated";
    case undefined:
      return "active";
    default:
      return "unknown";
  }
}

function pricingOf(cost: ModelsDevModelInfo["cost"]): CatalogPricing | undefined {
  if (!cost) return undefined;
  const pricing: CatalogPricing = {
    inputPerMillion: price(cost.input),
    outputPerMillion: price(cost.output),
    cacheReadPerMillion: price(cost.cache_read),
    cacheWritePerMillion: price(cost.cache_write),
    currency: "USD",
  };
  const known = [
    pricing.inputPerMillion,
    pricing.outputPerMillion,
    pricing.cacheReadPerMillion,
    pricing.cacheWritePerMillion,
  ].some((v) => v !== undefined);
  return known ? pricing : undefined;
}

function capabilitiesOf(model: ModelsDevModelInfo, inputModalities: string[]): string[] {
  const capabilities = ["chat"];
  if (model.tool_call === true) capabilities.push("tools");
  if (model.reasoning === true) capabilities.push("reasoning");
  if (model.structured_output === true) capabilities.push("structured_output");
  if (inputModalities.includes("image") || inputModalities.includes("vision")) capabilities.push("vision");
  if (inputModalities.includes("audio")) capabilities.push("audio");
  if (inputModalities.includes("video")) capabilities.push("video");
  if (inputModalities.includes("pdf")) capabilities.push("pdf");
  return capabilities;
}

export interface ParsedModelsDev {
  providers: CatalogProvider[];
  models: CatalogModel[];
}

/**
 * Projects the single Models.dev parse into the richer catalog shapes.
 *
 * Parsing itself lives in `providers/models-dev-catalog` so the gateway has one
 * catalog implementation; this only reshapes the parsed result. Nothing is
 * invented: fields the payload omits stay undefined.
 */
export function parseModelsDevPayload(
  raw: unknown,
  observedAt: string,
  sourceUrl: string = MODELS_DEV_API_URL
): ParsedModelsDev {
  const catalog = parseModelsDevCatalog(raw);
  const providers: CatalogProvider[] = [];
  const models: CatalogModel[] = [];
  const provenance: CatalogProvenance = { source: "models.dev", observedAt, sourceUrl };

  for (const [providerKey, provider] of Object.entries(catalog)) {
    const providerId = provider.id ?? providerKey;
    let modelCount = 0;

    for (const [modelKey, model] of Object.entries(provider.models ?? {})) {
      const modelId = model.id ?? modelKey;
      const inputModalities = model.modalities?.input ?? [];
      const outputModalities = model.modalities?.output ?? [];

      models.push({
        kind: "catalog_model",
        availability: "catalogue_only",
        canonicalId: `${providerId}/${modelId}`,
        providerId,
        modelKey,
        modelId,
        displayName: model.name ?? modelId,
        family: model.family,
        capabilities: capabilitiesOf(model, inputModalities),
        inputModalities: inputModalities.length ? inputModalities : ["text"],
        outputModalities: outputModalities.length ? outputModalities : ["text"],
        limits: {
          contextWindow: model.limit?.context,
          maxInputTokens: model.limit?.input,
          maxOutputTokens: model.limit?.output,
        },
        pricing: pricingOf(model.cost),
        openWeights: model.open_weights,
        knowledgeCutoff: model.knowledge,
        releaseDate: model.release_date,
        lastUpdated: model.last_updated,
        lifecycle: lifecycleOf(model.status),
        dataHandling: UNKNOWN_DATA_HANDLING,
        provenance,
      });
      modelCount += 1;
    }

    providers.push({
      kind: "catalog_provider",
      availability: "catalogue_only",
      providerId,
      displayName: provider.name ?? providerId,
      npmPackage: provider.npm,
      documentedApiUrl: provider.api,
      credentialEnvVarNames: provider.env ?? [],
      docsUrl: provider.doc,
      modelCount,
      provenance,
    });
  }

  return { providers, models };
}

export type ModelsDevFetchResult =
  | { state: "loaded"; payload: unknown; observedAt: string }
  | { state: "unavailable"; reason: string; observedAt: string };

export interface ModelsDevFetchOptions {
  url?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
}

/** Fetch the catalog. Failure is returned, never thrown or replaced by a fabricated catalog. */
export async function fetchModelsDevPayload(options: ModelsDevFetchOptions = {}): Promise<ModelsDevFetchResult> {
  const { url = MODELS_DEV_API_URL, fetchImpl = fetch, timeoutMs = 10_000, now = () => new Date() } = options;
  const observedAt = now().toISOString();
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { state: "unavailable", reason: `models.dev responded ${response.status}`, observedAt };
    }
    return { state: "loaded", payload: await response.json(), observedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { state: "unavailable", reason: `models.dev fetch failed: ${message}`, observedAt };
  }
}

/** Heuristic bucket kept for ModelRoute.tier_class compatibility. Unknown inputs yield undefined. */
export function deriveTierClass(model: CatalogModel): ModelRoute["tier_class"] | undefined {
  const { inputPerMillion, outputPerMillion } = model.pricing ?? {};
  if (inputPerMillion === 0 && outputPerMillion === 0) return "free";
  if (model.capabilities.includes("reasoning")) return "frontier";
  const context = model.limits.contextWindow;
  if (context === undefined) return undefined;
  return context > 64_000 ? "balanced" : "fast";
}

export function toModelFacts(model: CatalogModel): CatalogModelFacts {
  const { pricing } = model;
  return {
    providerId: model.providerId,
    modelId: model.modelId,
    canonicalModelId: model.canonicalId,
    displayName: model.displayName,
    capabilities: [...model.capabilities],
    modalities: [...model.inputModalities],
    contextWindow: model.limits.contextWindow,
    maxOutputTokens: model.limits.maxOutputTokens,
    costBasis: pricing
      ? {
          inputPerMillion: pricing.inputPerMillion,
          outputPerMillion: pricing.outputPerMillion,
          currency: pricing.currency,
        }
      : undefined,
    tierClass: deriveTierClass(model),
    dataHandling: model.dataHandling,
    metadataSource: "models.dev",
  };
}
