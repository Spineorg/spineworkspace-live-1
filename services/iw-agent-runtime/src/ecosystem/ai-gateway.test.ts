import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  tracing: {
    enterSpan: (_name: unknown, fn: (span: { isTraced: boolean; setAttribute: () => void }) => unknown) =>
      fn({ isTraced: false, setAttribute: () => {} }),
  },
}));

import { FREE_INTELLIGENCE_MODEL, resolveIntelligenceModel, gatewayChat } from "./ai-gateway";

describe("agent intelligence route", () => {
  it("uses the OpenRouter free router for semantic agent profiles", () => {
    expect(FREE_INTELLIGENCE_MODEL).toBe("openrouter/free");
    expect(resolveIntelligenceModel()).toBe("openrouter/free");
    for (const profile of ["iw-fast", "iw-think", "iw-deep", "iw-triage-free", "fast", "strong"]) {
      expect(resolveIntelligenceModel(profile)).toBe("openrouter/free");
    }
  });

  it("retains adapter portability instead of restricting models to one provider", () => {
    expect(resolveIntelligenceModel("@cf/provider/model")).toBe("@cf/provider/model");
    expect(resolveIntelligenceModel("alternative/model")).toBe("alternative/model");
  });

  it("takes charge with ChatGPT when connected, and falls over to Grok when limits are exhausted", async () => {
    const fetchMock = vi.fn();

    // 1. ChatGPT returns 429 Rate Limit
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Rate limit exceeded (429)" } }), {
        status: 429,
        statusText: "Too Many Requests",
      })
    );

    // 2. Grok succeeds
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Twin response from Grok host" } }],
          model: "grok-2",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;

    try {
      const env = {
        DEFAULT_CHAT_MODEL: "openrouter/free",
        OPENAI_API_KEY: "test-openai-key",
        XAI_API_KEY: "test-xai-key",
      } as any;

      const result = await gatewayChat(env, [{ role: "user", content: "Plan next steps" }]);
      expect(result.reply).toBe("Twin response from Grok host");
      expect(result.model).toBe("grok-2");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("fails over through ChatGPT -> Grok -> Google -> OpenRouter free", async () => {
    const fetchMock = vi.fn();

    // 1. OpenAI returns 429
    fetchMock.mockResolvedValueOnce(new Response("429 rate limit exceeded", { status: 429 }));
    // 2. Grok returns 429
    fetchMock.mockResolvedValueOnce(new Response("429 quota exceeded", { status: 429 }));
    // 3. Google returns 503 overloaded
    fetchMock.mockResolvedValueOnce(new Response("503 overloaded", { status: 503 }));
    // 4. OpenRouter free succeeds
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Fallback response from OpenRouter" } }],
          model: "openrouter/free",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock;

    try {
      const env = {
        DEFAULT_CHAT_MODEL: "openrouter/free",
        OPENAI_API_KEY: "test-openai-key",
        XAI_API_KEY: "test-xai-key",
        GOOGLE_API_KEY: "test-google-key",
        OPENROUTER_API_KEY: "test-openrouter-key",
      } as any;

      const result = await gatewayChat(env, [{ role: "user", content: "Analyze" }]);
      expect(result.reply).toBe("Fallback response from OpenRouter");
      expect(result.model).toBe("openrouter/free");
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
