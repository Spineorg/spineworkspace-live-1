import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetCanonicalTenantMemoForTests,
  ensureCanonicalTenant,
  manualWorkCanonicalWrite,
  persistManualWorkCanonical,
} from "./canonical-registration";
import { registerCanonicalTenant, type PgExecutor } from "./spine-postgres";
import { routeManualWorkRequest } from "./universal-entry";

const TENANT = "tenant-u3kp0tvmnupr6l9jp2zphwxzorbg";

function recordingExec(responses: Array<{ rows: unknown[] }>) {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const exec = (async (text: string, params?: unknown[]) => {
    calls.push({ text, params });
    return responses.shift() ?? { rows: [] };
  }) as PgExecutor;
  return { exec, calls };
}

describe("registerCanonicalTenant", () => {
  it("inserts a generic platform.tenants row keyed by the tenant id", async () => {
    const { exec, calls } = recordingExec([{ rows: [{ id: TENANT }] }]);
    await expect(registerCanonicalTenant(exec, { tenantId: TENANT })).resolves.toEqual({ tenantId: TENANT, created: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toMatch(/INSERT INTO platform\.tenants \(id, canonical_id, name, slug, status\)/);
    expect(calls[0].text).toMatch(/ON CONFLICT DO NOTHING/);
    expect(calls[0].params).toEqual([TENANT, TENANT]);
  });

  it("is idempotent for an already-registered tenant (no mutation)", async () => {
    const { exec, calls } = recordingExec([{ rows: [] }, { rows: [{ id: TENANT }] }]);
    await expect(registerCanonicalTenant(exec, { tenantId: TENANT })).resolves.toEqual({ tenantId: TENANT, created: false });
    expect(calls[1].text).toMatch(/^SELECT id FROM platform\.tenants/);
    expect(calls.some((c) => /UPDATE/i.test(c.text))).toBe(false);
  });

  it("refuses a slug/canonical_id conflict owned by another tenant id", async () => {
    const { exec } = recordingExec([{ rows: [] }, { rows: [] }]);
    await expect(registerCanonicalTenant(exec, { tenantId: TENANT })).rejects.toThrow("canonical_tenant_conflict");
  });

  it("requires a tenant id", async () => {
    const { exec } = recordingExec([]);
    await expect(registerCanonicalTenant(exec, { tenantId: " " })).rejects.toThrow("canonical_tenant_id_required");
  });
});

describe("ensureCanonicalTenant", () => {
  beforeEach(() => __resetCanonicalTenantMemoForTests());

  it("registers once per isolate, then answers from the memo", async () => {
    const registrar = vi.fn(async () => ({ tenantId: TENANT, created: true }));
    expect(await ensureCanonicalTenant(undefined, { tenantId: TENANT }, { registrar })).toBe("created");
    expect(await ensureCanonicalTenant(undefined, { tenantId: TENANT }, { registrar })).toBe("registered");
    expect(registrar).toHaveBeenCalledTimes(1);
  });

  it("reports unbound without HYPERDRIVE and failed (not thrown) on error, and retries next time", async () => {
    expect(await ensureCanonicalTenant(undefined, { tenantId: TENANT })).toBe("unbound");
    const registrar = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ tenantId: TENANT, created: false });
    expect(await ensureCanonicalTenant(undefined, { tenantId: TENANT }, { registrar })).toBe("failed");
    expect(await ensureCanonicalTenant(undefined, { tenantId: TENANT }, { registrar })).toBe("registered");
  });
});

describe("persistManualWorkCanonical", () => {
  beforeEach(() => __resetCanonicalTenantMemoForTests());
  const work = {
    workId: "work-347f848e-abdd-42ea-a9f1-2241221d1d50",
    tenantId: TENANT,
    workspaceId: "ws-1",
    title: "Renewal review",
    objective: "Confirm renewal risk",
    dueDate: "2026-10-20",
    ownerId: "U3KP0tvmnuPR6L9jP2zPhWXzorBG",
    createdBy: "U3KP0tvmnuPR6L9jP2zPhWXzorBG",
    status: "active",
    createdAt: "2026-10-09T06:00:00.000Z",
  };

  it("registers the tenant before writing Work through the canonical writer", async () => {
    const order: string[] = [];
    const registrar = vi.fn(async () => { order.push("tenant"); return { tenantId: TENANT, created: true }; });
    const writer = vi.fn(async () => { order.push("work"); return { id: "x", canonicalId: work.workId, version: 1, deduplicated: false }; });
    const result = await persistManualWorkCanonical(undefined, work, { registrar, writer });
    expect(order).toEqual(["tenant", "work"]);
    expect(result).toEqual({ state: "written", version: 1, deduplicated: false, tenant: "created" });
    expect((writer.mock.calls as unknown as Array<[unknown]>)[0][0]).toMatchObject({ canonicalId: work.workId, entityType: "work", tenantId: TENANT, sourceConnector: "manual" });
  });

  it("reports pending (never success) when the canonical write fails", async () => {
    const registrar = vi.fn(async () => ({ tenantId: TENANT, created: false }));
    const writer = vi.fn(async () => { throw new Error("neon down"); });
    expect(await persistManualWorkCanonical(undefined, work, { registrar, writer })).toEqual({ state: "pending", reason: "neon down", tenant: "registered" });
  });

  it("maps Work fields to the canonical payload used by host-execution reconciliation", () => {
    const write = manualWorkCanonicalWrite(work);
    expect(write.payload).toMatchObject({ work_id: work.workId, title: work.title, owner_id: work.ownerId, workspace_id: "ws-1", source: "manual" });
    expect(write.actor).toEqual({ type: "human", id: work.createdBy, connector: null });
  });
});

describe("POST /api/v1/work canonical write-through", () => {
  function d1() {
    const statement = { bind: () => statement, run: async () => ({}), first: async () => null, all: async () => ({ results: [] }) };
    return { prepare: vi.fn(() => statement), batch: vi.fn(async () => []) };
  }

  it("keeps the D1 edge projection and reports the canonical write state", async () => {
    const db = d1();
    const persist = vi.fn(async () => ({ state: "written", version: 1, deduplicated: false, tenant: "registered" }));
    const response = await routeManualWorkRequest(
      new Request("https://gw/api/v1/work", { method: "POST", body: JSON.stringify({ title: "Renewal review" }) }),
      db as never,
      { tenantId: TENANT, principalId: "owner-1", role: "owner", workspaceId: "ws-1" },
      persist
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { work: { id: string }; canonical: { state: string } };
    expect(db.batch).toHaveBeenCalledTimes(1);
    const edgeSql = (db.prepare.mock.calls as unknown as string[][]).map((c) => c[0]).find((s) => s.includes("INSERT INTO spine_entities"));
    expect(edgeSql).toContain("EDGE_PROJECTION_WRITE");
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ workId: body.work.id, tenantId: TENANT, workspaceId: "ws-1" }));
    expect(body.canonical.state).toBe("written");
  });

  it("still creates the Work (201) when the canonical hook throws", async () => {
    const response = await routeManualWorkRequest(
      new Request("https://gw/api/v1/work", { method: "POST", body: JSON.stringify({ title: "x" }) }),
      d1() as never,
      { tenantId: TENANT, principalId: "owner-1", role: "owner", workspaceId: "ws-1" },
      async () => { throw new Error("hook"); }
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as { canonical: { state: string } }).canonical.state).toBe("pending");
  });
});
