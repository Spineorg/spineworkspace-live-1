/**
 * Model route inventory for the intelligence service.
 *
 * The service holds provider credentials in its own environment. This module
 * turns those credentials plus the models.dev catalog into admitted
 * `ModelRoute`s, so the tenant model gateway has real inventory to resolve
 * against instead of throwing on an empty list.
 *
 * Nothing here grants authority by itself: a route only exists when the
 * deployment holds a server-side credential for its provider, and the gateway
 * still applies tenant, principal, freshness, and capability-floor gates.
 */

import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import {
  bindProviderRoutes,
  classifyModelGatewayError,
  createProviderCredentialResolver,
  createTenantModelGateway,
  deriveProviderRoutes,
  parseModelsDevCatalog,
  type ModelRouteBlockState,
  type ModelsDevCatalog,
  type ProviderCredentialBinding,
  type ResolvedModelCredential,
} from "@spineworkspace/cloudflare-adapters";

import { readIntelligenceControl, restrictModelRoutes } from "../console/workspace-policy";

export interface IntelligenceModelEnv {
  D1?: D1Database;
  OPENROUTER_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  XAI_API_KEY?: string;
  MODELS_DEV_CATALOG_URL?: string;
  MODELS_DEV_OFFLINE?: string;
  [key: string]: unknown;
}

export type DataClassification =
  | "public"
  | "internal"
  | "confidential"
  | "restricted"
  | "personal";

export interface IntelligenceModelInventory {
  routes: ModelRoute[];
  resolveCredential: (route: ModelRoute) => ResolvedModelCredential | undefined;
  catalogState: "loaded" | "unavailable";
  providerCount: number;
}

const CATALOG_TTL_MS = 60 * 60 * 1000;
const DEFAULT_CATALOG_URL = "https://models.dev/api.json";

let cachedCatalog: { at: number; catalog: ModelsDevCatalog } | null = null;

export function resetIntelligenceCatalogCache(): void {
  cachedCatalog = null;
}

async function loadCatalog(
  env: IntelligenceModelEnv,
  timeoutMs: number
): Promise<{ catalog: ModelsDevCatalog; state: "loaded" | "unavailable" }> {
  const now = Date.now();
  if (cachedCatalog && now - cachedCatalog.at < CATALOG_TTL_MS) {
    return { catalog: cachedCatalog.catalog, state: "loaded" };
  }

  if (env.MODELS_DEV_OFFLINE === "true") {
    return { catalog: {}, state: "unavailable" };
  }

  const url = env.MODELS_DEV_CATALOG_URL?.trim() || DEFAULT_CATALOG_URL;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timer);

    if (!response.ok) {
      return cachedCatalog
        ? { catalog: cachedCatalog.catalog, state: "loaded" }
        : { catalog: {}, state: "unavailable" };
    }

    const catalog = parseModelsDevCatalog(await response.json());
    cachedCatalog = { at: now, catalog };
    return { catalog, state: "loaded" };
  } catch {
    return cachedCatalog
      ? { catalog: cachedCatalog.catalog, state: "loaded" }
      : { catalog: {}, state: "unavailable" };
  }
}

/**
 * Resolves one credential binding per catalog provider, using the provider's own
 * declared env names. The binding identity is the credential, not the provider.
 */
export function providerCredentialBindings(
  catalog: ModelsDevCatalog,
  env: IntelligenceModelEnv
): Record<string, ProviderCredentialBinding> {
  const bindings: Record<string, ProviderCredentialBinding> = {};

  for (const [providerId, provider] of Object.entries(catalog)) {
    const envVar = (provider.env ?? []).find((name) => {
      const value = env[name];
      return typeof value === "string" && value.trim().length > 0;
    });
    if (!envVar) continue;

    bindings[providerId] = {
      connectionId: `provider-credential:${providerId}:${envVar}`,
      credentialEnvVar: envVar,
      apiKey: String(env[envVar]).trim(),
      baseUrl: provider.api,
    };
  }

  return bindings;
}

export async function discoverIntelligenceModelInventory(options: {
  env: IntelligenceModelEnv;
  tenantId: string;
  principalId: string;
  workspaceId?: string;
  timeoutMs?: number;
}): Promise<IntelligenceModelInventory> {
  const { catalog, state } = await loadCatalog(
    options.env,
    options.timeoutMs ?? 1500
  );
  const bindings = providerCredentialBindings(catalog, options.env);

  const derived = deriveProviderRoutes(catalog, (_envVars, providerId) =>
    Boolean(bindings[providerId])
  );

  const routes = bindProviderRoutes(derived, bindings, {
    tenantId: options.tenantId,
    actorId: options.principalId,
    workspaceId: options.workspaceId,
  });

  return {
    routes,
    resolveCredential: createProviderCredentialResolver(bindings),
    catalogState: state,
    providerCount: Object.keys(bindings).length,
  };
}

/** Workspace policy can only restrict routes already admitted by the server. */
export async function buildIntelligenceModelInventory(options: Parameters<typeof discoverIntelligenceModelInventory>[0]): Promise<IntelligenceModelInventory> {
  const inventory = await discoverIntelligenceModelInventory(options);
  if (!options.workspaceId) return inventory; // Retained non-workspace service callers do not claim Console policy coverage.
  const control = await readIntelligenceControl(options.env.D1, options.tenantId, options.workspaceId);
  return { ...inventory, routes: restrictModelRoutes(inventory.routes, control.policy) };
}

export { resolveModelPrincipal } from "./model-principal";

export type GovernedModelOutcome =
  | {
      ok: true;
      content: string;
      model: string;
      provider: string;
      cost?: number;
    }
  | { ok: false; state: ModelRouteBlockState; reason: string };

/**
 * Runs one governed generation. A blocked route is reported as a blocked route;
 * it is never converted into heuristic output.
 */
export async function generateWithGovernedModel(options: {
  env: IntelligenceModelEnv;
  tenantId: string;
  principalId: string;
  workspaceId?: string;
  intent: string;
  prompt: string;
  systemPrompt?: string;
  maxTokens?: number;
  dataClassification?: DataClassification;
  timeoutMs?: number;
}): Promise<GovernedModelOutcome> {
  const inventory = await buildIntelligenceModelInventory(options);

  if (inventory.routes.length === 0) {
    return {
      ok: false,
      state: "activation_required",
      reason:
        inventory.catalogState === "unavailable"
          ? "Model catalog unavailable and no admitted provider credential is configured."
          : "No provider credential is configured for any catalog provider.",
    };
  }

  const gateway = createTenantModelGateway({
    tenantId: options.tenantId,
    principalId: options.principalId,
    workspaceId: options.workspaceId,
    intent: options.intent,
    availableRoutes: inventory.routes,
    resolveCredential: inventory.resolveCredential,
    dataClassification: options.dataClassification,
    capabilityFloor: { requiredCapabilities: ["chat"] },
    env: options.env,
  });

  try {
    const response = await gateway.generate({
      prompt: options.prompt,
      systemPrompt: options.systemPrompt,
      maxTokens: options.maxTokens,
    });
    return {
      ok: true,
      content: response.content,
      model: response.model,
      provider: response.provider,
      cost: response.cost,
    };
  } catch (error) {
    const { state, reason } = classifyModelGatewayError(error);
    return { ok: false, state, reason };
  }
}
