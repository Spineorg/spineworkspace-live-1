/**
 * SpineWorkspace Pipeline (Consolidated) - Test Suite
 *
 * Tests for health check and route dispatching to
 * normalizer and spine-v2 sub-services.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

let DatabaseSync: any = null;
try {
  DatabaseSync = (process as any).getBuiltinModule?.("node:sqlite")?.DatabaseSync ?? null;
} catch {
  DatabaseSync = null;
}
const maybeDescribe = DatabaseSync ? describe : describe.skip;

// Minimal D1Database adapter backed by a real in-memory SQLite database.
function makeD1(db: any): D1Database {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const api: any = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          const r = db.prepare(sql).run(...(params as any[]));
          return { success: true, meta: { changes: r.changes } };
        },
        async first<T>() {
          const r = db.prepare(sql).get(...(params as any[]));
          return (r ?? null) as T | null;
        },
        async all<T>() {
          const results = db.prepare(sql).all(...(params as any[])) as T[];
          return { results, success: true, meta: {} };
        },
      };
      return api;
    },
    async batch(stmts: any[]) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of stmts) results.push(await s.run());
        db.exec("COMMIT");
        return results;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as D1Database;
}

// =============================================================================
// MOCKS — stub out the sub-services this consolidator imports
// =============================================================================

const { normalizerFetch, normalizerQueue, spineFetch } = vi.hoisted(() => ({
  normalizerFetch: vi.fn(() => new Response("normalizer ok")),
  normalizerQueue: vi.fn(() => Promise.resolve()),
  spineFetch: vi.fn(() => new Response("spine ok")),
}));

vi.mock("./normalizer/index", () => ({
  default: {
    fetch: normalizerFetch,
    queue: normalizerQueue,
  },
}));

vi.mock("./spine/index", () => ({
  default: { fetch: spineFetch },
  getSpineTarget: vi.fn(() => null),
  resolveEntityType: vi.fn((value: string) => value),
}));

import pipeline from "./index";

const ctx: ExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
const env = {} as any;

// =============================================================================
// TESTS
// =============================================================================

describe("Pipeline (Consolidated Worker)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should return health check", async () => {
    const req = new Request("http://pipeline/health");
    const res = await pipeline.fetch(req, env, ctx);
    const body = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.service).toBe("pipeline");
  });

  it("should route /normalizer/* to normalizer", async () => {
    const req = new Request("http://pipeline/normalizer/process", {
      headers: { "x-tenant-id": "test-tenant", "cf-worker": "test" },
    });
    await pipeline.fetch(req, env, ctx);
    expect(normalizerFetch).toHaveBeenCalled();
  });

  it("should route /spine/* to spine-v2", async () => {
    const req = new Request("http://pipeline/spine/entities", {
      headers: { "x-tenant-id": "test-tenant", "cf-worker": "test" },
    });
    await pipeline.fetch(req, env, ctx);
    expect(spineFetch).toHaveBeenCalled();
  });
});

// =============================================================================
// G-41 — promotion review: separation of duties (real SQL)
// =============================================================================

function setupReviewDb(): any {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE org_memory (
      id TEXT PRIMARY KEY, tenant_id TEXT, topic TEXT, category TEXT, content TEXT,
      governance_state TEXT, confidence REAL, metadata TEXT,
      lineage_ref TEXT, related_entity_ids TEXT, approved_by TEXT, approved_at TEXT, approved_content_hash TEXT,
      created_at TEXT, updated_at TEXT,
      requested_by TEXT, requested_at TEXT, request_source TEXT, request_reason TEXT
    );
    CREATE TABLE memory_promotion_audit (
      id TEXT PRIMARY KEY, tenant_id TEXT, entity_id TEXT, signals TEXT, score REAL,
      category TEXT, promoted INTEGER, governance_state TEXT, rationale TEXT,
      decided_by TEXT, created_at TEXT
    );
    CREATE TABLE tenant_spine_config (
      tenant_id TEXT PRIMARY KEY, memory_categories TEXT, governance_defaults TEXT
    );
    INSERT INTO org_memory (id, tenant_id, topic, category, content, governance_state,
      requested_by, created_at, updated_at)
      VALUES ('mem-1', 't1', 'Renewal risk', 'risk', 'content', 'staging',
        'agent:triage-bot', '2026-09-16T00:00:00Z', '2026-09-16T00:00:00Z');
    INSERT INTO org_memory (id, tenant_id, topic, category, content, governance_state,
      requested_by, created_at, updated_at, approved_by, approved_at, lineage_ref)
      VALUES ('mem-approved', 't1', 'Governed fact', 'context', 'approved-content', 'approved',
        'user-a', '2026-09-10T00:00:00Z', '2026-09-16T00:00:00Z', 'user-b', '2026-09-16T01:00:00Z', 'ent-9');
    INSERT INTO org_memory (id, tenant_id, topic, category, content, governance_state,
      requested_by, created_at, updated_at)
      VALUES ('mem-2', 't1', 'User-proposed fact', 'context', 'content', 'staging',
        'user-a', '2026-09-16T00:00:00Z', '2026-09-16T00:00:00Z');
    INSERT INTO org_memory (id, tenant_id, topic, category, content, governance_state,
      created_at, updated_at)
      VALUES ('mem-3', 't2', 'No provenance', 'context', 'content', 'staging',
        '2026-09-16T00:00:00Z', '2026-09-16T00:00:00Z');
    INSERT INTO tenant_spine_config (tenant_id, governance_defaults)
      VALUES ('t2', '{"memory_review":{"require_requester_provenance":true}}');
  `);
  return db;
}

function reviewRequest(path: string, tenant: string, init?: RequestInit): Request {
  return new Request(`http://pipeline${path}`, {
    ...init,
    headers: { "x-tenant-id": tenant, "cf-worker": "test", "content-type": "application/json" },
  });
}

maybeDescribe("promotion review — separation of duties (G-41)", () => {
  let db: any;
  let env: any;
  beforeEach(() => {
    db = setupReviewDb();
    env = { CACHE_DB: makeD1(db) };
  });

  it("pending list exposes requester provenance", async () => {
    const res = await pipeline.fetch(reviewRequest("/v1/memory/promotion/pending", "t1"), env, ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const m = body.data.find((r: any) => r.id === "mem-2");
    expect(m.requested_by).toBe("user-a");
    expect(m.request_source).toBeDefined();
  });

  it("approved list returns governed org memory for Orient", async () => {
    const res = await pipeline.fetch(reviewRequest("/v1/memory/promotion/approved", "t1"), env, ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.some((r: any) => r.id === "mem-approved")).toBe(true);
    expect(body.data.every((r: any) => r.id !== "mem-2")).toBe(true);
    const filtered = await pipeline.fetch(
      reviewRequest("/v1/memory/promotion/approved?entity_id=ent-9", "t1"),
      env,
      ctx
    );
    const filteredBody = (await filtered.json()) as any;
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0].id).toBe("mem-approved");
  });

  it("rejects self-approval — reviewer == requested_by → 403", async () => {
    const res = await pipeline.fetch(
      reviewRequest("/v1/memory/promotion/decision", "t1", {
        method: "POST",
        body: JSON.stringify({ memory_id: "mem-2", decision: "approve", reviewer_id: "user-a" }),
      }),
      env,
      ctx
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error).toBe("separation_of_duties_violation");
    const row = db.prepare(`SELECT governance_state FROM org_memory WHERE id = 'mem-2'`).get();
    expect(row.governance_state).toBe("staging"); // still pending
  });

  it("a different reviewer can approve — audit records the reviewer", async () => {
    const res = await pipeline.fetch(
      reviewRequest("/v1/memory/promotion/decision", "t1", {
        method: "POST",
        body: JSON.stringify({
          memory_id: "mem-2",
          decision: "approve",
          reviewer_id: "user-b",
          reason: "verified",
        }),
      }),
      env,
      ctx
    );
    expect(res.status).toBe(200);
    const row = db
      .prepare(`SELECT governance_state, approved_by FROM org_memory WHERE id = 'mem-2'`)
      .get();
    expect(row.governance_state).toBe("approved");
    expect(row.approved_by).toBe("user-b");
    const audit = db
      .prepare(`SELECT decided_by FROM memory_promotion_audit WHERE entity_id = 'mem-2'`)
      .get();
    expect(audit.decided_by).toBe("user-b");
  });

  it("tenant policy require_requester_provenance blocks unprovenanced candidates", async () => {
    const res = await pipeline.fetch(
      reviewRequest("/v1/memory/promotion/decision", "t2", {
        method: "POST",
        body: JSON.stringify({ memory_id: "mem-3", decision: "approve", reviewer_id: "user-b" }),
      }),
      env,
      ctx
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error).toBe("requester_provenance_required");
  });

  it("rejects approval when supplied content_hash does not match current content (G37)", async () => {
    const res = await pipeline.fetch(
      reviewRequest("/v1/memory/promotion/decision", "t1", {
        method: "POST",
        body: JSON.stringify({
          memory_id: "mem-2",
          decision: "approve",
          reviewer_id: "user-b",
          content_hash: "deadbeef",
        }),
      }),
      env,
      ctx
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error).toBe("content_version_mismatch");
  });
});
