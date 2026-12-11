import type {
  ModelRoute,
  ModelCostBasis,
  ModelRouteStatus,
} from "@spineworkspace/contracts/infrastructure";
import type { TenantRouteContext } from "./catalog-adapter";
import type { ModelsDevCatalog, ModelsDevModelInfo } from "./models-dev-catalog";

export interface HostReportedModel {
  model_id: string;
  is_active_model?: boolean;
  attestation_level?: "self_reported" | "server_verified" | "curated";
  enumeration_complete?: boolean;
  observed_at?: string;
  status?: string;
  report_id?: string;
  report_attestation?: string;
}

export interface HostEstateEntry {
  id: string; // e.g. "openai-chatgpt", "claude-desktop", "cursor", "antigravity"
  kind?: string;
  host_family?:
    | "chatgpt"
    | "claude"
    | "gemini"
    | "perplexity"
    | "opencode"
    | "cursor"
    | "antigravity"
    | "grok"
    | string;
  models?: HostReportedModel[];
  status?: string;
  auth?: string;
  mcp?: unknown;
}

export interface HostEstateReport {
  hosts?: Record<string, HostEstateEntry> | HostEstateEntry[];
  summary?: {
    models?: Array<{ host_id: string; model_id: string; attestation_level?: string }>;
  };
  estate?: Record<string, HostEstateEntry>;
}

export interface HostRouteDerivationOptions {
  context?: TenantRouteContext;
  /**
   * @deprecated Adapter presence is discovery only and cannot establish execution authority.
   * Retained for caller compatibility; ignored by route derivation.
   */
  hasExecutionAdapter?: (hostId: string, hostFamily?: string) => boolean;
}

/**
 * Searches the models.dev catalog for a model entry matching the host-reported model_id.
 * Matches with provider priority based on host_family, then falls back to global search.
 */
function findCatalogModel(
  modelId: string,
  hostFamily: string | undefined,
  catalog?: ModelsDevCatalog
): { model: ModelsDevModelInfo; providerId: string } | undefined {
  if (!catalog || !modelId) return undefined;

  const normalizedModelId = modelId.toLowerCase().trim();

  // 1. Direct provider match based on host_family
  const familyToProvider: Record<string, string> = {
    chatgpt: "openai",
    claude: "anthropic",
    gemini: "google",
    perplexity: "perplexity",
    opencode: "openrouter",
    // Cursor is an aggregator; global catalog matching below resolves the
    // reported model to its actual provider without inventing a provider.
    // Antigravity is Google-backed, so prefer Google's catalog when possible.
    antigravity: "google",
    grok: "xai",
  };

  const prioritizedProvider = hostFamily ? familyToProvider[hostFamily] : undefined;
  if (prioritizedProvider && catalog[prioritizedProvider]?.models) {
    const providerModels = catalog[prioritizedProvider].models!;
    for (const [k, m] of Object.entries(providerModels)) {
      if (
        k.toLowerCase() === normalizedModelId ||
        m.id?.toLowerCase() === normalizedModelId ||
        m.canonical_model_id?.toLowerCase() === normalizedModelId
      ) {
        return { model: m, providerId: prioritizedProvider };
      }
    }
  }

  // 2. Global search across all catalog providers
  for (const [pId, p] of Object.entries(catalog)) {
    if (!p.models) continue;
    for (const [k, m] of Object.entries(p.models)) {
      if (
        k.toLowerCase() === normalizedModelId ||
        m.id?.toLowerCase() === normalizedModelId ||
        m.canonical_model_id?.toLowerCase() === normalizedModelId
      ) {
        return { model: m, providerId: pId };
      }
    }
  }

  return undefined;
}

/**
 * Derives canonical ModelRoutes dynamically from the host estate report.
 *
 * Invariants:
 * 1. Host connection ≠ model discovery ≠ model execution authorization.
 * 2. If a host reports a model but lacks an authorized execution adapter,
 *    it is marked status: "discovered", NOT "ready".
 * 3. Enriches metadata from models.dev with explicit provenance, without
 *    fabricating capabilities for unknown models.
 */
export function deriveHostModelRoutes(
  hostEstate: unknown,
  catalog?: ModelsDevCatalog,
  options: HostRouteDerivationOptions = {}
): ModelRoute[] {
  if (!hostEstate || typeof hostEstate !== "object") {
    return [];
  }

  const raw = hostEstate as HostEstateReport;
  const hosts: HostEstateEntry[] = [];

  // Handle both map and array shapes from various host estate responses
  if (Array.isArray(raw.hosts)) {
    hosts.push(...raw.hosts);
  } else if (raw.hosts && typeof raw.hosts === "object") {
    hosts.push(...Object.values(raw.hosts));
  } else if (raw.estate && typeof raw.estate === "object") {
    for (const [id, e] of Object.entries(raw.estate)) {
      if (!e || typeof e !== "object" || Array.isArray(e)) continue;
      hosts.push({ ...e, id: e.id === undefined ? id : e.id });
    }
  } else if (!raw.hosts && !raw.estate && !raw.summary) {
    // Treat raw as a map of { [hostId]: entry }
    for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        const entry = val as HostEstateEntry;
        hosts.push({ ...entry, id: entry.id === undefined ? id : entry.id });
      }
    }
  }

  const routes: ModelRoute[] = [];
  const now = new Date().toISOString();
  const ctx = options.context ?? {};

  for (const host of hosts) {
    if (!host || typeof host !== "object" || Array.isArray(host)) continue;
    const hostId = host.id;
    if (typeof hostId !== "string" || !hostId.trim()) continue;

    const hostFamily = typeof host.host_family === "string" ? host.host_family : undefined;
    const reportedModels = Array.isArray(host.models) ? host.models : [];

    // A boolean adapter hint is not scoped consent or an execution binding.
    // Discovery stays non-executable until server admission joins real binding evidence.
    const status: ModelRouteStatus = "discovered";

    for (const rep of reportedModels) {
      if (!rep || typeof rep !== "object" || Array.isArray(rep)) continue;
      const modelId = rep.model_id;
      if (!modelId || typeof modelId !== "string" || !modelId.trim()) continue;

      const trimmedModelId = modelId.trim();
      const catalogMatch = findCatalogModel(trimmedModelId, hostFamily, catalog);

      const capabilities: string[] = ["chat"];
      let contextWindow: number | undefined;
      let maxOutputTokens: number | undefined;
      let modalities: string[] = ["text"];
      let costBasis: ModelCostBasis | undefined;
      let tierClass: "frontier" | "balanced" | "fast" | "free" = "balanced";
      let displayName = trimmedModelId;

      let metadataSource: "models.dev" | "host_report" = "host_report";

      if (catalogMatch) {
        const cm = catalogMatch.model;
        metadataSource = "models.dev";
        displayName = cm.name || trimmedModelId;
        if (cm.tool_call) capabilities.push("tools");
        if (cm.reasoning) capabilities.push("reasoning");
        if (cm.structured_output) capabilities.push("structured_output");

        const inputMods = cm.modalities?.input || ["text"];
        if (inputMods.includes("image") || inputMods.includes("vision")) {
          capabilities.push("vision");
        }
        if (inputMods.includes("audio")) {
          capabilities.push("audio");
        }
        modalities = inputMods;

        contextWindow = cm.limit?.context;
        maxOutputTokens = cm.limit?.output;

        const inputCost = cm.cost?.input ?? 0;
        const outputCost = cm.cost?.output ?? 0;
        const isFree = inputCost === 0 && outputCost === 0;

        costBasis = {
          inputPerMillion: inputCost,
          outputPerMillion: outputCost,
          currency: cm.cost?.currency || "USD",
        };

        tierClass = isFree
          ? "free"
          : capabilities.includes("reasoning")
          ? "frontier"
          : (contextWindow ?? 0) > 64000
          ? "balanced"
          : "fast";
      }

      // Host identity and catalog matches do not establish a subscription,
      // quota, or permission to invoke a provider API.
      routes.push({
        route_id: `host:${hostId}:${trimmedModelId}`,
        model_id: trimmedModelId,
        canonical_model_id:
          catalogMatch?.model.canonical_model_id || `${hostFamily || hostId}/${trimmedModelId}`,
        display_name: displayName,
        provider_id:
          catalogMatch && (hostFamily === "cursor" || hostFamily === "antigravity")
            ? catalogMatch.providerId
            : hostFamily || hostId,
        driver_type: "custom",
        source_kind: "host",
        source_id: hostId,
        host_adapter: hostId,
        host_family: hostFamily,
        execution_mode: "host_execution",
        execution_binding_id: undefined,
        tenant_id: ctx.tenantId,
        workspace_id: ctx.workspaceId,
        connection_id: ctx.connectionId,
        actor_id: ctx.actorId,
        capabilities,
        tier_class: tierClass,
        context_window: contextWindow,
        max_output_tokens: maxOutputTokens,
        modalities,
        cost_basis: costBasis,
        observed_at: rep.observed_at || "",
        discovered_via: "host_report",
        attestation_level: rep.attestation_level || "self_reported",
        authorization_state: "pending_consent",
        health_status: "degraded",
        status: ["revoked", "removed", "disconnected", "disabled"].includes(rep.status || "") ? "revoked" : status,
        discovery: {
          source: "host_report",
          observed_at: rep.observed_at || "",
          attestation_level: rep.attestation_level || "self_reported",
        },
        metadata: {
          source: metadataSource,
          verified_at: catalogMatch ? now : undefined,
          context_window: contextWindow,
          max_output_tokens: maxOutputTokens,
          supports_tools: catalogMatch?.model.tool_call,
          supports_reasoning: catalogMatch?.model.reasoning,
        },
      });
    }
  }

  return routes;
}
