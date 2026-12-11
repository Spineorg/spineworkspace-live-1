import { beforeEach, describe, expect, it, vi } from "vitest";
const upstream = vi.hoisted(() => ({ sync: vi.fn() }));
vi.mock("@spineworkspace/connectors", () => ({
  universalSync: upstream.sync,
  hasProviderAdapter: () => true,
  createProviderConnector: () => ({}),
  createGitHubConnector: () => ({}),
  ConnectorBindingError: class extends Error {},
}));
vi.mock("./lib/token-refresh", () => ({
  getValidAccessToken: async () => "fixture",
  TokenExpiredError: class extends Error {},
}));
vi.mock("./lib/nango", () => ({
  getConnectionToken: async () => "fixture",
  verifyNangoWebhook: async () => true,
  toNangoIntegrationId: (s: string) => s,
}));
vi.mock("@neondatabase/serverless", () => ({ neon: () => async () => [] }));
import worker, { processCreamyLayer, type CreamyJob } from "./index";
import type { Env } from "./types";
function fixture() {
  const rows = new Map<string, string>();
  const put = vi.fn(async (k: string, v: string) => {
    rows.set(k, v);
  });
  const send = vi.fn().mockResolvedValue(undefined);
  const prepare = vi.fn((_query: string) => ({
    bind: () => ({
      first: async () => ({
        connector_configs: "{}",
        allowed_entity_types: '["account"]',
        metadata: "{}",
      }),
    }),
  }));
  const env = {
    CONNECTOR_STATUS: { get: async (k: string) => rows.get(k) ?? null, put },
    PIPELINE_QUEUE: { send },
    EDGE_DB: { prepare },
  } as unknown as Env;
  const job: CreamyJob = {
    jobId: "job-a",
    tenantId: "org-a",
    connector: "salesforce",
    entityTypes: ["account"],
    status: "running",
    progress: { total: 100, processed: 0, percentage: 0 },
    extractedCount: 0,
    createdAt: new Date().toISOString(),
  };
  return { env, job, rows, send, prepare };
}
beforeEach(() => {
  vi.clearAllMocks();
  upstream.sync.mockReset();
});
const request = { connector: "salesforce", entityTypes: ["account"], options: { limit: 100 } };
describe("initial extraction is not materialization", () => {
  it("persists adapter failure instead of reporting completed or100percent", async () => {
    const f = fixture();
    upstream.sync.mockRejectedValue(new Error("provider unavailable"));
    await processCreamyLayer(f.env, f.job, request);
    const saved = JSON.parse(f.rows.get("loader:job:job-a")!);
    expect(saved).toMatchObject({
      status: "failed",
      progress: { percentage: 0 },
      error: "provider unavailable",
    });
    expect(saved.completedAt).toBeUndefined();
    expect(f.send).not.toHaveBeenCalled();
  });
  it.each([undefined, "page-two"])(
    "records extraction and pagination without publishing a read-cache anchor (%s)",
    async (cursor) => {
      const f = fixture();
      upstream.sync.mockResolvedValue({
        entities: [
          { source_id: "a1", entity_type: "account", name: "Acme", source: "salesforce", data: {} },
        ],
        next_cursor: cursor,
      });
      await processCreamyLayer(f.env, f.job, request);
      const saved = JSON.parse(f.rows.get("loader:job:job-a")!);
      expect(saved).toMatchObject({
        status: "extracted",
        extractedCount: 1,
        hasMore: Boolean(cursor),
        progress: { percentage: 100 },
      });
      expect(saved.extractedAt).toBeTruthy();
      expect(saved.completedAt).toBeUndefined();
      expect(f.send).toHaveBeenCalledWith(
        expect.objectContaining({
          tenant_id: "org-a",
          metadata: expect.objectContaining({ loader_job_id: "job-a", phase: "creamy" }),
        })
      );
      expect(f.prepare.mock.calls.some((c) => String(c[0]).includes("spine_read_cache"))).toBe(
        false
      );
    }
  );
  it("keeps an empty extract distinct from full workspace readiness", async () => {
    const f = fixture();
    upstream.sync.mockResolvedValue({ entities: [], next_cursor: undefined });
    await processCreamyLayer(f.env, f.job, request);
    expect(JSON.parse(f.rows.get("loader:job:job-a")!)).toMatchObject({
      status: "extracted",
      extractedCount: 0,
      hasMore: false,
    });
    expect(f.send).not.toHaveBeenCalled();
    expect(f.prepare.mock.calls.some((c) => String(c[0]).includes("spine_read_cache"))).toBe(false);
  });
  it("does not finish extraction if queue delivery fails", async () => {
    const f = fixture();
    upstream.sync.mockResolvedValue({
      entities: [{ source_id: "a1", entity_type: "account", name: "Acme", data: {} }],
    });
    f.send.mockRejectedValue(new Error("queue unavailable"));
    await processCreamyLayer(f.env, f.job, request);
    expect(JSON.parse(f.rows.get("loader:job:job-a")!)).toMatchObject({
      status: "failed",
      progress: { percentage: 0 },
    });
  });
  it("returns job status only to its owning tenant", async () => {
    const f = fixture();
    f.rows.set(
      "loader:job:job-a",
      JSON.stringify({ ...f.job, status: "extracted", extractedCount: 1 })
    );
    const get = (tenant?: string) =>
      worker.fetch(
        new Request("https://loader.test/internal/creamy/job-a", {
          headers: tenant ? { "x-tenant-id": tenant } : {},
        }),
        f.env
      );
    expect((await get()).status).toBe(400);
    expect((await get("org-b")).status).toBe(404);
    const response = await get("org-a");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "extracted",
      materialization: "unverified",
      phase: "creamy",
    });
  });
  it("rejects untracked asynchronous jobs when durable storage is absent", async () => {
    const response = await worker.fetch(
      new Request("https://loader.test/internal/creamy", {
        method: "POST",
        headers: { "x-tenant-id": "org-a", "content-type": "application/json" },
        body: JSON.stringify(request),
      }),
      {} as Env
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "job_storage_unavailable" });
    expect(upstream.sync).not.toHaveBeenCalled();
  });
  it("persists a discoverable extraction observation without claiming full sync", async () => {
    const f = fixture();
    upstream.sync.mockResolvedValue({ entities: [], next_cursor: "more" });
    const tasks: Promise<unknown>[] = [];
    const response = await worker.fetch(
      new Request("https://loader.test/internal/creamy", {
        method: "POST",
        headers: { "x-tenant-id": "org-a", "content-type": "application/json" },
        body: JSON.stringify(request),
      }),
      f.env,
      {
        waitUntil: (p: Promise<unknown>) => {
          tasks.push(p);
        },
      } as ExecutionContext
    );
    expect(response.status).toBe(200);
    await Promise.all(tasks);
    const status = JSON.parse(f.rows.get("sync:org-a:salesforce")!);
    expect(status.initial_load).toMatchObject({
      status: "extracted",
      extractedCount: 0,
      hasMore: true,
    });
    expect(status.last_creamy_at).toBeTruthy();
    expect(status.last_full_sync_at).toBeUndefined();
  });
});

it("returns source failures from direct full-sync extraction instead of acknowledging an empty success", async () => {
  const f = fixture();
  upstream.sync.mockRejectedValue(new Error("provider unavailable"));
  const response = await worker.fetch(
    new Request("https://loader.test/api/v1/connector/sync/salesforce/account", {
      method: "POST",
      headers: { "x-tenant-id": "org-a", "content-type": "application/json" },
      body: JSON.stringify({ phase: "full" }),
    }),
    f.env
  );
  expect(response.status).toBe(500);
  expect(f.send).not.toHaveBeenCalled();
});

it("keeps bounded source coverage unknown instead of claiming no more records", async () => {
  const f = fixture();
  upstream.sync.mockResolvedValue({ entities: [], coverage: "bounded" });
  await processCreamyLayer(f.env, f.job, request);
  const saved = JSON.parse(f.rows.get("loader:job:job-a")!);
  expect(saved).toMatchObject({ status: "extracted", coverage: "bounded" });
  expect(saved.hasMore).toBeUndefined();
  const response = await worker.fetch(
    new Request("https://loader.test/api/v1/connector/sync/salesforce/account", {
      method: "POST",
      headers: { "x-tenant-id": "org-a", "content-type": "application/json" },
      body: JSON.stringify({ phase: "full" }),
    }),
    f.env
  );
  expect(await response.json()).toMatchObject({ coverage: "bounded" });
});
