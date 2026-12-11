import type {
  ModelRoute,
  ModelDriverType,
  ModelCostBasis,
} from "@spineworkspace/contracts/infrastructure";

export interface TenantRouteContext {
  tenantId?: string;
  workspaceId?: string;
  connectionId?: string;
  actorId?: string;
  baseUrl?: string;
}

/**
 * Normalizes OpenRouter models catalog into canonical ModelRoutes.
 * Verbatim IDs and labels are strictly preserved.
 */
export function convertOpenRouterCatalog(
  rawCatalog: unknown,
  context: TenantRouteContext = {}
): ModelRoute[] {
  if (!rawCatalog || typeof rawCatalog !== "object") return [];

  const data = Array.isArray((rawCatalog as { data?: unknown }).data)
    ? (rawCatalog as { data: unknown[] }).data
    : Array.isArray(rawCatalog)
    ? (rawCatalog as unknown[])
    : [];

  const now = new Date().toISOString();
  const routes: ModelRoute[] = [];

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const model = item as Record<string, unknown>;
    const modelId = typeof model.id === "string" ? model.id.trim() : "";
    if (!modelId) continue;

    const displayName = typeof model.name === "string" ? model.name : modelId;
    const pricing = (model.pricing || {}) as Record<string, unknown>;
    const promptCost = Number(pricing.prompt ?? 0);
    const completionCost = Number(pricing.completion ?? 0);

    const isFree =
      modelId.endsWith(":free") || (promptCost === 0 && completionCost === 0);

    const contextLength =
      typeof model.context_length === "number" ? model.context_length : undefined;

    // Architecture metadata if available
    const architecture = (model.architecture || {}) as Record<string, unknown>;
    const rawModality = architecture.modality;
    const modalities: string[] = ["text"];
    if (typeof rawModality === "string" && rawModality.includes("image")) {
      modalities.push("image");
    }

    // Detect capabilities
    const capabilities: string[] = ["chat"];
    const idLower = modelId.toLowerCase();
    if (
      idLower.includes("deepseek-r1") ||
      idLower.includes("o1") ||
      idLower.includes("o3") ||
      idLower.includes("reason") ||
      idLower.includes("thinking")
    ) {
      capabilities.push("reasoning");
    }
    if (idLower.includes("coder") || idLower.includes("code")) {
      capabilities.push("coding");
    }
    if (modalities.includes("image") || idLower.includes("vision")) {
      capabilities.push("vision");
    }
    if (
      Array.isArray(model.supported_parameters) &&
      model.supported_parameters.includes("tools")
    ) {
      capabilities.push("tools");
    }

    // Cost basis in per-million tokens
    const costBasis: ModelCostBasis | undefined = isFree
      ? { inputPerMillion: 0, outputPerMillion: 0, currency: "USD" }
      : {
          inputPerMillion: promptCost * 1_000_000,
          outputPerMillion: completionCost * 1_000_000,
          currency: "USD",
        };

    const tierClass: "frontier" | "balanced" | "fast" | "free" = isFree
      ? "free"
      : capabilities.includes("reasoning")
      ? "frontier"
      : (contextLength ?? 0) > 64000
      ? "balanced"
      : "fast";

    routes.push({
      route_id: `openrouter:${modelId}`,
      model_id: modelId,
      display_name: displayName,
      provider_id: "openrouter",
      driver_type: "openai-compatible",
      base_url: context.baseUrl || "https://openrouter.ai/api/v1",
      source_kind: isFree ? "platform_free" : "tenant_provider",
      execution_mode: "direct_inference",
      tenant_id: context.tenantId,
      workspace_id: context.workspaceId,
      connection_id: context.connectionId,
      actor_id: context.actorId,
      capabilities,
      tier_class: tierClass,
      context_window: contextLength,
      modalities,
      cost_basis: costBasis,
      observed_at: now,
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
      authorization_state: "authorized",
      health_status: "healthy",
    });
  }

  return routes;
}

/**
 * Normalizes Cloudflare Workers AI model listings into canonical ModelRoutes.
 */
export function convertWorkersAICatalog(
  rawCatalog: unknown,
  context: TenantRouteContext = {}
): ModelRoute[] {
  if (!rawCatalog || typeof rawCatalog !== "object") return [];

  const data = Array.isArray((rawCatalog as { result?: unknown }).result)
    ? (rawCatalog as { result: unknown[] }).result
    : Array.isArray(rawCatalog)
    ? (rawCatalog as unknown[])
    : [];

  const now = new Date().toISOString();
  const routes: ModelRoute[] = [];

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const model = item as Record<string, unknown>;
    const modelId = typeof model.name === "string" ? model.name.trim() : "";
    if (!modelId) continue;

    const displayName =
      typeof model.description === "string" && model.description
        ? model.description
        : modelId;

    const capabilities: string[] = ["chat"];
    const idLower = modelId.toLowerCase();
    if (idLower.includes("deepseek-r1") || idLower.includes("reasoning")) {
      capabilities.push("reasoning");
    }
    if (idLower.includes("coder") || idLower.includes("code")) {
      capabilities.push("coding");
    }
    if (idLower.includes("vision") || idLower.includes("vl")) {
      capabilities.push("vision");
    }

    routes.push({
      route_id: `cf-workers-ai:${modelId}`,
      model_id: modelId,
      display_name: displayName,
      provider_id: "cloudflare-workers-ai",
      driver_type: "openai-compatible",
      base_url: context.baseUrl,
      source_kind: "platform_free",
      execution_mode: "direct_inference",
      tenant_id: context.tenantId,
      workspace_id: context.workspaceId,
      connection_id: context.connectionId,
      capabilities,
      tier_class: "free",
      modalities: capabilities.includes("vision") ? ["text", "image"] : ["text"],
      observed_at: now,
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
      authorization_state: "authorized",
      health_status: "healthy",
    });
  }

  return routes;
}

/**
 * Converts standard provider list-models response (OpenAI, Anthropic, Google, DeepSeek, Groq, etc.)
 * into canonical ModelRoutes.
 */
export function convertStandardProviderCatalog(
  providerId: string,
  driverType: ModelDriverType,
  rawCatalog: unknown,
  context: TenantRouteContext = {}
): ModelRoute[] {
  if (!rawCatalog || typeof rawCatalog !== "object") return [];

  const data = Array.isArray((rawCatalog as { data?: unknown }).data)
    ? (rawCatalog as { data: unknown[] }).data
    : Array.isArray((rawCatalog as { models?: unknown }).models)
    ? (rawCatalog as { models: unknown[] }).models
    : Array.isArray(rawCatalog)
    ? (rawCatalog as unknown[])
    : [];

  const now = new Date().toISOString();
  const routes: ModelRoute[] = [];

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const model = item as Record<string, unknown>;
    // Some providers use `id`, others use `name` (e.g. Google format `models/gemini-1.5-flash`)
    let modelId = typeof model.id === "string" ? model.id.trim() : "";
    if (!modelId && typeof model.name === "string") {
      modelId = model.name.trim();
    }
    if (!modelId) continue;

    const displayName =
      typeof model.display_name === "string"
        ? model.display_name
        : typeof model.displayName === "string"
        ? model.displayName
        : modelId;

    const idLower = modelId.toLowerCase();

    // Extract supplied capabilities: supports array, comma-separated string, or boolean map object { tools: true, vision: true }
    let rawCaps: string[] = [];
    if (Array.isArray(model.capabilities)) {
      rawCaps = model.capabilities.filter((c): c is string => typeof c === "string");
    } else if (typeof model.capabilities === "string") {
      rawCaps = model.capabilities.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (model.capabilities && typeof model.capabilities === "object") {
      rawCaps = Object.entries(model.capabilities)
        .filter(([, v]) => Boolean(v))
        .map(([k]) => k.trim());
    }

    // Inferred baseline capabilities
    const inferredCaps: string[] = ["chat"];
    if (
      idLower.includes("reason") ||
      idLower.includes("deepseek-r1") ||
      idLower.includes("o1") ||
      idLower.includes("o3") ||
      idLower.includes("thinking")
    ) {
      inferredCaps.push("reasoning");
    }
    if (idLower.includes("code") || idLower.includes("coder") || idLower.includes("codestral")) {
      inferredCaps.push("coding");
    }
    if (
      idLower.includes("vision") ||
      idLower.includes("vl") ||
      idLower.includes("gemini") ||
      idLower.includes("gpt-4o") ||
      idLower.includes("claude-3")
    ) {
      inferredCaps.push("vision");
    }
    inferredCaps.push("tools");

    // Merge supplied capabilities with inferred capabilities without duplicates
    const capabilities = Array.from(new Set([...rawCaps, ...inferredCaps]));

    // Extract supplied modalities: supports array, comma-separated string, or boolean map object
    let rawModalities: string[] = [];
    if (Array.isArray(model.modalities)) {
      rawModalities = model.modalities.filter((m): m is string => typeof m === "string");
    } else if (typeof model.modalities === "string") {
      rawModalities = model.modalities.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (model.modalities && typeof model.modalities === "object") {
      rawModalities = Object.entries(model.modalities)
        .filter(([, v]) => Boolean(v))
        .map(([k]) => k.trim());
    }

    const inferredModalities = capabilities.includes("vision") ? ["text", "image"] : ["text"];
    const modalities = Array.from(new Set([...rawModalities, ...inferredModalities]));

    const contextLength =
      typeof model.context_window === "number"
        ? model.context_window
        : typeof model.inputTokenLimit === "number"
        ? model.inputTokenLimit
        : undefined;

    const maxOutputTokens =
      typeof model.max_output_tokens === "number"
        ? model.max_output_tokens
        : typeof model.outputTokenLimit === "number"
        ? model.outputTokenLimit
        : undefined;

    const tierClass: "frontier" | "balanced" | "fast" | "free" =
      capabilities.includes("reasoning")
        ? "frontier"
        : (contextLength ?? 0) > 64000
        ? "balanced"
        : "fast";

    routes.push({
      route_id: `${providerId}:${modelId}`,
      model_id: modelId,
      display_name: displayName,
      provider_id: providerId,
      driver_type: driverType,
      base_url: context.baseUrl,
      source_kind: "tenant_provider",
      execution_mode: "direct_inference",
      tenant_id: context.tenantId,
      workspace_id: context.workspaceId || undefined,
      connection_id: context.connectionId,
      actor_id: context.actorId,
      capabilities,
      tier_class: tierClass,
      context_window: contextLength,
      max_output_tokens: maxOutputTokens,
      modalities,
      observed_at: now,
      discovered_via: "provider_catalog",
      attestation_level: "server_verified",
      authorization_state: "authorized",
      health_status: "healthy",
    });
  }

  return routes;
}
