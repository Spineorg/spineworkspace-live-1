import type {
  ModelRoute,
  ModelDriverType,
  ModelCostBasis,
  ModelRouteStatus,
} from "@spineworkspace/contracts/infrastructure";
import type { TenantRouteContext } from "./catalog-adapter";

export interface ModelsDevModelInfo {
  id?: string;
  name?: string;
  description?: string;
  family?: string;
  reasoning?: boolean;
  tool_call?: boolean;
  structured_output?: boolean;
  modalities?: {
    input?: string[];
    output?: string[];
  };
  limit?: {
    context?: number;
    input?: number;
    output?: number;
  };
  cost?: {
    input?: number;
    output?: number;
    cache_read?: number;
    cache_write?: number;
    currency?: string;
  };
  canonical_model_id?: string;
  open_weights?: boolean;
  knowledge?: string;
  release_date?: string;
  last_updated?: string;
  status?: string;
}

export interface ModelsDevProviderInfo {
  id?: string;
  name?: string;
  env?: string[];
  npm?: string;
  api?: string;
  doc?: string;
  models?: Record<string, ModelsDevModelInfo>;
}

export type ModelsDevCatalog = Record<string, ModelsDevProviderInfo>;

/**
 * Validates and narrows unknown JSON into a typed ModelsDevCatalog.
 * Never throws; returns empty catalog if unparseable.
 */
export function parseModelsDevCatalog(raw: unknown): ModelsDevCatalog {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const catalog: ModelsDevCatalog = {};
  const entries = Object.entries(raw as Record<string, unknown>);

  for (const [providerId, rawProvider] of entries) {
    if (!rawProvider || typeof rawProvider !== "object" || Array.isArray(rawProvider)) {
      continue;
    }

    const p = rawProvider as Record<string, unknown>;
    const env = Array.isArray(p.env)
      ? p.env.filter((e): e is string => typeof e === "string" && Boolean(e.trim()))
      : [];
    const npm = typeof p.npm === "string" ? p.npm.trim() : undefined;
    const api = typeof p.api === "string" ? p.api.trim() : undefined;
    const name = typeof p.name === "string" ? p.name.trim() : providerId;

    const models: Record<string, ModelsDevModelInfo> = {};
    if (p.models && typeof p.models === "object" && !Array.isArray(p.models)) {
      for (const [modelKey, rawModel] of Object.entries(p.models as Record<string, unknown>)) {
        if (!rawModel || typeof rawModel !== "object" || Array.isArray(rawModel)) {
          continue;
        }

        const m = rawModel as Record<string, unknown>;
        const modelId = typeof m.id === "string" ? m.id.trim() : modelKey;
        const modelName = typeof m.name === "string" ? m.name.trim() : modelId;
        const reasoning = Boolean(m.reasoning);
        const toolCall = Boolean(m.tool_call);
        const structuredOutput = Boolean(m.structured_output);

        let limit: ModelsDevModelInfo["limit"];
        if (m.limit && typeof m.limit === "object" && !Array.isArray(m.limit)) {
          const l = m.limit as Record<string, unknown>;
          limit = {
            context: typeof l.context === "number" ? l.context : undefined,
            input: typeof l.input === "number" ? l.input : undefined,
            output: typeof l.output === "number" ? l.output : undefined,
          };
        }

        let cost: ModelsDevModelInfo["cost"];
        if (m.cost && typeof m.cost === "object" && !Array.isArray(m.cost)) {
          const c = m.cost as Record<string, unknown>;
          cost = {
            input: typeof c.input === "number" ? c.input : undefined,
            output: typeof c.output === "number" ? c.output : undefined,
            cache_read: typeof c.cache_read === "number" ? c.cache_read : undefined,
            cache_write: typeof c.cache_write === "number" ? c.cache_write : undefined,
            currency: typeof c.currency === "string" ? c.currency : "USD",
          };
        }

        let modalities: ModelsDevModelInfo["modalities"];
        if (m.modalities && typeof m.modalities === "object" && !Array.isArray(m.modalities)) {
          const mod = m.modalities as Record<string, unknown>;
          modalities = {
            input: Array.isArray(mod.input)
              ? mod.input.filter((x): x is string => typeof x === "string")
              : undefined,
            output: Array.isArray(mod.output)
              ? mod.output.filter((x): x is string => typeof x === "string")
              : undefined,
          };
        }

        models[modelKey] = {
          id: modelId,
          name: modelName,
          description: typeof m.description === "string" ? m.description : undefined,
          family: typeof m.family === "string" ? m.family : undefined,
          reasoning,
          tool_call: toolCall,
          structured_output: structuredOutput,
          limit,
          cost,
          modalities,
          canonical_model_id:
            typeof m.canonical_model_id === "string" ? m.canonical_model_id : undefined,
          open_weights: typeof m.open_weights === "boolean" ? m.open_weights : undefined,
          knowledge: typeof m.knowledge === "string" ? m.knowledge : undefined,
          release_date: typeof m.release_date === "string" ? m.release_date : undefined,
          last_updated: typeof m.last_updated === "string" ? m.last_updated : undefined,
          status: typeof m.status === "string" ? m.status : undefined,
        };
      }
    }

    catalog[providerId] = {
      id: typeof p.id === "string" ? p.id.trim() : providerId,
      name,
      env,
      npm,
      api,
      doc: typeof p.doc === "string" ? p.doc.trim() : undefined,
      models,
    };
  }

  return catalog;
}

/**
 * Strict, explicitly registered driver compatibility map.
 * Unknown or unverified AI SDK packages are mapped to "unsupported" and stay unavailable.
 */
const SUPPORTED_DRIVERS: Record<string, ModelDriverType> = {
  "@ai-sdk/openai": "openai",
  "@ai-sdk/anthropic": "anthropic",
  "@ai-sdk/google": "google",
  "@ai-sdk/perplexity": "openai-compatible",
  "@openrouter/ai-sdk-provider": "openai-compatible",
  "@ai-sdk/openai-compatible": "openai-compatible",
  // Vercel AI Gateway exposes an OpenAI-compatible surface at ai-gateway.vercel.sh/v1.
  "@ai-sdk/gateway": "openai-compatible",
};

/**
 * Maps the npm package name from models.dev to the canonical driver type.
 * Never silently downgrades unsupported packages to openai-compatible.
 */
export function npmToDriver(npm?: string): ModelDriverType {
  if (!npm) return "unsupported";
  return SUPPORTED_DRIVERS[npm.trim()] ?? "unsupported";
}

/**
 * Derives canonical ModelRoutes dynamically from the models.dev catalog for
 * providers with active credentials. Zero hardcoded model identifiers.
 * Enforces the status lifecycle: "ready" | "discovered" | "unavailable".
 */
export function deriveProviderRoutes(
  catalog: ModelsDevCatalog,
  hasCredential: (envVars: string[], providerId: string) => boolean,
  context: TenantRouteContext = {}
): ModelRoute[] {
  const routes: ModelRoute[] = [];
  const now = new Date().toISOString();

  for (const [providerId, provider] of Object.entries(catalog)) {
    const hasCreds = hasCredential(provider.env || [], providerId);
    if (!hasCreds) {
      continue;
    }

    const driverType = npmToDriver(provider.npm);
    const isDriverSupported = driverType !== "unsupported";
    const baseUrl = provider.api || context.baseUrl;

    for (const [modelKey, model] of Object.entries(provider.models || {})) {
      const modelId = model.id || modelKey;
      if (!modelId) continue;

      const displayName = model.name || modelId;
      const capabilities: string[] = ["chat"];
      if (model.tool_call) capabilities.push("tools");
      if (model.reasoning) capabilities.push("reasoning");
      if (model.structured_output) capabilities.push("structured_output");

      const inputModalities = model.modalities?.input || ["text"];
      if (inputModalities.includes("image") || inputModalities.includes("vision")) {
        capabilities.push("vision");
      }
      if (inputModalities.includes("audio")) {
        capabilities.push("audio");
      }

      const inputCost = model.cost?.input ?? 0;
      const outputCost = model.cost?.output ?? 0;
      const isFree = inputCost === 0 && outputCost === 0;

      const costBasis: ModelCostBasis = {
        inputPerMillion: inputCost,
        outputPerMillion: outputCost,
        currency: model.cost?.currency || "USD",
      };

      const contextWindow = model.limit?.context;
      const maxOutputTokens = model.limit?.output;

      const tierClass: "frontier" | "balanced" | "fast" | "free" = isFree
        ? "free"
        : capabilities.includes("reasoning")
        ? "frontier"
        : (contextWindow ?? 0) > 64000
        ? "balanced"
        : "fast";

      const status: ModelRouteStatus = !isDriverSupported
        ? "unavailable"
        : hasCreds
        ? "ready"
        : "discovered";

      routes.push({
        route_id: `${providerId}:${modelId}`,
        model_id: modelId,
        canonical_model_id: model.canonical_model_id || `${providerId}/${modelId}`,
        display_name: displayName,
        provider_id: providerId,
        driver_type: driverType,
        base_url: baseUrl,
        source_kind: isFree ? "platform_free" : "tenant_provider",
        source_id: providerId,
        execution_mode: "direct_inference",
        tenant_id: context.tenantId,
        workspace_id: context.workspaceId,
        connection_id: context.connectionId,
        actor_id: context.actorId,
        capabilities,
        tier_class: tierClass,
        context_window: contextWindow,
        max_output_tokens: maxOutputTokens,
        modalities: inputModalities,
        cost_basis: costBasis,
        observed_at: now,
        discovered_via: "provider_catalog",
        attestation_level: "server_verified",
        authorization_state: status === "ready" ? "authorized" : "denied",
        health_status: status === "ready" ? "healthy" : "unhealthy",
        status,
        discovery: {
          source: "provider_catalog",
          observed_at: now,
          attestation_level: "server_verified",
        },
        metadata: {
          source: "models.dev",
          verified_at: now,
          context_window: contextWindow,
          max_output_tokens: maxOutputTokens,
          supports_tools: model.tool_call,
          supports_reasoning: model.reasoning,
        },
      });
    }
  }

  return routes;
}
