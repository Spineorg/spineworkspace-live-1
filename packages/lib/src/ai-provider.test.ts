import { describe, expect, it, vi, afterEach } from "vitest";
import { AIProvider } from "./ai-provider";

describe("AIProvider host-first connected binding and limit failover", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("prioritizes ChatGPT (openai) when connected", () => {
    const provider = new AIProvider({
      openaiApiKey: "test-openai-key",
      xaiApiKey: "test-xai-key",
      googleApiKey: "test-google-key",
      openrouterApiKey: "test-openrouter-key",
    });

    expect(provider.provider).toBe("openai");
    expect(provider.getFailoverChain()).toEqual(["openai", "xai", "google", "openrouter"]);
  });

  it("fails over from ChatGPT to Grok when ChatGPT limits are exhausted (429)", async () => {
    const fetchMock = vi.fn();

    // First call (OpenAI) returns 429 Rate Limit / Limits Exhausted
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Rate limit exceeded (429)" } }), {
        status: 429,
        statusText: "Too Many Requests",
      })
    );

    // Second call (xAI / Grok) succeeds
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Response from Grok" } }],
          model: "grok-2",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    globalThis.fetch = fetchMock;

    const provider = new AIProvider({
      openaiApiKey: "test-openai-key",
      xaiApiKey: "test-xai-key",
    });

    const result = await provider.complete([{ role: "user", content: "Hello" }]);
    expect(result.content).toBe("Response from Grok");
    expect(result.model).toBe("grok-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails over through ChatGPT -> Grok -> Google -> Anthropic -> OpenRouter", async () => {
    const fetchMock = vi.fn();

    // 1. OpenAI returns 429
    fetchMock.mockResolvedValueOnce(
      new Response("429 Too Many Requests: quota exceeded", { status: 429 })
    );
    // 2. xAI returns 429
    fetchMock.mockResolvedValueOnce(
      new Response("429 Too Many Requests: rate limit exceeded", { status: 429 })
    );
    // 3. Google returns 503 capacity overloaded
    fetchMock.mockResolvedValueOnce(
      new Response("503 Service Unavailable: overloaded", { status: 503 })
    );
    // 4. Anthropic returns 429
    fetchMock.mockResolvedValueOnce(
      new Response("429 Too Many Requests", { status: 429 })
    );
    // 5. OpenRouter succeeds
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Response from OpenRouter free" } }],
          model: "openrouter/free",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    globalThis.fetch = fetchMock;

    const provider = new AIProvider({
      openaiApiKey: "test-openai-key",
      xaiApiKey: "test-xai-key",
      googleApiKey: "test-google-key",
      anthropicApiKey: "test-anthropic-key",
      openrouterApiKey: "test-openrouter-key",
    });

    const result = await provider.complete([{ role: "user", content: "Analyze situation" }]);
    expect(result.content).toBe("Response from OpenRouter free");
    expect(result.model).toBe("openrouter/free");
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
