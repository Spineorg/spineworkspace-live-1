import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { FreeModelRouter, type FreeEndpoint } from "../../../packages/model-gateway/src/free-models";
import { callTool } from "../src/index";
import { configuredEndpoints, diagnose } from "./free-route-diagnostic";

let server: Server;
let base: string;
const calls: { path: string; body: any }[] = [];
const ask = { messages: [{ role: "user" as const, content: "OK" }] };
const free = (id = "fixture/coder:free", pricing: unknown = { prompt: "0", completion: "0", request: "0" }) =>
  ({ id, pricing, context_length: 32000, supported_parameters: ["tools"] });
beforeAll(async () => {
  server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const path = request.url!;
    calls.push({ path, body });
    const send = (value: unknown, status = 200) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(value)); };
    if (path.endsWith("/models")) {
      if (path.startsWith("/missing")) return send({ data: [free("missing:free", {}), free("blank:free", { prompt: "", completion: "0" })] });
      return send({ data: [free(), free("fixture/paid", { prompt: "1", completion: "1" }), free("fixture/trap:free", { prompt: "1", completion: "0" })] });
    }
    if (path.endsWith("/api/tags")) return send({ models: [{ name: "local-coder" }] });
    if (path.endsWith("/api/show")) return send({ capabilities: ["tools"], model_info: { "test.context_length": 32000 } });
    if (!path.endsWith("/chat/completions")) return send({ error: "not_found" }, 404);
    if (path.startsWith("/down")) return send({ error: "rate_limited" }, 429);
    if (path.startsWith("/redirect")) { response.writeHead(307, { location: `${base}/paid/chat/completions` }); response.end(); return; }
    const model = path.startsWith("/swapped") ? "other/model:free" : body.model;
    return send({ model, choices: [{ message: { role: "assistant", content: "OK" } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, cost: path.startsWith("/charged") ? 1 : 0 } });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
const endpoint = (prefix = "/or"): FreeEndpoint => ({ id: "openrouter", kind: "openrouter", baseUrl: `${base}${prefix}` });

describe("real HTTP route integration (local fixtures, not provider certification)", () => {
  it("discovers and invokes a zero-priced OpenRouter :free model", async () => {
    const report = await diagnose([endpoint()], { invoke: true });
    expect(report).toMatchObject({ ok: true, usable: 1, paidFallback: "blocked" });
    const chat = calls.findLast(call => call.path === "/or/chat/completions")!;
    expect(chat.body).toMatchObject({ model: "fixture/coder:free", provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0 } } });
    expect(chat.body.models).toBeUndefined();
  });
  it("invokes Ollama and an explicitly free local OpenCode-compatible route", async () => {
    const env = { OLLAMA_BASE_URL: `${base}/ollama`, OPENCODE_BASE_URL: `${base}/opencode/v1`,
      OPENCODE_DECLARED_FREE: "true", OPENCODE_FREE_MODELS: JSON.stringify([{ id: "local-coder", contextLength: 32000, supportsTools: true }]) };
    const report = await diagnose(configuredEndpoints(env), { invoke: true, requireTools: true });
    expect(report.ok).toBe(true);
    expect(report.checks.map(check => check.endpointId)).toEqual(["ollama", "opencode-local"]);
    expect(calls.some(call => call.path === "/ollama/v1/chat/completions")).toBe(true);
    expect(calls.some(call => call.path === "/opencode/v1/chat/completions")).toBe(true);
  });
  it("runs the production Dev MCP model tool through authorization and real HTTP", async () => {
    const result = await callTool({ DEV_ALLOWED_TENANTS: "fixture", OPENROUTER_API_KEY: "fixture-not-a-real-key", OPENROUTER_BASE_URL: `${base}/or` },
      "model_free_chat", ask, { tenantId: "fixture", userId: "fixture-user", permissions: ["dev:read"], correlationId: "fixture" });
    expect(result).toMatchObject({ ok: true, result: { model: "fixture/coder:free", costUsd: 0 } });
  });
  it("does not call paid preferences or paid-looking :free models after exhaustion", async () => {
    const start = calls.length;
    await expect(new FreeModelRouter([endpoint("/down")]).chat({ ...ask, retryBudget: 3, preferredModels: ["fixture/paid", "fixture/trap:free"] }))
      .rejects.toMatchObject({ code: "retry_budget_exhausted" });
    const posted = calls.slice(start).filter(call => call.path.endsWith("/chat/completions"));
    expect(posted.length).toBeGreaterThan(0);
    expect(posted.every(call => call.body.model === "fixture/coder:free" && !call.body.models)).toBe(true);
  });
  it("blocks missing prices without making an inference call", async () => {
    const start = calls.length;
    await expect(new FreeModelRouter([endpoint("/missing")]).chat(ask)).rejects.toMatchObject({ code: "no_free_model" });
    expect(calls.slice(start).some(call => call.path.endsWith("/chat/completions"))).toBe(false);
  });
  it.each(["/charged", "/swapped"])("rejects charged or substituted responses on %s", async prefix => {
    await expect(new FreeModelRouter([endpoint(prefix)]).chat(ask)).rejects.toMatchObject({ code: "not_free" });
  });
  it("does not follow a redirect to a paid backend", async () => {
    const start = calls.length;
    await expect(new FreeModelRouter([endpoint("/redirect")]).chat({ ...ask, retryBudget: 1 })).rejects.toMatchObject({ code: "retry_budget_exhausted" });
    expect(calls.slice(start).some(call => call.path.startsWith("/paid/"))).toBe(false);
  });
  it("does not mark discovery as usable or fall back while diagnosing a missing model", async () => {
    expect((await diagnose([endpoint()])).checks[0].status).toBe("discovered_not_invoked");
    const start = calls.length;
    const result = await diagnose([endpoint()], { invoke: true, models: ["fixture/paid"] });
    expect(result).toMatchObject({ ok: false, usable: 0, checks: [{ status: "blocked", code: "not_in_free_catalog" }] });
    expect(calls.slice(start).some(call => call.body?.messages)).toBe(false);
  });
  it("rejects undeclared free, duplicate identities and nonlocal OpenCode endpoints", async () => {
    const local: FreeEndpoint = { id: "local", kind: "openai-compatible", baseUrl: `${base}/v1` };
    await expect(new FreeModelRouter([local]).chat(ask)).rejects.toMatchObject({ code: "not_free" });
    expect(() => new FreeModelRouter([endpoint(), endpoint()])).toThrow();
    expect(() => configuredEndpoints({ OPENCODE_BASE_URL: "https://paid.example/v1" })).toThrow();
  });
  it("reports errors without keys, URLs, raw provider bodies or answers", async () => {
    const result = await diagnose([{ ...endpoint("/down"), apiKey: "fixture-secret-value" }], { invoke: true });
    const output = JSON.stringify(result);
    expect(output).not.toContain("fixture-secret-value");
    expect(output).not.toContain(base);
    expect(output).not.toContain("choices");
  });
});

// Deliberately opt-in. A skipped live suite is not operational activation evidence.
describe.skipIf(process.env.SPINE_FREE_ROUTES_LIVE !== "1")("operator-configured live routes", () => {
  it("requires every configured route to answer without paid fallback", async () => {
    const endpoints = configuredEndpoints(process.env);
    expect(endpoints.length).toBeGreaterThan(0);
    const report = await diagnose(endpoints, { invoke: true });
    expect(report.ok, JSON.stringify(report)).toBe(true);
  }, 600_000);
});
