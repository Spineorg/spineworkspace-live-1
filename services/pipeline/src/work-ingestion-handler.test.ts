/**
 * Pipeline handler → Work promotion wiring (G-20)
 *
 * Proves the PRODUCTION path: a `work`-typed record POSTed to the pipeline's
 * spine-write endpoint is promoted to a FIRST-CLASS spine.work_records row via
 * ingestWork (not the generic spine_entities store), and a non-work record on
 * the same request still flows through the generic CanonicalSpineWriter. This
 * closes the review gap where ingestWork had no caller in index.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWorkRetryDatabase } from "./canonical/work-retry-test-fixtures";

// ── Mocks: stub the sub-services the consolidator imports ───────────────────
const { normalizerFetch, normalizerQueue, spineFetch } = vi.hoisted(() => ({
  normalizerFetch: vi.fn(() => new Response("normalizer ok")),
  normalizerQueue: vi.fn(() => Promise.resolve()),
  spineFetch: vi.fn(() => new Response("spine ok")),
}));

vi.mock("./normalizer/index", () => ({
  default: { fetch: normalizerFetch, queue: normalizerQueue },
}));

vi.mock("./spine/index", () => ({
  default: { fetch: spineFetch },
  getSpineTarget: vi.fn(() => null),
  resolveEntityType: vi.fn((value: string) => value),
  getMatchingTypesForQuery: vi.fn(() => []),
  getDomainForType: vi.fn(() => "general"),
  extractTypedFields: vi.fn(() => ({})),
}));

// ── Mock the Neon client: capture every SQL statement ───────────────────────
const sqlCalls: string[] = [];
let workFence = { write_revision: 0, write_intent_id: null as string | null };
const retryFixtures: ReturnType<typeof createWorkRetryDatabase>[] = [];
vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const handler = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?").replace(/\s+/g, " ").trim();
      sqlCalls.push(sql);
      if (sql.includes("INSERT INTO spine.work_records") || sql.includes("INSERT INTO spine.decision_records")) {
        workFence = {
          write_revision: Number(values.at(-2)),
          write_intent_id: values.at(-1) as string | null,
        };
      }
      // Lookup signal_id from kpi_signal_links by work_id
      if (/SELECT signal_id FROM spine\.kpi_signal_links/i.test(sql)) {
        const workId = values[1];
        if (workId && workId !== "unknown-work") {
          return Promise.resolve([{ signal_id: `sig-for-${workId}` }] as any[]);
        }
        return Promise.resolve([] as any[]);
      }
      // Query signal_records for entity reference to notify SIGNAL_QUEUE
      if (/SELECT entity_id, entity_type FROM spine\.signal_records/i.test(sql)) {
        return Promise.resolve([{ entity_id: "acct-test", entity_type: "account" }] as any[]);
      }
      // Readback verification (durable Work recovery): confirm the row exists.
      if (/SELECT \w+_id, write_revision, write_intent_id FROM spine\.\w+_records/i.test(sql)) {
        return Promise.resolve([{ work_id: String(values[0] ?? "row"), ...workFence }] as any[]);
      }
      return Promise.resolve([] as any[]);
    };
    return handler as any;
  },
}));

// mapping-resolver-loader queries the mapping plane; with our mocked neon that
// returns [] it resolves to undefined (legacy path) — exactly the fallback.

import pipeline from "./index";

const ctx: ExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;

function makeEnv(overrides: Record<string, unknown> = {}) {
  const retry = createWorkRetryDatabase();
  retryFixtures.push(retry);
  return {
    DATABASE_URL: "postgres://mock",
    // Exercise Work intent SQL on actual migrations; unrelated cache tables
    // retain this handler suite's original non-persistent fixture behavior.
    CACHE_DB: {
      ...retry.d1,
      prepare(sql: string) {
        if (sql.includes("pipeline_work_")) return retry.d1.prepare(sql);
        const stub = {
          bind(..._values: unknown[]) {
            return stub;
          },
          run: async () => ({}),
          first: async () => null,
          all: async () => ({ results: [] }),
        };
        return stub;
      },
    },
    CACHE: { put: async () => undefined },
    CANONICAL_SPINE_DB: undefined,
    ...overrides,
  } as any;
}

describe("Pipeline handler: Work promotion (G-20)", () => {
  afterEach(() => {
    for (const fixture of retryFixtures.splice(0)) fixture.database.close();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    sqlCalls.length = 0;
  });

  it("promotes a work-typed record to first-class spine.work_records via the handler", async () => {
    // POST /v1/spine/entities → the generic spine-write loop; per-record
    // entity_type drives promotion. (/v1/spine/work itself is the canonical
    // single-Work route taking a { work } body — not the bulk path.)
    const req = new Request("http://pipeline/v1/spine/entities", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "test",
      },
      body: JSON.stringify({
        tenant_id: "tenant-1",
        entities: [
          {
            id: "work-123",
            entity_type: "work",
            source: "signal-engine",
            source_id: "work-123",
            data: {
              work_id: "work-123",
              work_type: "renewal_intervention",
              title: "Acme Renewal",
              objective: "Ensure renewal",
              owner_id: "user-cs-lead",
              current_holder: "cs-twin",
              resolves_signal_id: "sig-renewal-acme",
            },
          },
        ],
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);

    // The work record must be written to spine.work_records (first-class),
    // NOT to the generic spine_entities store.
    expect(sqlCalls.some((q) => q.includes("spine.work_records"))).toBe(true);
    expect(sqlCalls.some((q) => q.includes("INSERT INTO spine_entities"))).toBe(false);

    // Because the work resolves a signal, the KPI → Signal → Work chain link
    // is advanced to 'work_created'.
    expect(
      sqlCalls.some((q) => q.includes("kpi_signal_links") && q.includes("'work_created'"))
    ).toBe(true);
  });

  it("routes a non-work record through the generic canonical writer (spine_entities)", async () => {
    const req = new Request("http://pipeline/v1/spine/entities", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "test",
      },
      body: JSON.stringify({
        tenant_id: "tenant-1",
        entities: [
          {
            id: "acct-1",
            entity_type: "account",
            source: "salesforce",
            source_id: "acct-1",
            data: { name: "Acme Corporation" },
          },
        ],
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);

    // Generic entity path hits spine_entities and does NOT create a work record.
    expect(sqlCalls.some((q) => q.includes("spine_entities"))).toBe(true);
    expect(sqlCalls.some((q) => q.includes("spine.work_records"))).toBe(false);
  });

  it("POST /v1/spine/work upserts first-class spine.work_records (Workbench BFF contract)", async () => {
    const req = new Request("http://pipeline/v1/spine/work", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        work: {
          work_id: "work-bff-canonical-post",
          tenant_id: "ignored-header-wins",
          work_type: "task",
          title: "Pipeline POST /v1/spine/work probe",
          objective: "Prove canonical Work route used by apps/web BFF",
          owner_id: "user-cs-lead",
          initiator: "vitest",
          current_holder: "user-cs-lead",
          status: "ready",
        },
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success?: boolean; work_id?: string };
    expect(body.success).toBe(true);
    expect(body.work_id).toBeTruthy();
    expect(sqlCalls.some((q) => q.includes("spine.work_records"))).toBe(true);
  });

  it("POST /api/v1/pipeline/v1/spine/work (Gateway path) hits canonical Work route", async () => {
    const req = new Request("http://pipeline/api/v1/pipeline/v1/spine/work", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        work: {
          work_id: "work-gateway-prefix-probe",
          work_type: "task",
          title: "Gateway prefix normalization",
          objective: "BFF path",
          owner_id: "user-cs-lead",
          initiator: "vitest",
          current_holder: "user-cs-lead",
          status: "ready",
        },
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);
    expect(sqlCalls.some((q) => q.includes("spine.work_records"))).toBe(true);
  });

  it("POST /v1/spine/work rejects missing x-tenant-id (tenant boundary guard)", async () => {
    const req = new Request("http://pipeline/v1/spine/work", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        work: { work_id: "w1", work_type: "task", title: "t" },
      }),
    });
    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(401);
  });

  it("POST /v1/spine/decision writes spine.decision_records via DecisionCanonicalWriter with tenant isolation", async () => {
    const req = new Request("http://pipeline/api/v1/pipeline/v1/spine/decision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        decision_id: "gdc_canonical_001",
        tenant_id: "spoofed-tenant",
        title: "governance_decision",
        question: "xpl_001",
        decision: "approved",
        rationale: "human_approval",
        decided_by: "user-1",
        authority_basis: "policy-v1",
        decided_at: "2026-11-24T00:00:00.000Z",
        status: "approved",
        metadata: { planHash: "hash-1" },
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success?: boolean;
      record_type?: string;
      decision_id?: string;
    };
    expect(body.success).toBe(true);
    expect(body.record_type).toBe("decision");
    expect(body.decision_id).toBe("gdc_canonical_001");
    expect(sqlCalls.some((q) => q.includes("INSERT INTO spine.decision_records"))).toBe(true);
    expect(sqlCalls.some((q) => q.includes("write_revision"))).toBe(true);
  });

  it("POST /v1/spine/decision rejects missing x-tenant-id", async () => {
    const req = new Request("http://pipeline/v1/spine/decision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        decision_id: "gdc_missing_tenant",
        decision: "approved",
      }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(401);
  });
});

describe("Pipeline handler: Work verification & closed-loop reconciliation (FEAT-004 / INV-38-10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sqlCalls.length = 0;
  });

  it("POST /v1/spine/work/verify marks kpi_signal_links as verified and enqueues kpi_evaluation_requested", async () => {
    const queueSend = vi.fn(async () => {});
    const env = makeEnv({
      SIGNAL_QUEUE: { send: queueSend },
    });

    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        source_signal_id: "sig-renewal-risk-001",
      }),
    });

    const res = await pipeline.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      source_signal_id: string;
      chain_state: string;
    };
    expect(body.success).toBe(true);
    expect(body.source_signal_id).toBe("sig-renewal-risk-001");
    expect(body.chain_state).toBe("verified");

    // SQL verification: kpi_signal_links updated to 'verified'
    expect(
      sqlCalls.some((q) => q.includes("kpi_signal_links") && q.includes("chain_state = 'verified'"))
    ).toBe(true);

    // Reconciliation refreshes both KPIs and goals for the verified account.
    expect(queueSend).toHaveBeenCalledTimes(2);
    expect(queueSend).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: "kpi_evaluation_requested",
        tenantId: "tenant-1",
        trigger: "reconciliation_completed",
        correlationId: "reconcile:sig-renewal-risk-001",
      })
    );
    expect(queueSend).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: "goal_remeasurement_requested",
        tenantId: "tenant-1",
        reason: "reconciliation",
      })
    );
  });

  it("POST /api/v1/pipeline/v1/spine/work/verify (Gateway path) normalizes and verifies chain", async () => {
    const queueSend = vi.fn(async () => {});
    const env = makeEnv({
      SIGNAL_QUEUE: { send: queueSend },
    });

    const req = new Request("http://pipeline/api/v1/pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        source_signal_id: "sig-gw-normalized-001",
      }),
    });

    const res = await pipeline.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      source_signal_id: string;
      chain_state: string;
    };
    expect(body.success).toBe(true);
    expect(body.source_signal_id).toBe("sig-gw-normalized-001");
    expect(body.chain_state).toBe("verified");
    expect(
      sqlCalls.some((q) => q.includes("kpi_signal_links") && q.includes("chain_state = 'verified'"))
    ).toBe(true);
  });

  it("POST /v1/spine/work/verify resolves signal_id from work_id when source_signal_id is missing", async () => {
    const queueSend = vi.fn(async () => {});
    const env = makeEnv({
      SIGNAL_QUEUE: { send: queueSend },
    });

    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({
        work_id: "work-resolves-signal-abc",
        receipt_hash: "rcpt-sha256-mock",
      }),
    });

    const res = await pipeline.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      source_signal_id: string;
      work_id?: string;
      chain_state: string;
    };
    expect(body.success).toBe(true);
    expect(body.source_signal_id).toBe("sig-for-work-resolves-signal-abc");
    expect(body.work_id).toBe("work-resolves-signal-abc");
    expect(body.chain_state).toBe("verified");

    // SQL query to kpi_signal_links was made
    expect(sqlCalls.some((q) => q.includes("SELECT signal_id FROM spine.kpi_signal_links"))).toBe(
      true
    );

    // Queue was notified with resolved signal_id
    expect(queueSend).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: "reconciliation_completed",
        correlationId: "reconcile:sig-for-work-resolves-signal-abc",
      })
    );
  });

  it("POST /v1/spine/work/verify rejects unauthenticated requests without cf-worker header with 401", async () => {
    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
      },
      body: JSON.stringify({ source_signal_id: "sig-1" }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Unauthorized");
  });

  it("POST /v1/spine/work/verify rejects missing x-tenant-id with 401 (strict tenant boundary guard)", async () => {
    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({ source_signal_id: "sig-1" }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Missing x-tenant-id header");
  });

  it("POST /v1/spine/work/verify returns 503 when DATABASE_URL is not configured", async () => {
    const env = makeEnv({ DATABASE_URL: undefined });
    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({ source_signal_id: "sig-1" }),
    });

    const res = await pipeline.fetch(req, env, ctx);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("DATABASE_URL");
  });

  it("POST /v1/spine/work/verify rejects when neither source_signal_id nor valid work_id is provided", async () => {
    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({}),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("source_signal_id or valid work_id required");
  });

  it("POST /v1/spine/work/verify rejects when work_id does not link to any signal", async () => {
    const req = new Request("http://pipeline/v1/spine/work/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-1",
        "cf-worker": "spineworkspace-gateway",
      },
      body: JSON.stringify({ work_id: "unknown-work" }),
    });

    const res = await pipeline.fetch(req, makeEnv(), ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("source_signal_id or valid work_id required");
  });
});
