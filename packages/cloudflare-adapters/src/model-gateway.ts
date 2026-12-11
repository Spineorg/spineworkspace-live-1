import type {
  ModelGateway,
  ModelRequest,
  ModelResponse,
  ModelResponseSource,
  ModelRoute,
  ModelRoutingAuthority,
} from "@spineworkspace/contracts/infrastructure";
import {
  createTenantModelGateway,
  type ResolvedModelCredential,
} from "@spineworkspace/model-gateway";

/** Provider binding for a host adapter. Runtime code asks for the host, not a model id. */
export function hostProviderModel(provider: "google" | "anthropic"): string {
  switch (provider) {
    case "google":
      return "gemini-1.5-flash";
    case "anthropic":
      return "claude-3-5-sonnet-20241022";
  }
}

/** Minimal Workers AI surface — no `Ai` type from workers-types in contracts. */
export interface CloudflareAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

export interface AiSearchBinding {
  search(
    query: string,
    options: { limit?: number; includeVectors?: boolean }
  ): Promise<{ results?: Array<{ text?: string; score?: number; metadata?: Record<string, unknown> }> }>;
}

export interface CloudflareModelGatewayConfig {
  ai?: CloudflareAiBinding;
  workersAiBindingId?: string;
  openRouterApiKey?: string;
  openaiApiKey?: string;
  xaiApiKey?: string;
  googleApiKey?: string;
  anthropicApiKey?: string;
  aiGatewayId?: string;
  aiGatewayAccountId?: string;
  aiSearch?: AiSearchBinding;
  availableRoutes?: ModelRoute[];
  authority?: ModelRoutingAuthority;
  /** Deployment environment used to resolve provider credentials and endpoints. */
  env?: Record<string, unknown>;
  credentialsByProvider?: Record<string, ResolvedModelCredential>;
  resolveCredential?: (
    route: ModelRoute
  ) => Promise<ResolvedModelCredential | undefined> | ResolvedModelCredential | undefined;
  /** Designated server intent, never taken from request metadata. */
  intent?: string;
}

async function augmentWithRetrieval(
  request: ModelRequest,
  config: CloudflareModelGatewayConfig
): Promise<{ prompt: string; sources: ModelResponseSource[] }> {
  let prompt = request.prompt;
  const sources: ModelResponseSource[] = [];

  if (request.useRetrieval && config.aiSearch) {
    try {
      const searchResult = await config.aiSearch.search(request.prompt, {
        limit: 5,
        includeVectors: false,
      });
      if (searchResult?.results?.length) {
        for (const r of searchResult.results) {
          sources.push({
            title: (r.metadata?.title as string) || "Untitled",
            url: r.metadata?.url as string | undefined,
            score: r.score,
          });
        }
        const ragContext = searchResult.results.map((r) => r.text ?? "").join("\n\n");
        prompt = `Context from knowledge base:\n${ragContext}\n\nQuestion: ${request.prompt}`;
      }
    } catch (err) {
      console.error("[CloudflareModelGateway] retrieval failed:", err);
    }
  }

  return { prompt, sources };
}

export function createCloudflareModelGateway(config: CloudflareModelGatewayConfig): ModelGateway {
  const gateway = createTenantModelGateway({
    tenantId: config.authority?.tenantId || "",
    principalId: config.authority?.principalId || "",
    workspaceId: config.authority?.workspaceId,
    activeHost: config.authority?.activeHost,
    platformRouteAuthorization: config.authority?.platformRouteAuthorization,
    intent: config.intent,
    availableRoutes: config.availableRoutes,
    env: config.env ?? {},
    credentialsByProvider: config.credentialsByProvider,
    resolveCredential: config.resolveCredential,
    // A Workers binding is a transport, not evidence that any model is admitted.
    generatePlatform: config.ai ? async (route, request) => {
      if (route.provider_id !== "cloudflare-workers-ai" || route.execution_mode !== "direct_inference" ||
          route.execution_binding_id !== config.workersAiBindingId) {
        throw new Error("Platform route does not match the configured Workers AI transport");
      }
      const messages = [...(request.messages || [])];
      if (!messages.some(message => message.role !== "system")) messages.push({ role: "user", content: request.prompt });
      const result = await config.ai!.run(route.model_id, {
        messages: request.systemPrompt ? [{ role: "system", content: request.systemPrompt }, ...messages] : messages,
        ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
      }) as { response?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      if (!result || typeof result.response !== "string" || !result.response.trim()) {
        throw new Error("Workers AI returned no model response");
      }
      const input = result.usage?.prompt_tokens;
      const output = result.usage?.completion_tokens;
      const prices = route.cost_basis;
      const cost = typeof input === "number" && typeof output === "number" &&
        typeof prices?.inputPerMillion === "number" && typeof prices.outputPerMillion === "number"
        ? (input * prices.inputPerMillion + output * prices.outputPerMillion) / 1_000_000 : undefined;
      return { content: result.response, model: route.model_id, provider: route.provider_id, cached: false, cost };
    } : undefined,
  });
  return {
    async generate(request: ModelRequest): Promise<ModelResponse> {
      const { prompt, sources } = await augmentWithRetrieval(request, config);
      const response = await gateway.generate({ ...request, prompt });
      return sources.length ? { ...response, sources } : response;
    },
  };
}
