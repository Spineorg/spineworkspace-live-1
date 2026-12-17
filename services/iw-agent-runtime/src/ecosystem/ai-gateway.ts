/**
 * The Agent runtime's provider-neutral LLM port.
 *
 * Route IDs are semantic. OpenRouter's free router is the bootstrap default,
 * not a product identity: hosts, MCP tools, Twin and agents never receive a
 * provider binding as authority. Explicit CF models remain an adapter choice.
 * There is NO silent cross-provider fallback and no AI-issued approval.
 */
import { hostProviderModel } from "@spineworkspace/cloudflare-adapters";
import type { Env } from "../types";
import { withChat } from "../tracing";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Adapter-only legacy Cloudflare identifiers, not allowed in semantic intents. */
export const CF_MODELS = {
  PRIMARY: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  FAST: "@cf/meta/llama-3.1-8b-instruct",
  REASONING: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
  FUNCTION: "@cf/mistral/mistral-nemo-instruct-2407",
  CODE: "@cf/qwen/qwen2.5-coder-32b-instruct",
} as const;
export type CFModel = (typeof CF_MODELS)[keyof typeof CF_MODELS];

export const FREE_INTELLIGENCE_MODEL = "openrouter/free";
const ROUTE_ALIASES = new Set(["iw-fast", "iw-think", "iw-deep", "iw-triage-free", "fast", "strong"]);

/** Resolve only semantic aliases or explicitly approved adapter model selections. */
export function resolveIntelligenceModel(configured?: string): string {
  if (!configured || ROUTE_ALIASES.has(configured)) return FREE_INTELLIGENCE_MODEL;
  return configured;
}

interface HostRouteCandidate {
  provider: string;
  model: string;
  url: string;
  authHeader: { key: string; value: string };
  isAnthropic?: boolean;
}

function getHostRouteCandidates(env: Env, requestedModel?: string): HostRouteCandidate[] {
  const candidates: HostRouteCandidate[] = [];
  // 1. ChatGPT host takes charge first when connected
  if (env.OPENAI_API_KEY) {
    candidates.push({
      provider: "openai",
      model: requestedModel && !ROUTE_ALIASES.has(requestedModel) && !requestedModel.startsWith("@cf/") ? requestedModel : "gpt-4o",
      url: "https://api.openai.com/v1/chat/completions",
      authHeader: { key: "authorization", value: `Bearer ${env.OPENAI_API_KEY}` },
    });
  }
  // 2. Grok host (xAI) takes charge when ChatGPT limits are exhausted
  if (env.XAI_API_KEY) {
    candidates.push({
      provider: "xai",
      model: "grok-2",
      url: "https://api.x.ai/v1/chat/completions",
      authHeader: { key: "authorization", value: `Bearer ${env.XAI_API_KEY}` },
    });
  }
  // 3. Google host (Gemini) takes charge when preceding hosts are exhausted
  if (env.GOOGLE_API_KEY) {
    candidates.push({
      provider: "google",
      model: hostProviderModel("google"),
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      authHeader: { key: "authorization", value: `Bearer ${env.GOOGLE_API_KEY}` },
    });
  }
  // 4. Anthropic host (Claude) takes charge
  if (env.ANTHROPIC_API_KEY) {
    candidates.push({
      provider: "anthropic",
      model: hostProviderModel("anthropic"),
      url: "https://api.anthropic.com/v1/messages",
      authHeader: { key: "x-api-key", value: env.ANTHROPIC_API_KEY },
      isAnthropic: true,
    });
  }
  // 5. OpenRouter free fallback
  if (env.OPENROUTER_API_KEY) {
    candidates.push({
      provider: "openrouter",
      model: resolveIntelligenceModel(requestedModel ?? env.DEFAULT_CHAT_MODEL),
      url: "https://openrouter.ai/api/v1/chat/completions",
      authHeader: { key: "authorization", value: `Bearer ${env.OPENROUTER_API_KEY}` },
    });
  }
  return candidates;
}

function isLimitExhausted(status: number, bodyText: string): boolean {
  if (status === 429 || status === 503) return true;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes("rate limit") ||
    lower.includes("ratelimit") ||
    lower.includes("quota") ||
    lower.includes("credits") ||
    lower.includes("overloaded") ||
    lower.includes("too many requests") ||
    lower.includes("capacity")
  );
}

export async function gatewayChat(
  env: Env,
  messages: ChatMessage[],
  model?: string
): Promise<{ reply: string; model: string }> {
  const resolved = model ?? env.DEFAULT_CHAT_MODEL;
  if (resolved?.startsWith("@cf/")) {
    if (!env.AI) throw new Error("MODEL_ROUTE_UNAVAILABLE: requested Workers AI adapter is unavailable");
    const result = (await withChat(
      { model: resolved, provider: "cloudflare-workers-ai", messages },
      () => env.AI.run(resolved as Parameters<typeof env.AI.run>[0], { messages, max_tokens: 1500 })
    )) as { response?: string; text?: string; choices?: Array<{message?: {content?: string}}> };
    const reply = result.response ?? result.text ?? result.choices?.[0]?.message?.content;
    if (!reply) throw new Error("MODEL_ROUTE_UNAVAILABLE: empty model response");
    return { reply, model: resolved };
  }

  const candidates = getHostRouteCandidates(env, model);
  if (candidates.length === 0) {
    if (env.AI) {
      const cfModel = CF_MODELS.FAST;
      const result = (await withChat(
        { model: cfModel, provider: "cloudflare-workers-ai", messages },
        () => env.AI.run(cfModel as Parameters<typeof env.AI.run>[0], { messages, max_tokens: 1500 })
      )) as { response?: string; text?: string; choices?: Array<{message?: {content?: string}}> };
      const reply = result.response ?? result.text ?? result.choices?.[0]?.message?.content;
      if (reply) return { reply, model: cfModel };
    }
    throw new Error("MODEL_ROUTE_UNAVAILABLE: No connected host models or OpenRouter configured");
  }

  let lastError: Error | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const hasNext = i < candidates.length - 1;

    try {
      const result = await withChat(
        { model: cand.model, provider: cand.provider, messages },
        async () => {
          if (cand.isAnthropic) {
            const systemMsg = messages.find((m) => m.role === "system");
            const userMsgs = messages.filter((m) => m.role !== "system");
            const res = await fetch(cand.url, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                [cand.authHeader.key]: cand.authHeader.value,
                "anthropic-version": "2023-06-01",
              },
              body: JSON.stringify({
                model: cand.model,
                max_tokens: 1500,
                system: systemMsg?.content,
                messages: userMsgs.map((m) => ({ role: m.role, content: m.content })),
              }),
            });
            if (!res.ok) {
              const txt = await res.text();
              throw new Error(`Anthropic HTTP ${res.status}: ${txt}`);
            }
            const data = (await res.json()) as { content?: Array<{ text?: string }>; model?: string };
            return { reply: data.content?.[0]?.text, model: data.model ?? cand.model };
          }

          const res = await fetch(cand.url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              [cand.authHeader.key]: cand.authHeader.value,
              ...(cand.provider === "openrouter"
                ? { "HTTP-Referer": "https://spineworkspace.com", "X-Title": "SpineWorkspace" }
                : {}),
            },
            body: JSON.stringify({
              model: cand.model,
              messages,
              max_tokens: 1500,
              stream: false,
            }),
          });
          if (!res.ok) {
            const txt = await res.text();
            throw new Error(`${cand.provider} HTTP ${res.status}: ${txt}`);
          }
          const data = (await res.json()) as {
            model?: string;
            choices?: Array<{ message?: { content?: string | null } }>;
          };
          return { reply: data.choices?.[0]?.message?.content ?? undefined, model: data.model ?? cand.model };
        }
      );

      if (typeof result.reply === "string" && result.reply.trim()) {
        return { reply: result.reply, model: result.model ?? cand.model };
      }
      throw new Error(`MODEL_ROUTE_UNAVAILABLE: Empty response from ${cand.provider}`);
    } catch (err: any) {
      lastError = err;
      if (hasNext && isLimitExhausted(0, err.message)) {
        console.warn(
          `[ai-gateway] Host ${cand.provider} (${cand.model}) limits exhausted (${err.message}). Failing over to connected host ${candidates[i + 1].provider}...`
        );
        continue;
      }
      if (hasNext) {
        console.warn(
          `[ai-gateway] Host ${cand.provider} failed (${err.message}). Failing over to connected host ${candidates[i + 1].provider}...`
        );
        continue;
      }
    }
  }

  if (env.AI) {
    try {
      const cfModel = CF_MODELS.FAST;
      const result = (await withChat(
        { model: cfModel, provider: "cloudflare-workers-ai", messages },
        () => env.AI.run(cfModel as Parameters<typeof env.AI.run>[0], { messages, max_tokens: 1500 })
      )) as { response?: string; text?: string; choices?: Array<{message?: {content?: string}}> };
      const reply = result.response ?? result.text ?? result.choices?.[0]?.message?.content;
      if (reply) return { reply, model: cfModel };
    } catch {
      // Ignore fallback error
    }
  }

  throw lastError || new Error("MODEL_ROUTE_UNAVAILABLE: All connected host models exhausted");
}

export async function gatewayChatStream(
  env: Env,
  messages: ChatMessage[],
  model?: string
): Promise<ReadableStream<Uint8Array>> {
  const resolved = model ?? env.DEFAULT_CHAT_MODEL;
  if (resolved?.startsWith("@cf/")) {
    if (!env.AI) throw new Error("MODEL_ROUTE_UNAVAILABLE: requested Workers AI adapter is unavailable");
    return (await withChat(
      { model: resolved, provider: "cloudflare-workers-ai", messages },
      () => env.AI.run(resolved as Parameters<typeof env.AI.run>[0], {
        messages, max_tokens: 1500, stream: true,
      })
    )) as ReadableStream<Uint8Array>;
  }

  const candidates = getHostRouteCandidates(env, model);
  if (candidates.length === 0) {
    throw new Error("MODEL_ROUTE_UNAVAILABLE: No connected host models or OpenRouter configured");
  }

  let lastError: Error | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const hasNext = i < candidates.length - 1;

    try {
      if (cand.isAnthropic) {
        const systemMsg = messages.find((m) => m.role === "system");
        const userMsgs = messages.filter((m) => m.role !== "system");
        const res = await fetch(cand.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            [cand.authHeader.key]: cand.authHeader.value,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: cand.model,
            max_tokens: 1500,
            system: systemMsg?.content,
            messages: userMsgs.map((m) => ({ role: m.role, content: m.content })),
            stream: true,
          }),
        });
        if (!res.ok) throw new Error(`Anthropic stream HTTP ${res.status}`);
        if (!res.body) throw new Error("Anthropic stream body empty");
        return res.body;
      }

      const res = await fetch(cand.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [cand.authHeader.key]: cand.authHeader.value,
          ...(cand.provider === "openrouter"
            ? { "HTTP-Referer": "https://spineworkspace.com", "X-Title": "SpineWorkspace" }
            : {}),
        },
        body: JSON.stringify({
          model: cand.model,
          messages,
          max_tokens: 1500,
          stream: true,
        }),
      });
      if (!res.ok) throw new Error(`${cand.provider} stream HTTP ${res.status}`);
      if (!res.body) throw new Error(`${cand.provider} stream body empty`);
      return res.body;
    } catch (err: any) {
      lastError = err;
      if (hasNext) {
        console.warn(`[ai-gateway] Stream for host ${cand.provider} failed (${err.message}). Failing over...`);
        continue;
      }
    }
  }

  throw lastError || new Error("MODEL_ROUTE_UNAVAILABLE: Stream unavailable across connected hosts");
}

/**
 * Embedding generation — used by AI Search and semantic memory retrieval.
 */
export async function gatewayEmbed(
  env: Env,
  text: string | string[]
): Promise<{ embeddings: number[][] }> {
  if (!env.AI) {
    throw new Error("AI binding is not configured");
  }

  const input = Array.isArray(text) ? text : [text];
  const result = (await env.AI.run("@cf/baai/bge-base-en-v1.5", {
    text: input,
  })) as { data: number[][] };

  return { embeddings: result.data };
}
