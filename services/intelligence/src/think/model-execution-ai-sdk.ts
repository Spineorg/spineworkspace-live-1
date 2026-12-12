/**
 * Default provider invoker using the Vercel AI SDK (`generateText`).
 *
 * Requires `ai` to be a dependency of @spineworkspace/intelligence (lockfile
 * change, requested from the coordinator). Language-model construction reuses
 * the shared gateway factory; no provider SDK is added here.
 */
import { generateText } from "ai";
import { createAISDKLanguageModel, type ResolvedModelCredential } from "@spineworkspace/cloudflare-adapters";
import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import { ModelInvocationError, type ModelInvoker } from "./model-execution-contract";

export interface AiSdkInvokerOptions {
  /** Connection-bound server credential resolution. Never keyed by provider name alone. */
  resolveCredential: (
    route: ModelRoute,
  ) => Promise<ResolvedModelCredential | undefined> | ResolvedModelCredential | undefined;
  /** Inference endpoint for admitted `platform_gateway` routes only. */
  platformGatewayUrl?: string;
  /** Hard ceiling on the provider call; a timeout after dispatch is reported as `unknown`. */
  timeoutMs?: number;
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);

export function createAiSdkInvoker(options: AiSdkInvokerOptions): ModelInvoker {
  return async ({ route, system, prompt, maxOutputTokens, temperature, signal }) => {
    if (route.execution_transport === "workers_ai_binding") {
      throw new ModelInvocationError(
        "transport_unsupported",
        "Workers AI binding transport is not served by the AI SDK invoker.",
        false,
      );
    }

    const resolved = await options.resolveCredential(route);
    if (!resolved?.apiKey?.trim()) {
      throw new ModelInvocationError("credential_unavailable", "Connected model credentials are unavailable.", false);
    }
    const credential =
      route.execution_mode === "platform_gateway" && !resolved.baseUrl && !route.base_url && options.platformGatewayUrl
        ? { ...resolved, baseUrl: options.platformGatewayUrl }
        : resolved;

    const timeout = options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
    const combined = signal && timeout ? AbortSignal.any([signal, timeout]) : (signal ?? timeout);

    try {
      const result = await generateText({
        model: createAISDKLanguageModel(route, credential),
        system,
        prompt,
        maxOutputTokens,
        temperature,
        maxRetries: 0,
        abortSignal: combined,
      });
      return {
        text: result.text,
        finishReason: result.finishReason,
        providerResponseId: result.response?.id,
        usage: {
          inputTokens: num(result.usage?.inputTokens),
          outputTokens: num(result.usage?.outputTokens),
          totalTokens: num(result.usage?.totalTokens),
          reasoningTokens: num(result.usage?.outputTokenDetails?.reasoningTokens),
          cachedInputTokens: num(result.usage?.inputTokenDetails?.cacheReadTokens),
        },
      };
    } catch (err) {
      if (timeout?.aborted && !signal?.aborted) {
        throw new ModelInvocationError("provider_timeout", "Provider call timed out; outcome unknown.", true);
      }
      if (signal?.aborted) throw new ModelInvocationError("aborted", "Request was cancelled.", true);
      throw new ModelInvocationError("provider_error", err instanceof Error ? err.message : String(err), true);
    }
  };
}
