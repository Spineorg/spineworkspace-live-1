import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TWIN_DOMAIN_CONTEXT_HEADER, twinDomainContextHeader, DEFAULT_WORKSPACE_INTELLIGENCE_POLICY, parseIntelligenceConsoleEvidence, type WorkspaceIntelligencePolicy } from "@spineworkspace/contracts";
const mocks = vi.hoisted(() => ({ search: vi.fn(), add: vi.fn(), generate: vi.fn(), stream: vi.fn() }));
vi.mock("supermemory", () => ({ default: class { search = mocks.search; add = mocks.add; } }));
vi.mock("@spineworkspace/cloudflare-adapters", async original => ({ ...await original<typeof import("@spineworkspace/cloudflare-adapters")>(), createTenantModelGateway: () => ({ generate: mocks.generate, stream: mocks.stream }) }));
import { handleWorkspaceTwinOperation } from "./workspace-twin";
import { handleWorkspaceTwinChat } from "./workspace-twin-chat";
import { handleIntelligenceConsole, readIntelligenceConsole } from "./intelligence-console";
import { changeIntelligenceControl, type IntelligenceWorkspaceScope } from "./workspace-policy";
import { captureWorkspaceMemory, recallWorkspaceMemory, workspaceMemoryTag } from "./scoped-memory";
import { runWorkspaceContributor } from "./contributor-runtime";
import { buildIntelligenceModelInventory, resetIntelligenceCatalogCache } from "../lib/model-inventory";
const scope: IntelligenceWorkspaceScope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a", role: "admin" };
const catalog = { openrouter: { id: "openrouter", name: "Fixture", env: ["OPENROUTER_API_KEY"], npm: "@openrouter/ai-sdk-provider", api: "https://provider.fixture/v1", models: { "fixture-model": { id: "fixture-model", name: "Fixture model", tool_call: true, limit: { context: 128000, output: 4096 }, cost: { input: 0, output: 0 } } } } };
let sql: DatabaseSync, db: D1Database;
const policy = (): WorkspaceIntelligencePolicy => structuredClone(DEFAULT_WORKSPACE_INTELLIGENCE_POLICY);
const env = () => ({ D1: db, SERVICE_SECRET: "fixture-service", SUPERMEMORY_API_KEY: "fixture-memory", OPENROUTER_API_KEY: "fixture-model-credential" });
function request(suffix = "", method = "GET", body?: unknown, headers: Record<string, string> = {}) { return new Request(`https://intelligence/internal/console/intelligence${suffix}`, { method, headers: { "x-service-secret": "fixture-service", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": scope.role, [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({ version: 1, mode: "unrestricted", domainId: null, contextKey: null }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); }
async function configure(next: WorkspaceIntelligencePolicy, revision = 0) { expect(await changeIntelligenceControl(db, scope, { revision, requestKey: `change-${revision}`, policy: next })).toBe(revision + 1); }
beforeEach(() => {
  sql = new DatabaseSync(":memory:"); sql.exec(readFileSync(new NodeURL("../../migrations/0005_workspace_intelligence_console.sql", import.meta.url), "utf8"));
  let tail = Promise.resolve();
  const local = { prepare(query: string) { let values: SQLInputValue[] = []; const statement = { bind(...args: SQLInputValue[]) { values = args; return statement; }, async first() { return sql.prepare(query).get(...values) ?? null; }, async all() { return { success: true, results: sql.prepare(query).all(...values) }; }, async run() { return { success: true, meta: { changes: Number(sql.prepare(query).run(...values).changes) } }; } }; return statement; }, batch(statements: { run(): Promise<unknown> }[]) { const result = tail.then(async () => { sql.exec("BEGIN"); try { const results = []; for (const statement of statements) results.push(await statement.run()); sql.exec("COMMIT"); return results; } catch (error) { sql.exec("ROLLBACK"); throw error; } }); tail = result.then(() => undefined, () => undefined); return result; } };
  db = local as unknown as D1Database; resetIntelligenceCatalogCache(); vi.stubGlobal("fetch", vi.fn(async () => Response.json(catalog))); mocks.search.mockReset().mockResolvedValue({ results: [{ memory: "Fixture contextual note" }] }); mocks.add.mockReset().mockResolvedValue({ id: "accepted", status: "queued" }); mocks.stream.mockReset().mockImplementation(async function* () { yield { content: "Fixture streamed answer" }; }); mocks.generate.mockReset().mockResolvedValue({ content: "Fixture reasoning result", model: "fixture-model", provider: "openrouter" });
});
afterEach(() => { sql.close(); vi.unstubAllGlobals(); resetIntelligenceCatalogCache(); });
describe("workspace Intelligence owner", () => {
  it("requires actual service authority and a verified workspace role", async () => {
    expect((await handleIntelligenceConsole(request("", "GET", undefined, { "x-service-secret": "", "cf-worker": "fake" }), env())).status).toBe(403);
    expect((await handleIntelligenceConsole(request("", "GET", undefined, { "x-actor-role": "guest" }), env())).status).toBe(403);
    expect((await handleIntelligenceConsole(request("/policy", "PUT", { revision: 0, requestKey: "member", policy: policy() }, { "x-actor-role": "member" }), env())).status).toBe(403);
  });
  it("defaults to disabled policy and exposes no credentials or invented readiness", async () => {
    const evidence = await readIntelligenceConsole(env(), scope); expect(evidence.control.policy).toEqual(policy()); expect(evidence.routes).toHaveLength(1); expect(evidence.routes[0].admitted).toBe(false);
    expect(JSON.stringify(evidence)).not.toContain("fixture-model-credential"); expect(JSON.stringify(evidence)).not.toContain("fixture-memory"); expect(parseIntelligenceConsoleEvidence(evidence, { ...scope, workspaceId: "foreign" })).toBeNull();
    sql.exec("DROP TABLE workspace_intelligence_controls"); expect((await handleIntelligenceConsole(request(), env())).status).toBe(503);
  });
  it("atomically records one revision, actor and audit row; stale writes cannot replace it", async () => {
    const next = policy(); next.routing.enabled = true;
    const change = { revision: 0, requestKey: "one", policy: next };
    expect(await changeIntelligenceControl(db, scope, change)).toBe(1); expect(await changeIntelligenceControl(db, scope, change)).toBe(1);
    expect(await changeIntelligenceControl(db, scope, { ...change, requestKey: "stale" })).toBeNull();
    expect((await readIntelligenceConsole(env(), scope)).control).toMatchObject({ revision: 1, updatedBy: scope.principalId, policy: next });
    expect((await readIntelligenceConsole(env(), { ...scope, workspaceId: "foreign" })).control.revision).toBe(0); expect(sql.prepare("SELECT count(*) n FROM workspace_intelligence_changes").get()?.n).toBe(1);
  });
  it("allows only one concurrent writer to advance a revision", async () => {
    const changes = await Promise.all(["a", "b"].map(requestKey => changeIntelligenceControl(db, scope, { revision: 0, requestKey, policy: policy() })));
    expect(changes.filter(value => value === 1)).toHaveLength(1); expect(changes.filter(value => value === null)).toHaveLength(1);
  });
  it("does not enable an unconfigured memory backend", async () => {
    const next = policy(); next.memory.mode = "read_write";
    const response = await handleIntelligenceConsole(request("/policy", "PUT", { revision: 0, requestKey: "memory", policy: next }), { ...env(), SUPERMEMORY_API_KEY: undefined }); expect(response.status).toBe(409); expect((await readIntelligenceConsole(env(), scope)).control.revision).toBe(0);
  });
  it("persists a scoped idempotent preflight with independent readback and never invokes inference", async () => {
    const next = policy(); next.routing.enabled = true; await configure(next);
    const input = { requestKey: "preview-a", revision: 1, prompt: "Private fixture prompt", context: "Private supplied context", contributor: null };
    const response = await handleIntelligenceConsole(request("/previews", "POST", input), env()); expect(response.status).toBe(200);
    expect((await handleIntelligenceConsole(request("/previews", "POST", input), env())).status).toBe(200);
    expect((await handleIntelligenceConsole(request("/previews", "POST", { ...input, prompt: "changed" }), env())).status).toBe(409);
    const evidence = await readIntelligenceConsole(env(), scope); expect(evidence.previews).toHaveLength(1); expect(evidence.previews[0]).toMatchObject({ disposition: "eligible", inferencePerformed: false, policyRevision: 1 });
    expect(JSON.stringify(sql.prepare("SELECT * FROM workspace_intelligence_previews").all())).not.toContain("Private"); expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.add).not.toHaveBeenCalled();
    expect((await readIntelligenceConsole(env(), { ...scope, principalId: "other-actor" })).previews).toEqual([]);
    expect((await readIntelligenceConsole(env(), { ...scope, workspaceId: "other-workspace" })).previews).toEqual([]);
  });
});
describe("runtime enforcement of owner settings", () => {
  it("model inventory consumes current workspace policy and cannot create unconfigured routes", async () => {
    const options = { env: env(), ...scope };
    expect((await buildIntelligenceModelInventory(options)).routes).toEqual([]);
    const next = policy(); next.routing.enabled = true; next.routing.allowedRouteIds = ["unconfigured"]; await configure(next); expect((await buildIntelligenceModelInventory(options)).routes).toEqual([]);
    next.routing.allowedRouteIds = ["openrouter:fixture-model"]; await configure(next, 1); expect((await buildIntelligenceModelInventory(options)).routes).toHaveLength(1);
    expect((await buildIntelligenceModelInventory({ ...options, workspaceId: "other" })).routes).toEqual([]);
  });
  it("requires contributor enrollment and a usable route before invoking read-only reasoning", async () => {
    const input = { contributor: "analyst" as const, objective: "Review evidence", context: "Fixture", taskId: "task" };
    await expect(runWorkspaceContributor(env(), scope, input)).rejects.toThrow("not_enrolled"); expect(mocks.generate).not.toHaveBeenCalled();
    const next = policy(); next.contributors = ["analyst"]; await configure(next);
    await expect(runWorkspaceContributor(env(), scope, input)).rejects.toThrow("activation_required"); expect(mocks.generate).not.toHaveBeenCalled();
    next.routing.enabled = true; await configure(next, 1); expect(await runWorkspaceContributor(env(), scope, input)).toMatchObject({ content: "Fixture reasoning result", mode: "read_only_reasoning", canonicalAuthority: false });
    next.contributors = []; await configure(next, 2); await expect(runWorkspaceContributor(env(), scope, input)).rejects.toThrow("not_enrolled"); expect(mocks.generate).toHaveBeenCalledOnce();
  });
  it("isolates memory tags without punctuation or truncation collisions", async () => {
    const tags = await Promise.all([scope, { ...scope, workspaceId: "other" }, { ...scope, principalId: "other" }, { ...scope, tenantId: "tenant/a" }, { ...scope, tenantId: "tenant_a" }, { ...scope, principalId: "x".repeat(220) }, { ...scope, principalId: `${"x".repeat(219)}y` }].map(workspaceMemoryTag));
    expect(new Set(tags).size).toBe(tags.length); expect(tags.every(tag => /^sw3-business-[a-f0-9]{64}$/.test(tag))).toBe(true);
  });
  it("enforces disabled/read-only/write modes and fresh revocation before provider access", async () => {
    const turn = { sessionId: "session", userMessage: "Fixture question", assistantReply: "Fixture answer" };
    expect(await recallWorkspaceMemory(env(), scope, "question")).toEqual({ state: "disabled", text: "" }); expect(await captureWorkspaceMemory(env(), scope, turn)).toBe("disabled"); expect(mocks.search).not.toHaveBeenCalled(); expect(mocks.add).not.toHaveBeenCalled();
    const next = policy(); next.memory = { mode: "read_only", recallLimit: 3 }; await configure(next);
    expect((await recallWorkspaceMemory(env(), scope, "question")).text).toContain("not canonical business truth"); expect(await captureWorkspaceMemory(env(), scope, turn)).toBe("disabled"); expect(mocks.search.mock.calls[0][0]).toMatchObject({ containerTag: await workspaceMemoryTag(scope), limit: 3 });
    next.memory.mode = "read_write"; await configure(next, 1); expect(await captureWorkspaceMemory(env(), scope, turn)).toBe("accepted"); expect(mocks.add.mock.calls[0][0].metadata).toMatchObject({ workspace_id: scope.workspaceId, user_id: scope.principalId, canonical_authority: false });
    next.memory.mode = "disabled"; await configure(next, 2); expect(await captureWorkspaceMemory(env(), scope, turn)).toBe("disabled"); expect(mocks.add).toHaveBeenCalledOnce();
  });
  it("reports provider and owner read failures as unavailable rather than empty memory", async () => {
    const next = policy(); next.memory.mode = "read_only"; await configure(next); mocks.search.mockRejectedValueOnce(new Error("provider failed")); expect((await recallWorkspaceMemory(env(), scope, "question")).state).toBe("unavailable");
    sql.exec("DROP TABLE workspace_intelligence_controls"); expect((await recallWorkspaceMemory(env(), scope, "question")).state).toBe("unavailable");
  });
});

function chat(body: unknown = { message: "Fixture question" }, headers: Record<string, string> = {}) { return request("", "POST", body, headers); }
describe("workspace Twin runtime", () => {
  it("refuses missing private workspace authority and disabled routing without inference", async () => {
    const runtime = { ...env(), DB: db };
    expect((await handleWorkspaceTwinChat(chat(undefined, { "x-service-secret": "" }), runtime)).status).toBe(403);
    expect((await handleWorkspaceTwinChat(chat({ message: "fixture", user_id: "forged" }), runtime)).status).toBe(400);
    const result = await (await handleWorkspaceTwinChat(chat(), runtime)).text(); expect(result).toContain("workspace_intelligence_unavailable"); expect(result).not.toContain("twin_complete"); expect(mocks.stream).not.toHaveBeenCalled();
  });
  it("streams only real output and labels unloaded context without fabricated counts", async () => {
    const next = policy(); next.routing.enabled = true; await configure(next);
    const response = await handleWorkspaceTwinChat(chat(), { ...env(), DB: db }); const result = await response.text();
    expect(response.headers.get("cache-control")).toContain("no-store"); expect(result).toContain("Fixture streamed answer"); expect(result).toContain("twin_complete"); expect(result).toContain('"other_context":"not_loaded"'); expect(result).not.toContain("context_count");
    expect(mocks.stream.mock.calls[0][0].systemPrompt).toContain("No canonical entity was selected");
  });
  it("does not emit successful completion or capture a partial or empty model response", async () => {
    const next = policy(); next.routing.enabled = true; next.memory.mode = "read_write"; await configure(next);
    mocks.stream.mockImplementationOnce(async function* () { yield { content: "Partial" }; throw new Error("provider private diagnostics"); }).mockImplementationOnce(async function* () {});
    for (let i = 0; i < 2; i++) { const result = await (await handleWorkspaceTwinChat(chat(), { ...env(), DB: db })).text(); expect(result).toContain("workspace_intelligence_unavailable"); expect(result).not.toContain("twin_complete"); expect(result).not.toContain("private diagnostics"); }
    expect(mocks.add).not.toHaveBeenCalled();
  });
  it("does not infer when the selected entity lacks current workspace admission", async () => {
    const next = policy(); next.routing.enabled = true; await configure(next);
    const fetch = vi.fn(async () => Response.json({}, { status: 404 }));
    const result = await (await handleWorkspaceTwinChat(chat({ message: "fixture", entity_id: "foreign" }), { ...env(), DB: db, PIPELINE: { fetch } })).text();
    expect(result).toContain("workspace_context_unavailable"); expect(result).not.toContain("twin_complete"); expect(mocks.stream).not.toHaveBeenCalled();
  });
});

it("rejects malformed memory read and write acknowledgements", async () => {
  const next = policy(); next.memory.mode = "read_write"; await configure(next);
  for (const result of [{}, { results: null }]) { mocks.search.mockResolvedValueOnce(result); expect((await recallWorkspaceMemory(env(), scope, "fixture")).state).toBe("unavailable"); }
  for (const result of [{}, { id: "fixture" }, { id: "fixture", status: "failed" }]) { mocks.add.mockResolvedValueOnce(result); expect(await captureWorkspaceMemory(env(), scope, { sessionId: "fixture", userMessage: "fixture", assistantReply: "fixture" })).toBe("unavailable"); }
});

function operation(name: string, body?: unknown, headers: Record<string, string> = {}, method = "POST") {
  const original = request("", method, body, headers); return new Request(`https://intelligence/internal/workspace-twin/${name}`, original);
}
describe("SDK-compatible workspace Twin owner", () => {
  it("adapts ask to governed chat without tenant-only fallback or partial success", async () => {
    const next = policy(); next.routing.enabled = true; await configure(next);
    const response = await handleWorkspaceTwinOperation(operation("ask", { query: "Fixture question" }), { ...env(), DB: db });
    expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ response: "Fixture streamed answer", scope: { workspaceId: scope.workspaceId }, canonicalAuthority: false });
    mocks.stream.mockImplementationOnce(async function* () { yield { content: "partial" }; throw new Error("failed"); });
    const failed = await handleWorkspaceTwinOperation(operation("ask", { query: "Fixture question" }), { ...env(), DB: db }); expect(failed.status).toBe(503); expect(await failed.json()).not.toHaveProperty("response");
  });
  it("saves a read-only planner proposal and resumes independent exact-user readback", async () => {
    const next = policy(); next.routing.enabled = true; next.contributors = ["planner"]; await configure(next);
    const input = { objective: "Review fixture", request_key: "plan-one" }, runtime = { ...env(), DB: db };
    const response = await handleWorkspaceTwinOperation(operation("assign", input), runtime); expect(response.status).toBe(200);
    const saved = await response.json() as { planId: string }; expect(saved).toMatchObject({ proposal: { type: "read_only_plan", text: "Fixture reasoning result", executionAuthorized: false } });
    expect(await (await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, {}, "GET"), runtime)).json()).toEqual(saved);
    expect(await (await handleWorkspaceTwinOperation(operation("assign", input), runtime)).json()).toEqual(saved); expect(mocks.generate).toHaveBeenCalledOnce();
    expect((await handleWorkspaceTwinOperation(operation("assign", { ...input, objective: "changed" }), runtime)).status).toBe(409);
    expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, { "x-actor-id": "other" }, "GET"), runtime)).status).toBe(404);
    expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, { "x-workspace-id": "other" }, "GET"), runtime)).status).toBe(404);
  });
  it("allows one concurrent proposal inference and never repeats a failed uncertain claim", async () => {
    const next = policy(); next.routing.enabled = true; next.contributors = ["planner"]; await configure(next);
    const runtime = { ...env(), DB: db }, input = { objective: "Fixture", request_key: "race" };
    let finish: (value: { content: string }) => void = () => { throw new Error("generation not started"); };
    mocks.generate.mockImplementationOnce(() => new Promise<{ content: string }>(resolve => { finish = resolve; }));
    const first = handleWorkspaceTwinOperation(operation("assign", input), runtime);
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledOnce());
    expect((await handleWorkspaceTwinOperation(operation("assign", input), runtime)).status).toBe(409);
    finish({ content: "Fixture reasoning result" }); expect((await first).status).toBe(200); expect(mocks.generate).toHaveBeenCalledOnce();
    mocks.generate.mockRejectedValueOnce(new Error("uncertain provider outcome")); const failed = { ...input, request_key: "failed" };
    expect((await handleWorkspaceTwinOperation(operation("assign", failed), runtime)).status).toBe(503);
    expect((await handleWorkspaceTwinOperation(operation("assign", failed), runtime)).status).toBe(409); expect(mocks.generate).toHaveBeenCalledTimes(2);
  });
  it("returns actual admitted records as observations without inference or invented alerts", async () => {
    const graph = { version: "context-graph.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.principalId }, observedAt: "2026-11-10T12:00:00Z", nodes: [{ id: "account-a", label: "Fixture", type: "Account", version: 2, source: "fixture", admittedAt: "2026-11-10T11:00:00Z", evidenceRef: `intake:${"a".repeat(64)}` }], edges: [], truncated: false };
    const fetch = vi.fn(async () => Response.json(graph)), runtime = { ...env(), DB: db, PIPELINE: { fetch } };
    const response = await handleWorkspaceTwinOperation(operation("signals", {}), runtime); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ source: "canonical_admission", inferencePerformed: false, signals: [{ entityId: "account-a", version: 2 }] }); expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.stream).not.toHaveBeenCalled();
    graph.scope.workspaceId = "foreign"; expect((await handleWorkspaceTwinOperation(operation("signals", {}), runtime)).status).toBe(503);
  });
});

describe("private domain-bound Twin containment", () => {
  const access = (domainId: string, mode: "restricted" | "unrestricted" = "restricted") => ({ [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({ version: 1, mode, domainId, contextKey: domainId === "sales" ? "a".repeat(64) : domainId === "finance" ? "b".repeat(64) : "c".repeat(64) }) });
  it("requires private domain provenance and refuses unsupported scoped business evidence before reads or inference", async () => {
    const runtime = { ...env(), DB: db, PIPELINE: { fetch: vi.fn() } };
    expect((await handleWorkspaceTwinOperation(operation("signals", {}, { [TWIN_DOMAIN_CONTEXT_HEADER]: "" }), runtime)).status).toBe(403);
    for (const domain of ["sales", "finance", "personal"]) {
      expect((await handleWorkspaceTwinOperation(operation("signals", {}, access(domain)), runtime)).status).toBe(409);
      expect((await handleWorkspaceTwinOperation(operation("ask", { query: "Read revoked Sales account", entity_id: "sales-account" }, access(domain)), runtime)).status).toBe(409);
      expect((await handleWorkspaceTwinOperation(operation("assign", { objective: "Read Sales account", request_key: "fixture", context: { focus: { entityId: "sales-account" } } }, access(domain)), runtime)).status).toBe(409);
      expect((await handleWorkspaceTwinChat(chat({ message: "Read Sales account", entity_id: "sales-account" }, access(domain)), runtime)).status).toBe(409);
    }
    expect(runtime.PIPELINE.fetch).not.toHaveBeenCalled(); expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.stream).not.toHaveBeenCalled();
  });
  it("binds completed proposals to their exact saved domain/context across Finance and Personal switches", async () => {
    const next = policy(); next.routing.enabled = true; next.contributors = ["planner"]; await configure(next);
    const runtime = { ...env(), DB: db }, input = { objective: "User supplied text only", request_key: "domain-bound" };
    const response = await handleWorkspaceTwinOperation(operation("assign", input, access("sales")), runtime); expect(response.status).toBe(200);
    const saved = await response.json() as { planId: string };
    for (const domain of ["finance", "personal"]) {
      expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, access(domain), "GET"), runtime)).status).toBe(404);
      expect((await handleWorkspaceTwinOperation(operation("assign", input, access(domain)), runtime)).status).toBe(409);
    }
    expect(await (await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, access("sales"), "GET"), runtime)).json()).toEqual(saved);
    expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, { [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({ version: 1, mode: "restricted", domainId: "sales", contextKey: "d".repeat(64) }) }, "GET"), runtime)).status).toBe(404);
    expect(mocks.generate).toHaveBeenCalledOnce();
  });
  it("does not recall or capture workspace-wide memory under explicit domain policy", async () => {
    const next = policy(); next.routing.enabled = true; next.memory.mode = "read_write"; await configure(next);
    const response = await handleWorkspaceTwinOperation(operation("ask", { query: "Reason only about text I supply" }, access("personal")), { ...env(), DB: db });
    expect(response.status).toBe(200); expect(await response.json()).toHaveProperty("response");
    expect(mocks.search).not.toHaveBeenCalled(); expect(mocks.add).not.toHaveBeenCalled(); expect(mocks.stream).toHaveBeenCalledOnce();
  });
  it("never adopts a historical unbound proposal into a restricted domain", async () => {
    const next = policy(); next.routing.enabled = true; next.contributors = ["planner"]; await configure(next);
    const runtime = { ...env(), DB: db };
    const response = await handleWorkspaceTwinOperation(operation("assign", { objective: "Historical fixture", request_key: "legacy" }), runtime);
    const saved = await response.json() as { planId: string };
    sql.prepare("UPDATE workspace_twin_plans SET result_json=? WHERE id=?").run(JSON.stringify(saved), saved.planId);
    expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, access("sales"), "GET"), runtime)).status).toBe(404);
    expect((await handleWorkspaceTwinOperation(operation(`plans/${saved.planId}`, undefined, access("personal"), "GET"), runtime)).status).toBe(404);
  });
});

it("keeps Personal and unselected Twin out of business memory even without explicit role overrides", async () => {
  const next = policy(); next.routing.enabled = true; next.memory.mode = "read_write"; await configure(next);
  const runtime = { ...env(), DB: db };
  for (const domainId of ["personal", null]) {
    const headers = { [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({ version: 1, mode: "unrestricted", domainId, contextKey: domainId ? "a".repeat(64) : null }) };
    const response = await handleWorkspaceTwinOperation(operation("ask", { query: "Private personal text" }, headers), runtime);
    expect(response.status).toBe(200);
    expect(mocks.search).not.toHaveBeenCalled(); expect(mocks.add).not.toHaveBeenCalled();
  }
  const business = { [TWIN_DOMAIN_CONTEXT_HEADER]: twinDomainContextHeader({ version: 1, mode: "unrestricted", domainId: "sales", contextKey: "b".repeat(64) }) };
  expect((await handleWorkspaceTwinOperation(operation("ask", { query: "Business text" }, business), runtime)).status).toBe(200);
  expect(mocks.search).toHaveBeenCalledOnce(); expect(mocks.add).toHaveBeenCalledOnce();
  expect(mocks.search.mock.calls[0][0].containerTag).toMatch(/^sw3-business-[a-f0-9]{64}$/);
  expect(mocks.add.mock.calls[0][0].containerTag).toBe(mocks.search.mock.calls[0][0].containerTag);
  expect(mocks.add.mock.calls[0][0].content).not.toContain("Private personal text");
});
