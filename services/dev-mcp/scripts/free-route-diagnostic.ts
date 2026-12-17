/** Operator-only diagnostic; no workspace data, credentials or model answers in output. */
import { pathToFileURL } from "node:url";
import { FreeModelError, FreeModelRouter, type FreeEndpoint } from "../../../packages/model-gateway/src/free-models";

export type DiagnosticEnv = Record<string, string | undefined>;
export interface RouteCheck {
  endpointId: string; model?: string;
  status: "usable" | "discovered_not_invoked" | "unavailable" | "blocked";
  code?: string; durationMs: number; supportsTools?: boolean;
}
export function configuredEndpoints(env: DiagnosticEnv): FreeEndpoint[] {
  const endpoints: FreeEndpoint[] = [];
  if (env.OPENROUTER_API_KEY?.trim()) endpoints.push({ id: "openrouter", kind: "openrouter",
    baseUrl: env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1", apiKey: env.OPENROUTER_API_KEY.trim() });
  if (env.OLLAMA_BASE_URL?.trim()) endpoints.push({ id: "ollama", kind: "ollama", baseUrl: env.OLLAMA_BASE_URL.trim() });
  if (env.FREE_MODEL_ENDPOINTS?.trim()) {
    const declared: unknown = JSON.parse(env.FREE_MODEL_ENDPOINTS);
    if (!Array.isArray(declared)) throw new Error("invalid_configuration");
    for (const item of declared) endpoints.push({ ...item, kind: "openai-compatible", apiKey: undefined });
  }
  if (env.OPENCODE_BASE_URL?.trim()) {
    const url = new URL(env.OPENCODE_BASE_URL);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("opencode_must_be_local");
    const models: unknown = JSON.parse(env.OPENCODE_FREE_MODELS || "[]");
    if (!Array.isArray(models)) throw new Error("invalid_configuration");
    endpoints.push({ id: "opencode-local", kind: "openai-compatible", baseUrl: url.toString().replace(/\/$/, ""),
      declaredFree: env.OPENCODE_DECLARED_FREE === "true", models });
  }
  return endpoints;
}
export async function diagnose(endpoints: FreeEndpoint[], options: {
  invoke?: boolean; requireTools?: boolean; models?: string[]; fetchImpl?: typeof fetch;
} = {}) {
  const checks: RouteCheck[] = [];
  const seen = new Set<string>();
  if (endpoints.some(endpoint => !endpoint || !endpoint.id || seen.has(endpoint.id) || !seen.add(endpoint.id)))
    throw new Error("duplicate_or_invalid_endpoint");
  for (const endpoint of endpoints) {
    const started = Date.now();
    // Never return URL, keys, raw provider errors, prompts or answers.
    const endpointId = endpoint.id.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80);
    try {
      const discover = new FreeModelRouter([endpoint], options.fetchImpl);
      const all = await discover.models();
      const selected = options.models?.length ? all.filter(model => options.models!.includes(model.model)) : all;
      for (const requested of options.models ?? []) {
        if (!all.some(model => model.model === requested)) checks.push({ endpointId, model: requested,
          status: "blocked", code: "not_in_free_catalog", durationMs: Date.now() - started });
      }
      if (!selected.length && !options.models?.length)
        checks.push({ endpointId, status: "unavailable", code: "no_free_model", durationMs: Date.now() - started });
      for (const model of selected) {
        const modelStarted = Date.now();
        if (options.requireTools && !model.supportsTools) {
          checks.push({ endpointId, model: model.model, status: "blocked", code: "tools_unsupported", durationMs: 0 });
          continue;
        }
        if (!options.invoke) {
          checks.push({ endpointId, model: model.model, status: "discovered_not_invoked", supportsTools: model.supportsTools,
            durationMs: Date.now() - modelStarted });
          continue;
        }
        try {
          // Pin discovery to exactly this model: preferredModels alone is NOT a selector.
          const pinnedFetch: typeof fetch = async (input, init) => {
            const url = String(input);
            if (url === `${endpoint.baseUrl.replace(/\/+$/, "")}/models` && endpoint.kind === "openrouter") {
              const response = await (options.fetchImpl ?? fetch)(input, init);
              if (!response.ok) return response;
              const body: any = await response.json();
              return Response.json({ ...body, data: Array.isArray(body?.data) ? body.data.filter((item: any) => item?.id === model.model) : [] });
            }
            if (url.endsWith("/api/tags") && endpoint.kind === "ollama")
              return Response.json({ models: [{ name: model.model }] });
            return (options.fetchImpl ?? fetch)(input, init);
          };
          const pinnedEndpoint = endpoint.kind === "openai-compatible" ? { ...endpoint,
            models: endpoint.models?.filter(item => item.id === model.model) } : endpoint;
          const result = await new FreeModelRouter([pinnedEndpoint], pinnedFetch).chat({
            messages: [{ role: "user", content: "Reply with OK. This is a route health probe; no user data is included." }],
            maxOutputTokens: 16, retryBudget: 1, temperature: 0,
            ...(options.requireTools ? { tools: [{ type: "function" as const,
              function: { name: "diagnostic_noop", description: "Health probe; this tool is never executed.", parameters: { type: "object", properties: {} } } }] } : {}) });
          checks.push({ endpointId, model: result.model, status: "usable", supportsTools: model.supportsTools, durationMs: Date.now() - modelStarted });
        } catch (error) {
          checks.push({ endpointId, model: model.model, status: error instanceof FreeModelError && error.code === "not_free" ? "blocked" : "unavailable",
            code: error instanceof FreeModelError ? error.code : "probe_failed", durationMs: Date.now() - modelStarted });
        }
      }
    } catch (error) {
      checks.push({ endpointId, status: error instanceof FreeModelError && error.code === "not_free" ? "blocked" : "unavailable",
        code: error instanceof FreeModelError ? error.code : "invalid_configuration", durationMs: Date.now() - started });
    }
  }
  return { schema: "spine/free-route-diagnostic/v1", observedAt: new Date().toISOString(),
    mode: options.invoke ? "invocation" : "discovery", paidFallback: "blocked",
    usable: checks.filter(check => check.status === "usable").length,
    ok: checks.length > 0 && checks.every(check => check.status === (options.invoke ? "usable" : "discovered_not_invoked")), checks };
}
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("pnpm exec tsx services/dev-mcp/scripts/free-route-diagnostic.ts [--invoke] [--require-tools] [--models=id:free,local-model]");
    return;
  }
  if (args.some(arg => !["--invoke", "--require-tools"].includes(arg) && !arg.startsWith("--models="))) throw new Error("invalid_arguments");
  const modelArg = args.find(arg => arg.startsWith("--models="));
  const report = await diagnose(configuredEndpoints(process.env), { invoke: args.includes("--invoke"),
    requireTools: args.includes("--require-tools"), models: modelArg?.slice(9).split(",").filter(Boolean) });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error(JSON.stringify({ error: "invalid_configuration_or_arguments", paidFallback: "blocked" })); process.exitCode = 2; });
