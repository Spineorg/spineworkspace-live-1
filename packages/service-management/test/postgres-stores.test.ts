import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RuntimePrincipal } from "../../../contracts/marketplace-bindings/runtime-binding.mjs";
import type { GovernedActionPlan, GovernedExecutionReceipt } from "../../../contracts/governed-execution";
import type { ModelDelegationRecord } from "../../../contracts/model-delegation";
import { executeCloudflareAction, planCloudflareAction, type CloudflareConfig } from "../src/cloudflare";
import { delegateModelTask, getModelRun, listModelRuns } from "../src/models";
import { createPostgresGovernedExecutionStore, createPostgresModelDelegationStore, migrationStatements, type SqlClient } from "../src/stores/postgres";

const file = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const canonical = [file("../../database/migrations/replit/0001_petite_jasper_sitwell.sql"), file("../../database/migrations/replit/0003_model_delegation.sql")];
const migration = file("../migrations/0001_control_plane.sql");

let db: PGlite;
let sql: SqlClient;

async function freshDatabase(sources: string[]) {
  const instance = new PGlite();
  for (const source of sources) for (const statement of migrationStatements(source)) await instance.exec(statement);
  return instance;
}

beforeEach(async () => {
  db = await freshDatabase([migration]);
  sql = { query: async (text, params) => (await db.query(text, params)).rows as never[] };
});

afterEach(async () => {
  await db.close();
});

const principal: RuntimePrincipal = { authenticated: true, profileVerified: true, profile: "development", tenantId: "tenant-a", workspaceId: "workspace-a", subjectType: "organization", subjectId: "tenant-a" };
const otherPrincipal: RuntimePrincipal = { ...principal, tenantId: "tenant-b", subjectId: "tenant-b" };

function plan(overrides: Partial<GovernedActionPlan> = {}): GovernedActionPlan {
  return {
    planHash: "sha256:plan-1", tenantId: "tenant-a", workspaceId: "workspace-a", bindingId: "conn_cloudflare_worker_subdomain", capabilityId: "cloudflare.worker.subdomain.set",
    operation: "cloudflare.worker.subdomain.set", payload: { scriptName: "worker-one" }, expectedState: { enabled: true }, state: "proposal", correlationId: "corr-1",
    createdBy: "tenant-a", approvedBy: null, auditReason: null, createdAt: "2026-12-11T10:00:00.000Z", updatedAt: "2026-12-11T10:00:00.000Z", ...overrides,
  };
}

function receipt(overrides: Partial<GovernedExecutionReceipt> = {}): GovernedExecutionReceipt {
  return {
    id: "exe-1", planHash: "sha256:plan-1", provider: "cloudflare", idempotencyKey: "sha256:plan-1", stage: "executing", evidence: "observed", providerReceipt: null,
    independentReadback: null, canonicalVersion: null, createdAt: "2026-12-11T10:01:00.000Z", updatedAt: "2026-12-11T10:01:00.000Z", ...overrides,
  };
}

async function columns(instance: PGlite) {
  const result = await instance.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null; character_maximum_length: number | null }>(
    `select table_name, column_name, data_type, is_nullable, column_default, character_maximum_length from information_schema.columns
     where table_schema = 'public' and table_name = any($1::text[]) order by table_name, column_name`,
    [["tenant_connector_bindings", "governed_action_plans", "execution_receipts", "sync_journal_events", "agent_runs"]],
  );
  return result.rows;
}

async function indexes(instance: PGlite) {
  const result = await instance.query<{ indexname: string }>(`select indexname from pg_indexes where schemaname = 'public' order by indexname`);
  return result.rows.map((row) => row.indexname);
}

describe("control-plane migration", () => {
  it("creates exactly the canonical tables, columns and indexes", async () => {
    const reference = await freshDatabase(canonical);
    expect(await columns(db)).toEqual(await columns(reference));
    expect(await indexes(db)).toEqual(await indexes(reference));
    await reference.close();
  });

  it("can be applied again without changing anything", async () => {
    const before = await columns(db);
    for (const statement of migrationStatements(migration)) await db.exec(statement);
    expect(await columns(db)).toEqual(before);
  });
});

describe("Postgres governed execution store", () => {
  it("keeps bindings, plans, receipts and journal entries inside their tenant and workspace", async () => {
    const store = createPostgresGovernedExecutionStore(sql);
    await store.putBinding({ id: "binding-a", tenantId: "tenant-a", workspaceId: "workspace-a", providerId: "cloudflare", subjectType: "organization", subjectId: "tenant-a", transport: "direct_adapter", capabilityId: "cloudflare.worker.subdomain.set", lifecycleStage: "verified", oauthCustody: "platform-secret-manager", credentialRef: "secret-manager://cloudflare/api-token", readbackState: "matched" });
    expect((await store.getBinding("tenant-a", "workspace-a", "binding-a"))?.providerId).toBe("cloudflare");
    expect(await store.getBinding("tenant-b", "workspace-a", "binding-a")).toBeNull();
    expect(await store.listBindings("tenant-b", "workspace-a")).toEqual([]);

    await store.putPlan(plan());
    expect(await store.getPlan("sha256:plan-1")).toEqual(plan());
    expect((await store.listPlans("tenant-a", "workspace-a")).map((item) => item.planHash)).toEqual(["sha256:plan-1"]);
    expect(await store.listPlans("tenant-b", "workspace-a")).toEqual([]);
    await expect(store.putPlan(plan({ tenantId: "tenant-b" }))).rejects.toThrow("plan_hash_conflict");

    await store.markApproved("sha256:plan-1", "approver-1", "Reviewed");
    const approved = await store.getPlan("sha256:plan-1");
    expect(approved).toMatchObject({ state: "approved", approvedBy: "approver-1", auditReason: "Reviewed" });
    await expect(store.markApproved("sha256:missing", "approver-1", "Reviewed")).rejects.toThrow("plan_not_found");

    const scopeA = { tenantId: "tenant-a", workspaceId: "workspace-a" };
    await store.putReceipt(scopeA, receipt());
    await store.putReceipt(scopeA, receipt({ stage: "reconciled", providerReceipt: { enabled: true }, independentReadback: { enabled: true }, updatedAt: "2026-12-11T10:02:00.000Z" }));
    expect(await store.getReceipt(scopeA, "sha256:plan-1")).toMatchObject({ stage: "reconciled", independentReadback: { enabled: true }, updatedAt: "2026-12-11T10:02:00.000Z" });
    expect(await store.getReceipt({ tenantId: "tenant-b", workspaceId: "workspace-a" }, "sha256:plan-1")).toBeNull();
    expect((await store.listReceipts("tenant-a", "workspace-a")).map((item) => item.id)).toEqual(["exe-1"]);
    expect(await store.listReceipts("tenant-b", "workspace-a")).toEqual([]);

    const event = { originEventId: "sha256:plan-1", tenantId: "tenant-a", workspaceId: "workspace-a", providerId: "cloudflare", connectionId: "binding-a", direction: "outbound" as const, state: "proposal_created", planHash: "sha256:plan-1" };
    const first = await store.appendSync(event);
    const again = await store.appendSync(event);
    expect(again.id).toBe(first.id);
    expect(await store.listSync("tenant-a", "workspace-a")).toHaveLength(1);
    expect(await store.listSync("tenant-b", "workspace-a")).toEqual([]);
  });
});

describe("Postgres JSONB and approvals (review fixes)", () => {
  it("stores plan payloads as JSON objects and accepts multi-key payloads", async () => {
    const store = createPostgresGovernedExecutionStore(sql);
    const pages = plan({ planHash: "sha256:pages-1", operation: "cloudflare.pages.deployment.retry", capabilityId: "cloudflare.pages.deployment.retry", payload: { projectName: "pages-one", deploymentId: "deployment-old" }, expectedState: { projectName: "pages-one", sourceDeploymentId: "deployment-old", action: "retry" } });
    await expect(store.putPlan(pages)).resolves.toMatchObject({ planHash: "sha256:pages-1" });
    await expect(store.putPlan(pages)).resolves.toMatchObject({ planHash: "sha256:pages-1" });
    const types = await sql.query<{ payload: string; expected: string }>(`select jsonb_typeof(payload) as payload, jsonb_typeof(expected_state) as expected from governed_action_plans where plan_hash = $1`, ["sha256:pages-1"]);
    expect(types[0]).toEqual({ payload: "object", expected: "object" });
  });

  it("approves a plan only once, from its proposal", async () => {
    const store = createPostgresGovernedExecutionStore(sql);
    await store.putPlan(plan());
    await store.markApproved("sha256:plan-1", "approver-1", "First");
    await expect(store.markApproved("sha256:plan-1", "approver-2", "Second")).rejects.toThrow("plan_not_approvable");
    expect((await store.getPlan("sha256:plan-1"))?.auditReason).toBe("First");
  });
});

describe("Postgres model delegation store", () => {
  it("updates a run in place and reads it back only inside its tenant and workspace", async () => {
    const store = createPostgresModelDelegationStore(sql);
    const record: ModelDelegationRecord = {
      id: "run-1", workId: "work-1", agentId: "evidence-review", agentName: "Evidence review", tenantId: "tenant-a", workspaceId: "workspace-a", modelRouteId: null, provider: null, model: null,
      contextRevision: 2, autonomy: "read", state: "queued", reason: null, output: null, usage: null, trace: [{ stage: "principal_resolved", state: "verified" }], simulated: false,
      createdAt: "2026-12-11T10:00:00.000Z", updatedAt: "2026-12-11T10:00:00.000Z",
    };
    await store.put(record);
    await store.put({ ...record, state: "completed", output: "Answer", provider: "openai", model: "gpt-5.2", usage: { total_tokens: 3 }, updatedAt: "2026-12-11T10:00:05.000Z" });
    expect(await store.get("tenant-a", "workspace-a", "run-1")).toEqual({ ...record, state: "completed", output: "Answer", provider: "openai", model: "gpt-5.2", usage: { total_tokens: 3 }, updatedAt: "2026-12-11T10:00:05.000Z" });
    expect(await store.get("tenant-b", "workspace-a", "run-1")).toBeNull();
    await store.put({ ...record, id: "run-2", createdAt: "2026-12-11T11:00:00.000Z", updatedAt: "2026-12-11T11:00:00.000Z" });
    expect((await store.list("tenant-a", "workspace-a")).map((item) => item.id)).toEqual(["run-2", "run-1"]);
    expect((await store.list("tenant-a", "workspace-a", 1)).map((item) => item.id)).toEqual(["run-2"]);
    expect(await store.list("tenant-b", "workspace-a")).toEqual([]);
  });
});

describe("end to end on Postgres", () => {
  const servers = new Set<Server>();
  afterEach(async () => {
    for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
    servers.clear();
  });

  function cloudflareFetch(): typeof fetch {
    let enabled = false;
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      let result: unknown = { status: "active" };
      if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { enabled = true; result = { enabled: true }; }
      else if (url.pathname.endsWith("/subdomain")) result = { enabled };
      return new Response(JSON.stringify({ success: true, result, result_info: { total_pages: 1 } }), { status: 200 });
    };
  }

  const config: CloudflareConfig = { token: "test-only-token", accountId: "test-account", controlEnabled: true, apiBase: "https://api.cloudflare.com/client/v4", zoneId: null };

  it("plans, approves, executes and reconciles a Cloudflare change, with a binding per tenant", async () => {
    const store = createPostgresGovernedExecutionStore(sql);
    const prepared = await planCloudflareAction(config, principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, cloudflareFetch());
    const result = await executeCloudflareAction(config, principal, prepared.plan!.planHash, "Enable the reviewed preview hostname", store, cloudflareFetch());
    expect(result.state).toBe("reconciled");
    expect((await store.getReceipt({ tenantId: "tenant-a", workspaceId: "workspace-a" }, prepared.plan!.planHash))?.stage).toBe("reconciled");
    expect((await store.getPlan(prepared.plan!.planHash))?.state).toBe("approved");

    await planCloudflareAction(config, otherPrincipal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, cloudflareFetch());
    const ownBindings = await store.listBindings("tenant-a", "workspace-a");
    const otherBindings = await store.listBindings("tenant-b", "workspace-a");
    expect(ownBindings).toHaveLength(1);
    expect(otherBindings).toHaveLength(1);
    expect(otherBindings[0].id).not.toBe(ownBindings[0].id);
  });

  it("saves a delegated run in agent_runs and reads it back", async () => {
    const original = { key: process.env.OPENAI_API_KEY, base: process.env.OPENAI_BASE_URL };
    const server = createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: "Grounded test response" } }], usage: { total_tokens: 16 } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    servers.add(server);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("address_missing");
    process.env.OPENAI_API_KEY = "test-only-key";
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${address.port}`;
    try {
      const store = createPostgresModelDelegationStore(sql);
      const result = await delegateModelTask(principal, { agentId: "evidence-review", prompt: "Review this evidence", preferredModel: "gpt-5.2", contextRevision: 4 }, store);
      expect(result.state).toBe("completed");
      expect((await getModelRun(principal, store, result.delegation!.id))?.output).toBe("Grounded test response");
      expect((await listModelRuns(principal, store)).map((run) => run.id)).toEqual([result.delegation!.id]);
      expect(await getModelRun(otherPrincipal, store, result.delegation!.id)).toBeNull();
    } finally {
      if (original.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = original.key;
      if (original.base === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = original.base;
    }
  });
});
