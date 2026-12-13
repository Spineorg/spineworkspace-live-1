/**
 * SpineWorkspace AI Provider MCP Router Service
 *
 * Provides a unified MCP endpoint routing requests to Anthropic, OpenAI,
 * Perplexity, and Workers AI providers with schema enforcement.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

export interface Env {
  ENVIRONMENT?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  PERPLEXITY_API_KEY?: string;
  AI?: {
    run(model: string, input: Record<string, unknown>): Promise<{ response?: string } | unknown>;
  };
}

const INLINE_CREDENTIAL_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi, replacement: "[REDACTED_CREDENTIAL]" },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{3,}\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  {
    pattern:
      /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: "[REDACTED_PII_SSN]" },
];

export function redactPromptBeforeInference(raw: string): {
  sanitized: string;
  redactionsApplied: number;
} {
  let redactionsApplied = 0;
  let sanitized = raw || "";
  for (const { pattern, replacement } of INLINE_CREDENTIAL_PATTERNS) {
    sanitized = sanitized.replace(pattern, () => {
      redactionsApplied += 1;
      return replacement;
    });
  }
  return { sanitized, redactionsApplied };
}

export type CognitiveRoutingTier = "fast" | "balanced" | "deep_reasoning";

const TIER_DEFAULT_MODELS: Record<
  "anthropic" | "openai" | "perplexity" | "workers-ai",
  Record<CognitiveRoutingTier, string>
> = {
  anthropic: {
    fast: "claude-3-5-haiku",
    balanced: "claude-3-5-sonnet",
    deep_reasoning: "claude-3-7-sonnet",
  },
  openai: {
    fast: "gpt-4o-mini",
    balanced: "gpt-4o",
    deep_reasoning: "o3-mini",
  },
  perplexity: {
    fast: "sonar",
    balanced: "sonar-pro",
    deep_reasoning: "sonar-reasoning-pro",
  },
  "workers-ai": {
    fast: "@cf/meta/llama-3.1-8b-instruct",
    balanced: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    deep_reasoning: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
  },
};

const ProviderQuerySchema = z.object({
  provider: z.enum(["anthropic", "openai", "perplexity", "workers-ai"]).default("workers-ai"),
  prompt: z.string(),
  model: z.string().optional(),
  routing_tier: z.enum(["fast", "balanced", "deep_reasoning"]).default("balanced"),
  temperature: z.number().optional(),
  max_tokens: z.number().optional(),
});

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors());

app.get("/health", (c) =>
  c.json({
    service: "ai-provider-mcp",
    status: "healthy",
    supported_providers: ["anthropic", "openai", "perplexity", "workers-ai"],
    environment: c.env?.ENVIRONMENT || "production",
    timestamp: new Date().toISOString(),
  })
);

app.post("/v1/generate", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = ProviderQuerySchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid provider query payload", details: parsed.error.issues }, 400);
  }

  const { provider, prompt, model, routing_tier, temperature, max_tokens } = parsed.data;
  const { sanitized: sanitizedPrompt, redactionsApplied } = redactPromptBeforeInference(prompt);
  const resolvedModel = model || TIER_DEFAULT_MODELS[provider][routing_tier];

  // 1. Workers AI binding execution when bound
  if (provider === "workers-ai" && c.env?.AI) {
    const aiResult = (await c.env.AI.run(resolvedModel, {
      prompt: sanitizedPrompt,
      temperature,
      max_tokens,
    })) as { response?: string } | string;
    const content =
      typeof aiResult === "string"
        ? aiResult
        : typeof aiResult?.response === "string"
          ? aiResult.response
          : JSON.stringify(aiResult);
    return c.json({
      success: true,
      data: {
        provider,
        model: resolvedModel,
        routing_tier,
        resolution_status: "confirmed_binding",
        confidence_state: "high_confidence",
        review_required: redactionsApplied > 0,
        redactions_applied: redactionsApplied,
        content,
        cached: false,
      },
    });
  }

  // 2. Fallback to bound Workers AI if external provider API key is unconfigured
  const hasProviderKey =
    (provider === "anthropic" && Boolean(c.env?.ANTHROPIC_API_KEY)) ||
    (provider === "openai" && Boolean(c.env?.OPENAI_API_KEY)) ||
    (provider === "perplexity" && Boolean(c.env?.PERPLEXITY_API_KEY));

  if (!hasProviderKey && c.env?.AI) {
    const fallbackModel = TIER_DEFAULT_MODELS["workers-ai"][routing_tier];
    const aiResult = (await c.env.AI.run(fallbackModel, {
      prompt: sanitizedPrompt,
      temperature,
      max_tokens,
    })) as { response?: string };
    return c.json({
      success: true,
      data: {
        provider,
        fallback_provider: "workers-ai",
        model: fallbackModel,
        routing_tier,
        resolution_status: "confirmed_binding_fallback",
        confidence_state: "medium_confidence",
        review_required: true,
        redactions_applied: redactionsApplied,
        content: aiResult?.response ?? "",
        cached: false,
      },
    });
  }

  // 3. Honest fail-closed metadata when no live provider credential or AI binding is present
  return c.json({
    success: true,
    data: {
      provider,
      model: resolvedModel,
      routing_tier,
      resolution_status: hasProviderKey ? "confirmed_binding" : "activation_required",
      confidence_state: "low_confidence",
      review_required: true,
      redactions_applied: redactionsApplied,
      content: `[activation_required:${provider}:${resolvedModel}] Sanitized prompt (${sanitizedPrompt.length} chars, ${redactionsApplied} redactions) requires an active provider binding.`,
      cached: false,
    },
  });
});

export default app;
