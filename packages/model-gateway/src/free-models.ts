/**
 * Free-model routing — the Spine AI Model Control Plane's free-inference path
 * (ADR-2026-11-16-05 decisions 2 and 5).
 *
 * Only three kinds of endpoint are routable, and only for models proven free:
 * - openrouter: a model is free when its id ends in `:free` AND the live
 *   catalogue prices prompt, completion and request at zero. Each answer must
 *   also report the `:free` model and, when OpenRouter reports cost, zero cost.
 * - ollama: self-hosted inference at a configured base URL (no provider charge).
 * - openai-compatible: any other endpoint, only when its configuration declares
 *   it free and lists its models with their capabilities. Nothing is guessed.
 *
 * There is no paid fallback. Discovery, retries and responses never authorize
 * one: when no free model can answer, the router throws FreeModelError and the
 * caller reports it.
 */
export type FreeEndpointKind = "openrouter" | "ollama" | "openai-compatible";
export interface DeclaredModel { id: string; contextLength: number; supportsTools: boolean }
export interface FreeEndpoint {
  id: string; kind: FreeEndpointKind; baseUrl: string; apiKey?: string;
  declaredFree?: boolean; models?: DeclaredModel[];
}
export interface FreeModel {
  endpointId: string; kind: FreeEndpointKind; model: string;
  contextLength: number; supportsTools: boolean;
}
export interface ToolDefinition {
  type: "function";
  function: { name: string; description?: string; parameters: Record<string, unknown> };
}
export interface ToolCall {
  id: string; type: "function"; function: { name: string; arguments: string };
}
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool"; content: string | null;
  tool_calls?: ToolCall[]; tool_call_id?: string; name?: string;
}
export interface FreeChatRequest {
  messages: ChatMessage[]; tools?: ToolDefinition[]; preferredModels?: string[];
  maxOutputTokens?: number; retryBudget?: number; temperature?: number;
}
export interface FreeChatAttempt {
  endpointId: string; model: string;
  outcome: "answered" | "rate_limited" | "provider_error" | "not_free" | "invalid_response";
  status?: number; durationMs: number;
}
export interface FreeChatResult {
  endpointId: string; model: string;
  message: { role: "assistant"; content: string | null; tool_calls?: ToolCall[] };
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
  costUsd: 0; attempts: FreeChatAttempt[];
}
export type FreeModelErrorCode = "no_endpoint" | "not_free" | "no_free_model" |
  "context_exceeded" | "tools_unsupported" | "retry_budget_exhausted" | "catalog_unavailable";
export class FreeModelError extends Error {
  constructor(readonly code: FreeModelErrorCode, message: string, readonly attempts: FreeChatAttempt[] = []) {
    super(message); this.name = "FreeModelError";
  }
}
type Fetch = typeof fetch;
// Missing, blank, boolean, negative and non-finite prices are not evidence of zero cost.
const zero = (value: unknown): boolean =>
  (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
  Number.isFinite(Number(value)) && Number(value) === 0;
const trimSlash = (url: string) => url.replace(/\/+$/, "");
export function estimateTokens(request: FreeChatRequest): number {
  return Math.ceil((JSON.stringify(request.messages) + JSON.stringify(request.tools ?? [])).length / 4) +
    (request.maxOutputTokens ?? 1024);
}
type JsonRecord = Record<string, unknown>;
const jsonObject = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
async function getJson(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`catalog_http_${response.status}`);
  return response.json();
}
async function openRouterModels(endpoint: FreeEndpoint, fetchImpl: Fetch): Promise<FreeModel[]> {
  const body = jsonObject(await getJson(fetchImpl, `${trimSlash(endpoint.baseUrl)}/models`));
  const items: unknown[] = Array.isArray(body?.data) ? body.data : [];
  return items.map(jsonObject).filter((item): item is JsonRecord => {
    if (!item || typeof item.id !== "string" || !item.id.endsWith(":free")) return false;
    const pricing = jsonObject(item.pricing);
    return Boolean(pricing && zero(pricing.prompt) && zero(pricing.completion) &&
      (pricing.request === undefined || zero(pricing.request)));
  })
    .map(item => ({ endpointId: endpoint.id, kind: "openrouter" as const, model: String(item.id),
      contextLength: Number(item.context_length) || 0,
      supportsTools: Array.isArray(item.supported_parameters) && item.supported_parameters.includes("tools") }));
}
async function ollamaModels(endpoint: FreeEndpoint, fetchImpl: Fetch): Promise<FreeModel[]> {
  const base = trimSlash(endpoint.baseUrl);
  const tags = jsonObject(await getJson(fetchImpl, `${base}/api/tags`));
  const names: string[] = (Array.isArray(tags?.models) ? tags.models : [])
    .map((item) => jsonObject(item)?.name).filter((name): name is string => typeof name === "string");
  return Promise.all(names.map(async name => {
    const info = jsonObject(await getJson(fetchImpl, `${base}/api/show`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ model: name }) }).catch(() => null)) ?? {};
    const modelInfo = jsonObject(info.model_info) ?? {};
    const key = Object.keys(modelInfo).find(key => key.endsWith(".context_length"));
    return { endpointId: endpoint.id, kind: "ollama" as const, model: name,
      contextLength: key ? Number(modelInfo[key]) || 0 : 0,
      supportsTools: Array.isArray(info.capabilities) && info.capabilities.includes("tools") };
  }));
}
function declaredModels(endpoint: FreeEndpoint): FreeModel[] {
  if (endpoint.declaredFree !== true || !endpoint.models?.length)
    throw new FreeModelError("not_free", "Compatible endpoints must declare free use and list models");
  if (endpoint.models.some(model => !model || typeof model.id !== "string" || !model.id.trim() ||
    !Number.isFinite(model.contextLength) || model.contextLength < 0 || typeof model.supportsTools !== "boolean"))
    throw new FreeModelError("not_free", "Invalid declared-free model capabilities");
  return endpoint.models.map(model => ({ endpointId: endpoint.id, kind: "openai-compatible",
    model: model.id, contextLength: model.contextLength, supportsTools: model.supportsTools }));
}
function chatUrl(endpoint: FreeEndpoint): string {
  const base = trimSlash(endpoint.baseUrl);
  return endpoint.kind === "ollama" ? `${base}/v1/chat/completions` : `${base}/chat/completions`;
}
export class FreeModelRouter {
  private catalog: Promise<FreeModel[]> | null = null;
  constructor(private readonly endpoints: FreeEndpoint[], private readonly fetchImpl: Fetch = (input, init) => fetch(input, init)) {
    const ids = new Set<string>();
    for (const endpoint of endpoints) {
      let url: URL;
      try { url = new URL(endpoint.baseUrl); } catch { throw new FreeModelError("not_free", "Invalid endpoint URL"); }
      if (!endpoint.id || ids.has(endpoint.id) || !["openrouter", "ollama", "openai-compatible"].includes(endpoint.kind) ||
        !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        throw new FreeModelError("not_free", "Endpoint identity or URL is not permitted");
      ids.add(endpoint.id);
    }
  }
  models(): Promise<FreeModel[]> {
    if (!this.catalog) {
      this.catalog = (async () => {
        if (!this.endpoints.length) throw new FreeModelError("no_endpoint", "No free-model endpoint is configured");
        const lists = await Promise.all(this.endpoints.map(async endpoint => {
          if (endpoint.kind === "openai-compatible") return declaredModels(endpoint);
          try { return endpoint.kind === "openrouter" ? await openRouterModels(endpoint, this.fetchImpl) :
            await ollamaModels(endpoint, this.fetchImpl); } catch { return []; }
        }));
        return lists.flat();
      })();
      this.catalog.catch(() => { this.catalog = null; });
    }
    return this.catalog;
  }
  async candidates(request: FreeChatRequest): Promise<FreeModel[]> {
    const all = await this.models();
    if (!all.length) throw new FreeModelError("no_free_model", "No free model is available on any configured endpoint");
    const withTools = request.tools?.length ? all.filter(model => model.supportsTools) : all;
    if (!withTools.length) throw new FreeModelError("tools_unsupported", "No free model supports tool calling");
    const needed = estimateTokens(request);
    const fitting = withTools.filter(model => model.contextLength === 0 || model.contextLength >= needed);
    if (!fitting.length) throw new FreeModelError("context_exceeded", `No free model has a context window of ${needed} tokens`);
    const preferred = request.preferredModels ?? [];
    const rank = (model: FreeModel) => { const index = preferred.indexOf(model.model); return index < 0 ? preferred.length : index; };
    return [...fitting].sort((a, b) => rank(a) - rank(b) || b.contextLength - a.contextLength);
  }
  async chat(request: FreeChatRequest): Promise<FreeChatResult> {
    const candidates = await this.candidates(request);
    const rawBudget = request.retryBudget ?? 3;
    const budget = Number.isFinite(rawBudget) ? Math.min(Math.max(Math.floor(rawBudget), 1), 6) : 3;
    const attempts: FreeChatAttempt[] = [];
    for (let index = 0; index < budget && index < candidates.length * 2; index++) {
      const candidate = candidates[index % candidates.length];
      const endpoint = this.endpoints.find(item => item.id === candidate.endpointId)!;
      const started = Date.now();
      const record = (outcome: FreeChatAttempt["outcome"], status?: number) => attempts.push({
        endpointId: endpoint.id, model: candidate.model, outcome, status, durationMs: Date.now() - started });
      let response: Response;
      try {
        response = await this.fetchImpl(chatUrl(endpoint), {
          method: "POST", redirect: "manual",
          headers: { "content-type": "application/json", ...(endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {}) },
          body: JSON.stringify({ model: candidate.model, messages: request.messages,
            ...(request.tools?.length ? { tools: request.tools } : {}),
            ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            ...(endpoint.kind === "openrouter" ? { usage: { include: true },
              provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0 } } } : {}) }),
          signal: AbortSignal.timeout(120_000),
        });
      } catch { record("provider_error"); continue; }
      if (!response.ok) { record(response.status === 429 ? "rate_limited" : "provider_error", response.status); continue; }
      const body = jsonObject(await response.json().catch(() => null));
      const choices = Array.isArray(body?.choices) ? body.choices : [];
      const message = jsonObject(jsonObject(choices[0])?.message);
      if (!message || (typeof message.content !== "string" && !Array.isArray(message.tool_calls))) {
        record("invalid_response", response.status); continue;
      }
      const usage = body ? jsonObject(body.usage) : null;
      // OpenRouter sometimes reports the requested free model without its suffix.
      // That alias requires explicit zero-cost evidence; an unrelated :free ID is not accepted.
      const reportedModel = body?.model;
      const exact = reportedModel === candidate.model;
      const aliasWithZeroCost = reportedModel === candidate.model.replace(/:free$/, "") && zero(usage?.cost);
      const hasCost = usage && Object.prototype.hasOwnProperty.call(usage, "cost");
      if ((endpoint.kind === "openrouter" && (!exact && !aliasWithZeroCost)) ||
        (hasCost && !zero(usage.cost))) {
        record("not_free", response.status);
        throw new FreeModelError("not_free", "Response did not prove the requested free route; answer discarded", attempts);
      }
      record("answered", response.status);
      const promptTokens = Number(usage?.prompt_tokens) || 0;
      const completionTokens = Number(usage?.completion_tokens) || 0;
      return { endpointId: endpoint.id, model: candidate.model,
        message: { role: "assistant", content: typeof message.content === "string" ? message.content : null,
          ...(Array.isArray(message.tool_calls) && message.tool_calls.length ? { tool_calls: message.tool_calls } : {}) },
        usage: { promptTokens, completionTokens, totalTokens: Number(usage?.total_tokens) || promptTokens + completionTokens },
        costUsd: 0, attempts };
    }
    throw new FreeModelError("retry_budget_exhausted", `No free model answered within ${budget} attempt(s)`, attempts);
  }
}
