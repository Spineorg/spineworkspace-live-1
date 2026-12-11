import { describe, expect, it, vi } from "vitest";
import { FreeModelError, FreeModelRouter, type FreeEndpoint } from "./free-models";

const openrouter: FreeEndpoint = {
  id: "openrouter",
  kind: "openrouter",
  baseUrl: "https://openrouter.test/api/v1",
  apiKey: "or-test",
};

const catalog = {
  data: [
    {
      id: "acme/coder:free",
      context_length: 32000,
      pricing: { prompt: "0", completion: "0", request: "0" },
      supported_parameters: ["tools", "temperature"],
    },
    {
      id: "acme/chat:free",
      context_length: 8000,
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["temperature"],
    },
    // Free-looking suffix, but priced: never routable.
    {
      id: "acme/trap:free",
      context_length: 99999,
      pricing: { prompt: "0.000001", completion: "0" },
    },
    // Priced model without the suffix: never routable.
    { id: "acme/paid", context_length: 99999, pricing: { prompt: "0", completion: "0.00001" } },
  ],
};

function completion(model: string, extra: Record<string, unknown> = {}) {
  return Response.json({
    model,
    choices: [{ message: { role: "assistant", content: "patch" } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0 },
    ...extra,
  });
}

function fakeFetch(
  answers: Array<(url: string, init?: RequestInit) => Response | Promise<Response>>
) {
  const calls: { url: string; body: unknown }[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    if (url.endsWith("/models")) return Response.json(catalog);
    const next = answers.shift();
    if (!next) throw new Error(`unexpected call ${url}`);
    return next(url, init);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const ask = { messages: [{ role: "user" as const, content: "hello" }] };

describe("free-model catalogue", () => {
  it("keeps only OpenRouter models that are suffixed :free and priced at zero", async () => {
    const { impl } = fakeFetch([]);
    const models = await new FreeModelRouter([openrouter], impl).models();
    expect(models.map((model) => model.model)).toEqual(["acme/coder:free", "acme/chat:free"]);
    expect(models[0]).toMatchObject({ contextLength: 32000, supportsTools: true });
    expect(models[1]).toMatchObject({ supportsTools: false });
  });

  it("reads Ollama models and their tool capability from the local server", async () => {
    const impl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/tags"))
        return Response.json({ models: [{ name: "qwen-coder:1.5b" }] });
      if (url.endsWith("/api/show"))
        return Response.json({
          capabilities: ["completion", "tools"],
          model_info: { "qwen2.context_length": 32768 },
        });
      throw new Error(url);
    }) as unknown as typeof fetch;
    const models = await new FreeModelRouter(
      [{ id: "ollama", kind: "ollama", baseUrl: "http://ollama.test:11434" }],
      impl
    ).models();
    expect(models).toEqual([
      {
        endpointId: "ollama",
        kind: "ollama",
        model: "qwen-coder:1.5b",
        contextLength: 32768,
        supportsTools: true,
      },
    ]);
  });

  it("refuses an OpenAI-compatible endpoint that does not declare itself free with its models", async () => {
    const router = new FreeModelRouter([
      { id: "custom", kind: "openai-compatible", baseUrl: "https://llm.test/v1" },
    ]);
    await expect(router.models()).rejects.toMatchObject({ code: "not_free" });
  });

  it("reports no endpoint and no free model explicitly", async () => {
    await expect(new FreeModelRouter([]).models()).rejects.toMatchObject({ code: "no_endpoint" });
    const empty = vi.fn(async () => Response.json({ data: [] })) as unknown as typeof fetch;
    await expect(new FreeModelRouter([openrouter], empty).chat(ask)).rejects.toMatchObject({
      code: "no_free_model",
    });
  });
});

describe("free-model chat", () => {
  it("routes to a free model and reports usage at zero cost", async () => {
    const { impl, calls } = fakeFetch([() => completion("acme/coder:free")]);
    const result = await new FreeModelRouter([openrouter], impl).chat(ask);
    expect(result).toMatchObject({
      endpointId: "openrouter",
      model: "acme/coder:free",
      message: { content: "patch" },
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      costUsd: 0,
    });
    const chat = calls.find((call) => call.url.endsWith("/chat/completions"))!;
    expect(chat.body).toMatchObject({ model: "acme/coder:free", usage: { include: true } });
  });

  it("only offers tool-capable free models when tools are requested", async () => {
    const tools = [
      { type: "function" as const, function: { name: "read", parameters: { type: "object" } } },
    ];
    const { impl } = fakeFetch([]);
    const router = new FreeModelRouter([openrouter], impl);
    expect((await router.candidates({ ...ask, tools })).map((model) => model.model)).toEqual([
      "acme/coder:free",
    ]);
  });

  it("rules out models whose context window is too small", async () => {
    const { impl } = fakeFetch([]);
    const big = { messages: [{ role: "user" as const, content: "x".repeat(200_000) }] };
    await expect(new FreeModelRouter([openrouter], impl).chat(big)).rejects.toMatchObject({
      code: "context_exceeded",
    });
  });

  it("moves to the next free model on rate limits and failures, within the retry budget", async () => {
    const { impl } = fakeFetch([
      () => new Response("slow down", { status: 429 }),
      () => completion("acme/chat:free"),
    ]);
    const result = await new FreeModelRouter([openrouter], impl).chat(ask);
    expect(result.model).toBe("acme/chat:free");
    expect(result.attempts.map((attempt) => attempt.outcome)).toEqual(["rate_limited", "answered"]);
  });

  it("stops at the retry budget with every attempt recorded", async () => {
    const { impl } = fakeFetch([
      () => new Response("down", { status: 503 }),
      () => new Response("down", { status: 503 }),
    ]);
    const attempt = new FreeModelRouter([openrouter], impl).chat({ ...ask, retryBudget: 2 });
    await expect(attempt).rejects.toBeInstanceOf(FreeModelError);
    await expect(attempt).rejects.toMatchObject({ code: "retry_budget_exhausted" });
  });

  it("discards an answer that was charged or served by another model", async () => {
    for (const answer of [
      completion("acme/coder:free", {
        usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.002 },
      }),
      completion("acme/paid"),
    ]) {
      const { impl } = fakeFetch([() => answer]);
      await expect(new FreeModelRouter([openrouter], impl).chat(ask)).rejects.toMatchObject({
        code: "not_free",
      });
    }
  });

  it("never sends a request to a model outside the free catalogue", async () => {
    const { impl, calls } = fakeFetch([() => completion("acme/coder:free")]);
    await new FreeModelRouter([openrouter], impl).chat({
      ...ask,
      preferredModels: ["acme/paid", "acme/trap:free"],
    });
    const models = calls
      .filter((call) => call.url.endsWith("/chat/completions"))
      .map((call) => call.body.model);
    expect(models).toEqual(["acme/coder:free"]);
  });

  it("returns tool calls from the model", async () => {
    const toolCall = { id: "c1", type: "function", function: { name: "read", arguments: "{}" } };
    const { impl } = fakeFetch([
      () =>
        Response.json({
          model: "acme/coder:free",
          choices: [{ message: { role: "assistant", content: null, tool_calls: [toolCall] } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 },
        }),
    ]);
    const tools = [
      { type: "function" as const, function: { name: "read", parameters: { type: "object" } } },
    ];
    const result = await new FreeModelRouter([openrouter], impl).chat({ ...ask, tools });
    expect(result.message.tool_calls).toEqual([toolCall]);
  });
});
