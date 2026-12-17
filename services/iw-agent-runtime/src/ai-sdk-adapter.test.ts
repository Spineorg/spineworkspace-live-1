import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { tool } from "ai";
import { AISDKAdapter } from "./ai-sdk-adapter";

afterEach(() => vi.unstubAllGlobals());
function completion(
  message: Record<string, unknown>,
  usage: Record<string, number> | null = { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
) {
  return {
    id: "fixture",
    object: "chat.completion",
    created: 1,
    model: "fixture-model",
    choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
    ...(usage ? { usage } : {}),
  };
}
function transport(replies: unknown[]) {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("http://127.0.0.1:4311/")) throw Error("fixture external request denied");
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    const payload = replies.shift();
    if (!payload) throw Error("unexpected provider call");
    return Response.json(payload);
  });
  return requests;
}
const adapter = () =>
  new AISDKAdapter({
    baseURL: "http://127.0.0.1:4311/v1",
    apiKey: "fixture-only",
    defaultModelId: "fixture-model",
  });

describe("AI6 compatibility through the real OpenAI chat adapter", () => {
  it("preserves Chat Completions, model, token budget and measured usage", async () => {
    const requests = transport([completion({ role: "assistant", content: "fixture answer" })]);
    const result = await adapter().complete([{ role: "user", content: "hello" }], {
      maxTokens: 21,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("http://127.0.0.1:4311/v1/chat/completions");
    expect(requests[0].body.max_tokens).toBe(21);
    expect(result.text).toBe("fixture answer");
    expect(result.usage).toEqual({ promptTokens: 5, completionTokens: 3, totalTokens: 8 });
  });
  it("retains bounded tool rounds and mapped inputs/results", async () => {
    const requests = transport([
      completion({
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "inspect", arguments: '{"id":"record-1"}' },
          },
        ],
      }),
      completion({ role: "assistant", content: "readback complete" }),
    ]);
    const execute = vi.fn(async ({ id }: { id: string }) => ({ id, state: "verified" }));
    const result = await adapter().complete([{ role: "user", content: "read" }], {
      maxSteps: 2,
      tools: { inspect: tool({ inputSchema: z.object({ id: z.string() }), execute }) },
    });
    expect(requests).toHaveLength(2);
    expect(execute).toHaveBeenCalledOnce();
    expect(result.steps).toBe(2);
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 6, totalTokens: 16 });
    expect(result.toolCalls).toEqual([
      {
        toolName: "inspect",
        args: { id: "record-1" },
        result: { id: "record-1", state: "verified" },
      },
    ]);
  });
  it("preserves aggregate usage with an explicitly selected model", async () => {
    transport([
      completion({
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "inspect", arguments: '{"id":"record-1"}' },
          },
        ],
      }),
      completion({ role: "assistant", content: "done" }),
    ]);
    const result = await adapter().completeWithModel(
      "specific-model",
      [{ role: "user", content: "read" }],
      {
        maxSteps: 2,
        tools: {
          inspect: tool({
            inputSchema: z.object({ id: z.string() }),
            execute: async ({ id }) => ({ id }),
          }),
        },
      }
    );
    expect(result.steps).toBe(2);
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 6, totalTokens: 16 });
  });
  it("does not manufacture usage when the provider omits it", async () => {
    transport([completion({ role: "assistant", content: "hello" }, null)]);
    const result = await adapter().completeWithModel("specific-model", [
      { role: "user", content: "hello" },
    ]);
    expect(result.model).toBe("specific-model");
    expect(result.usage).toBeUndefined();
  });
  it("uses the real SDK streaming decoder without changing endpoint", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith("http://127.0.0.1:4311/")) throw Error("fixture external request denied");
      urls.push(url);
      const chunks = [
        {
          id: "stream",
          object: "chat.completion.chunk",
          created: 1,
          model: "fixture-model",
          choices: [
            { index: 0, delta: { role: "assistant", content: "hello" }, finish_reason: null },
          ],
        },
        {
          id: "stream",
          object: "chat.completion.chunk",
          created: 1,
          model: "fixture-model",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        },
      ];
      return new Response(
        chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } }
      );
    });
    const finish = vi.fn();
    let content = "";
    for await (const chunk of adapter().stream([{ role: "user", content: "hello" }], {
      onFinish: finish,
    }))
      content += chunk;
    expect(content).toBe("hello");
    expect(finish).toHaveBeenCalledWith("hello");
    expect(urls).toEqual(["http://127.0.0.1:4311/v1/chat/completions"]);
  });
});
