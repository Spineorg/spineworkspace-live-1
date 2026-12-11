/**
 * Routed Continuity authority regression: real Hono Worker + real SQLite queries.
 * No deployed services or provider credentials. Historical-recall results are
 * explicitly provider fixtures; assertions cover selection and call admission.
 * Requires the CI Node 22.19 SQLite runtime; missing SQLite is a failure, not skip.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "./index";
import { SUPERMEMORY_HISTORICAL_AUTHORITY, type SupermemoryRecallResult } from "./supermemory-recall";
import type { ContinuityMemoryScopes } from "./continuity-assembler";

const ASSERTION = "local-test-only-continuity-assertion";
type WorkerEnv = NonNullable<Parameters<typeof worker.fetch>[1]>;

function makeD1(db: DatabaseSync, statements: string[]): D1Database {
  return {
    prepare(sql: string) {
      statements.push(sql);
      let params: SQLInputValue[] = [];
      const prepared = {
        bind(...values: unknown[]) {
          // The adapter receives only test-owned values and application bindings.
          params = values as SQLInputValue[];
          return prepared;
        },
        async first<T>() {
          return (db.prepare(sql).get(...params) ?? null) as T | null;
        },
        async all<T>() {
          return { results: db.prepare(sql).all(...params) as T[], success: true, meta: {} };
        },
        async run() {
          db.prepare(sql).run(...params);
          return { success: true, meta: {} };
        },
      };
      return prepared;
    },
    async batch(items: Array<{ run(): Promise<unknown> }>) {
      return Promise.all(items.map((item) => item.run()));
    },
  } as unknown as D1Database;
}

function seedDb(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE tenant_spine_config (tenant_id TEXT PRIMARY KEY, twin_context TEXT);
    CREATE TABLE org_memory (
      id TEXT PRIMARY KEY, tenant_id TEXT, topic TEXT, category TEXT, content TEXT,
      confidence REAL, updated_at TEXT, created_at TEXT, governance_state TEXT,
      access_scope TEXT, related_departments TEXT, lineage_ref TEXT,
      approved_content_hash TEXT
    );
    CREATE TABLE personal_memory (
      id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, title TEXT, topic TEXT, category TEXT,
      content TEXT, updated_at TEXT, created_at TEXT
    );
    INSERT INTO tenant_spine_config VALUES
      ('t1', '{"department":"SALES","activationThresholds":{"minMemories":3,"minSignals":0,"requireCreamy":false}}'),
      ('t2', '{"department":"FINANCE"}');
    INSERT INTO org_memory VALUES
      ('org-t1','t1','Shared context','account_context','approved org context',0.9,'2026-01-01','2026-01-01','approved','org','[]',NULL,NULL),
      ('staging-t1','t1','Draft','risk','unapproved context',0.9,'2026-01-01','2026-01-01','staging','org','[]',NULL,NULL),
      ('role-t1','t1','Sales role','decision','restricted role context',0.9,'2026-01-01','2026-01-01','approved','role','["SALES"]',NULL,NULL),
      ('team-t1','t1','Team context','decision','restricted team context',0.9,'2026-01-01','2026-01-01','approved','team','["SALES"]',NULL,NULL),
      ('org-t2','t2','Other tenant','account_context','another tenant context',0.9,'2026-01-01','2026-01-01','approved','org','[]',NULL,NULL);
    INSERT INTO personal_memory(id,tenant_id,user_id,title,category,content,updated_at,created_at) VALUES
      ('personal-u1','t1','u1','Own note','preference','u1 private context','2026-01-01','2026-01-01'),
      ('personal-u2','t1','u2','Other user note','preference','u2 private context','2026-01-01','2026-01-01'),
      ('personal-t2-u1','t2','u1','Other tenant note','preference','t2 u1 private context','2026-01-01','2026-01-01');
  `);
}

function trustedRequest(path: string, options: { userId?: string | null; assertion?: string | null; role?: string } = {}) {
  const headers = new Headers({
    "cf-worker": "spineworkspace-gateway",
    "x-tenant-id": "t1",
    "x-user-role": options.role ?? "member",
  });
  const userId = options.userId === undefined ? "u1" : options.userId;
  const assertion = options.assertion === undefined ? ASSERTION : options.assertion;
  if (userId !== null) headers.set("x-user-id", userId);
  if (assertion !== null) headers.set("x-iw-gateway-auth", assertion);
  return new Request(`https://continuity.internal${path}`, { headers });
}

const executionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

describe("Continuity memory authority through the real HTTP handler", () => {
  let db: DatabaseSync;
  let sqlStatements: string[];
  let env: WorkerEnv;
  let providerFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    seedDb(db);
    sqlStatements = [];
    const unavailable = { fetch: vi.fn(async () => { throw new Error("Unexpected service request"); }) } as unknown as Fetcher;
    env = {
      DB: makeD1(db, sqlStatements),
      PIPELINE: unavailable,
      KNOWLEDGE: unavailable,
      DEFAULT_TTL_DAYS: "7",
      MAX_EVENTS_PER_SESSION: "1000",
      CHECKPOINT_INTERVAL: "50",
      GATEWAY_CONNECTOR_AUTH_SECRET: ASSERTION,
      SUPERMEMORY_API_KEY: "local-provider-fixture-key",
    };
    providerFetch = vi.fn(async () => { throw new Error("Unexpected external request"); });
    vi.stubGlobal("fetch", providerFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  const request = (path: string, options?: Parameters<typeof trustedRequest>[1]) =>
    worker.fetch(trustedRequest(path, options), env, executionContext);

  it("defaults to approved org and the authenticated user's personal memory only", async () => {
    const response = await request("/v1/continuity/assemble");
    expect(response.status).toBe(200);
    const result = await response.json() as ContinuityMemoryScopes;
    expect(result.tenantId).toBe("t1");
    expect(result.scopes.org.map((row: { id: string }) => row.id)).toEqual(["org-t1"]);
    expect(result.scopes.personal.map((row: { id: string }) => row.id)).toEqual(["personal-u1"]);
    expect(result.scopes.role).toEqual([]);
    expect(result.scopes.team).toEqual([]);
    expect(result.role).toBeNull();
    expect(result.totalMemories).toBe(2);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("preserves the matching user query used by trusted internal clients", async () => {
    const response = await request("/v1/continuity/assemble?user_id=u1&scopes=personal");
    expect(response.status).toBe(200);
    const result = await response.json() as ContinuityMemoryScopes;
    expect(result.scopes.personal.map((row: { id: string }) => row.id)).toEqual(["personal-u1"]);
    expect(result.scopes.org).toEqual([]);
    expect(result.role).toBeNull();
  });

  it("permits tenant-only org reads without acquiring a personal identity", async () => {
    const response = await request("/v1/continuity/assemble", { userId: null });
    expect(response.status).toBe(200);
    const result = await response.json() as ContinuityMemoryScopes;
    expect(result.scopes.org.map((row: { id: string }) => row.id)).toEqual(["org-t1"]);
    expect(result.scopes.personal).toEqual([]);
    expect(result.scopes.role).toEqual([]);
    expect(result.scopes.team).toEqual([]);
    expect(result.role).toBeNull();
  });

  it.each(["u2", "other-tenant-user"])("rejects requested identity %s before any store access", async (userId) => {
    const response = await request(`/v1/continuity/assemble?user_id=${userId}&scopes=personal`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_PRINCIPAL_MISMATCH" });
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("does not give an owner role implicit access to another user's personal memory", async () => {
    const response = await request("/v1/continuity/assemble?user_id=u2&scopes=personal", { role: "owner" });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_PRINCIPAL_MISMATCH" });
    expect(sqlStatements).toEqual([]);
  });

  it("requires authenticated personal identity instead of accepting one from a query", async () => {
    const noIdentity = await request("/v1/continuity/assemble?scopes=personal", { userId: null });
    expect(noIdentity.status).toBe(403);
    expect(await noIdentity.json()).toMatchObject({ error: "MEMORY_PRINCIPAL_REQUIRED" });
    const forgedIdentity = await request("/v1/continuity/assemble?scopes=personal&user_id=u1", { userId: null });
    expect(forgedIdentity.status).toBe(403);
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it.each(["role", "team", "org,personal,role"])("rejects unverified scope %s", async (scopes) => {
    const response = await request(`/v1/continuity/assemble?scopes=${scopes}`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_SCOPE_UNAVAILABLE" });
    expect(sqlStatements).toEqual([]);
  });

  it("rejects an arbitrary department hint even when only org scope was requested", async () => {
    const response = await request("/v1/continuity/assemble?role=FINANCE&scopes=org");
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_SCOPE_UNAVAILABLE" });
    expect(sqlStatements).toEqual([]);
  });

  it.each(["", "unknown", "org,,personal", "org,"])("rejects malformed scopes %j", async (scopes) => {
    const response = await request(`/v1/continuity/assemble?scopes=${encodeURIComponent(scopes)}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "INVALID_MEMORY_SCOPES" });
    expect(sqlStatements).toEqual([]);
  });

  it.each([null, "wrong-assertion"])("does not trust identity without the private service assertion (%s)", async (assertion) => {
    const response = await request("/v1/continuity/assemble?scopes=personal", { assertion });
    expect(response.status).toBe(401);
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("rejects historical recall for a substituted user before reaching the provider", async () => {
    const response = await request("/v1/continuity/historical-recall?q=context&user_id=u2");
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_PRINCIPAL_MISMATCH" });
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("rejects tenant-only historical recall instead of issuing a broad provider search", async () => {
    const response = await request("/v1/continuity/historical-recall?q=context", { userId: null });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_PRINCIPAL_REQUIRED" });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("rejects org historical recall until the provider has an independent visibility contract", async () => {
    const response = await request("/v1/continuity/historical-recall?q=context&scopes=org");
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_SCOPE_UNAVAILABLE" });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("rejects malformed historical scopes before provider access", async () => {
    const response = await request("/v1/continuity/historical-recall?q=context&scopes=personal,,");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "INVALID_MEMORY_SCOPES" });
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it.each(["scopes=team", "scopes=personal&role=FINANCE"])("rejects unverified historical scope or role (%s)", async (selection) => {
    const response = await request(`/v1/continuity/historical-recall?q=context&${selection}`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "MEMORY_SCOPE_UNAVAILABLE" });
    expect(sqlStatements).toEqual([]);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it.each(["", "&user_id=u1"])("uses the authenticated identity for historical recall %s (provider fixture)", async (selection) => {
    providerFetch.mockResolvedValueOnce(Response.json({
      results: [{
        chunk: "A fixture for the authenticated user's historical context",
        metadata: { authority: SUPERMEMORY_HISTORICAL_AUTHORITY, tenantId: "t1", userId: "u1" },
      }],
    }));
    const response = await request(`/v1/continuity/historical-recall?q=context${selection}`);
    expect(response.status).toBe(200);
    const result = await response.json() as SupermemoryRecallResult;
    expect(result.skipped).toBe(false);
    expect(result.hits).toHaveLength(1);
    expect(providerFetch).toHaveBeenCalledTimes(1);
    const [url, init] = providerFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.supermemory.ai/v3/search");
    expect(JSON.parse(String(init.body))).toMatchObject({
      containerTags: ["iw_spine", "tenant_t1", "user_u1"],
    });
    expect(sqlStatements).toEqual([]);
  });
});
