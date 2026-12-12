import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";

export interface ResolvedModelCredential {
  apiKey?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  accountId?: string;
  gatewayId?: string;
}

/**
 * Standard known base URLs for OpenAI-compatible inference providers.
 * If route.base_url or credential.baseUrl is set, it takes precedence.
 */
export const DEFAULT_PROVIDER_BASE_URLS: Record<string, string> = {
  vercel: "https://ai-gateway.vercel.sh/v1",
  openrouter: "https://openrouter.ai/api/v1",
  deepseek: "https://api.deepseek.com",
  xai: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  togetherai: "https://api.together.xyz/v1",
  fireworks: "https://api.fireworks.ai/inference/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  moonshot: "https://api.moonshot.cn/v1",
  moonshotai: "https://api.moonshot.cn/v1",
  minimax: "https://api.minimax.chat/v1",
  alibaba: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  cohere: "https://api.cohere.ai/v1",
  cerebras: "https://api.cerebras.ai/v1",
  mistral: "https://api.mistral.ai/v1",
  perplexity: "https://api.perplexity.ai",
  zai: "https://api.z.ai/v1",
  chutes: "https://chutes.ai/v1",
  digitalocean: "https://inference.digitalocean.com/v1",
  siliconflow: "https://api.siliconflow.cn/v1",
  venice: "https://api.venice.ai/api/v1",
  vultr: "https://api.vultrinference.com/v1",
  baseten: "https://bridge.baseten.co/v1",
  litellm: "http://localhost:4000/v1",
};

/**
 * Resolves the appropriate base URL for a provider route.
 */
export function resolveProviderBaseUrl(
  route: ModelRoute,
  credential?: ResolvedModelCredential
): string | undefined {
  if (credential?.baseUrl) return credential.baseUrl;
  if (route.base_url) return route.base_url;

  const providerKey = route.provider_id.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [key, url] of Object.entries(DEFAULT_PROVIDER_BASE_URLS)) {
    if (providerKey === key) {
      return url;
    }
  }

  return undefined;
}

/**
 * Factory for creating provider-agnostic AI SDK LanguageModel instances from a resolved ModelRoute.
 * Covers Anthropic, Google, OpenAI, and universal OpenAI-compatible providers (35+).
 */
export function createAISDKLanguageModel(
  route: ModelRoute,
  credential: ResolvedModelCredential = {}
): LanguageModel {
  if (route.execution_mode === "host_execution") throw new Error("HOST_HANDOFF_REQUIRED");
  if (!route.driver_type || route.driver_type === "unsupported" || route.driver_type === "custom") throw new Error("Unsupported AI SDK driver");
  if (!credential.apiKey?.trim()) throw new Error("Connected model credential required");
  if (route.execution_transport === "workers_ai_binding") throw new Error("Workers AI binding transport required");
  if (route.execution_mode === "platform_gateway" && !credential.baseUrl?.trim() && !route.base_url?.trim()) {
    throw new Error("Explicit AI Gateway endpoint required");
  }
  const apiKey = credential.apiKey;
  const driverType = route.driver_type;

  // 1. Anthropic Claude
  if (driverType === "anthropic") {
    const anthropic = createAnthropic({
      apiKey,
      baseURL: resolveProviderBaseUrl(route, credential),
      headers: credential.headers,
    });
    return anthropic(route.model_id);
  }

  // 2. Google Gemini
  if (driverType === "google") {
    const google = createGoogleGenerativeAI({
      apiKey,
      baseURL: resolveProviderBaseUrl(route, credential),
      headers: credential.headers,
    });
    // Strip "models/" prefix if provider sent it
    const cleanModelId = route.model_id.startsWith("models/")
      ? route.model_id.slice("models/".length)
      : route.model_id;
    return google(cleanModelId);
  }

  // 3. OpenAI or OpenAI-Compatible (covers 80%+ of modern inference providers)
  const baseURL = resolveProviderBaseUrl(route, credential);
  if (driverType === "openai-compatible" && route.provider_id !== "openai" && !baseURL) {
    throw new Error("Explicit compatible-provider endpoint required");
  }
  const openai = createOpenAI({
    apiKey,
    baseURL,
    headers: credential.headers,
    name: route.provider_id,
  });

  return openai.chat(route.model_id);
}
