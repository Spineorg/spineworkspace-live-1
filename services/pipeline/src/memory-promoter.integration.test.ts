/**
 * Integration (real SQL via node:sqlite) — Memory Promotion Engine.
 * Validates Property 5 (promotion writes Memory + audit with lineage) and
 * R6.5 (repeated observation strengthens, not duplicates) against real SQLite.
 *
 * Run: NODE_OPTIONS=--experimental-sqlite npx vitest run src/memory-promoter.integration.test.ts
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  promote,
  translatePromotionMessage,
  type ExecutionMemoryEvent,
  type SpineWriteEvent,
} from "./memory-promoter";

let DatabaseSync: any = null;
try {
  DatabaseSync = (process as any).getBuiltinModule?.("node:sqlite")?.DatabaseSync ?? null;
} catch {
  DatabaseSync = null;
}
// Skip gracefully when node:sqlite is unavailable (run with NODE_OPTIONS=--experimental-sqlite).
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
          db.prepare(sql).run(...(params as any[]));
          return { success: true, meta: {} };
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
  } as unknown as D1Database;
}

function setupDb(): any {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE tenant_spine_config (
      tenant_id TEXT PRIMARY KEY,
      memory_categories TEXT,
      governance_defaults TEXT
    );
    CREATE TABLE org_memory (
      id TEXT PRIMARY KEY, tenant_id TEXT, topic TEXT, category TEXT, content TEXT,
      source_session_id TEXT, governance_state TEXT, confidence REAL, embedding TEXT,
      metadata TEXT, created_at TEXT, updated_at TEXT, related_entity_ids TEXT,
      related_departments TEXT, access_scope TEXT, lineage_ref TEXT, tier TEXT,
      requested_by TEXT, requested_at TEXT, request_source TEXT, request_reason TEXT
    );
    CREATE TABLE memory_promotion_audit (
      id TEXT PRIMARY KEY, tenant_id TEXT, entity_id TEXT, signals TEXT, score REAL,
      category TEXT, promoted INTEGER, governance_state TEXT, rationale TEXT,
      decided_by TEXT, created_at TEXT
    );
  `);
  db.prepare(
    `INSERT INTO tenant_spine_config (tenant_id, memory_categories, governance_defaults) VALUES (?, ?, ?)`
  ).run(
    "t1",
    JSON.stringify(["account_context", "decision", "risk", "strategic_context"]),
    JSON.stringify({ autoPromote: true, requiresApproval: ["risk", "decision"] })
  );
  return db;
}

const strategicEvent: SpineWriteEvent = {
  tenant_id: "t1",
  entity_id: "acct-1",
  entity_type: "account",
  domain: "decide",
  name: "Acme Corp",
  source: "hubspot",
  data: { arr: 90000, status: "active" },
};

maybeDescribe("promote() — real SQL integration", () => {
  let db: any;
  beforeEach(() => {
    db = setupDb();
  });

  it("promotes a strategic entity into org_memory with lineage + audit (Property 5)", async () => {
    const approved = await promote(strategicEvent, { CACHE_DB: makeD1(db) });

    const mem = db.prepare("SELECT * FROM org_memory WHERE tenant_id = 't1'").all() as any[];
    expect(mem).toHaveLength(1);
    expect(mem[0].lineage_ref).toBe("acct-1"); // lineage back to source Spine entity

    const audit = db
      .prepare("SELECT * FROM memory_promotion_audit WHERE entity_id = 'acct-1'")
      .all() as any[];
    expect(audit).toHaveLength(1);
    expect(audit[0].promoted).toBe(1);
    // strategic account is approved (autoPromote true, category not sensitive)
    expect(typeof approved).toBe("boolean");
  });

  it("repeated observation strengthens existing memory, not duplicate (R6.5)", async () => {
    await promote(strategicEvent, { CACHE_DB: makeD1(db) });
    await promote(strategicEvent, { CACHE_DB: makeD1(db) });

    const mem = db.prepare("SELECT * FROM org_memory WHERE lineage_ref = 'acct-1'").all() as any[];
    expect(mem).toHaveLength(1); // deduped by lineage_ref
    expect(mem[0].confidence).toBeGreaterThan(0.6); // confidence strengthened
  });

  it("does NOT promote a low-signal entity but still audits the decision", async () => {
    await promote(
      { tenant_id: "t1", entity_id: "task-9", entity_type: "task", data: { status: "open" } },
      { CACHE_DB: makeD1(db) }
    );
    const mem = db.prepare("SELECT * FROM org_memory").all() as any[];
    expect(mem).toHaveLength(0);
    const audit = db
      .prepare("SELECT promoted FROM memory_promotion_audit WHERE entity_id = 'task-9'")
      .get() as any;
    expect(audit.promoted).toBe(0);
  });

  it("routes a risk exception to staging (governance gate)", async () => {
    await promote(
      { tenant_id: "t1", entity_id: "tic-1", entity_type: "ticket", data: { status: "at_risk" } },
      { CACHE_DB: makeD1(db) }
    );
    const mem = db
      .prepare("SELECT governance_state, category FROM org_memory WHERE lineage_ref='tic-1'")
      .get() as any;
    expect(mem.category).toBe("risk");
    expect(mem.governance_state).toBe("staging");
  });

  it("G-41: staged candidates carry requester provenance for separation of duties", async () => {
    await promote(
      {
        tenant_id: "t1",
        entity_id: "tic-7",
        entity_type: "ticket",
        source: "support",
        data: { status: "at_risk", requested_by: "agent:triage-bot" },
        written_at: "2026-09-16T01:00:00Z",
      },
      { CACHE_DB: makeD1(db) }
    );
    const mem = db
      .prepare(
        "SELECT requested_by, requested_at, request_source, request_reason FROM org_memory WHERE lineage_ref='tic-7'"
      )
      .get() as any;
    expect(mem.requested_by).toBe("agent:triage-bot"); // explicit originator wins
    expect(mem.requested_at).toBe("2026-09-16T01:00:00Z"); // source-event time
    expect(mem.request_source).toBe("spine.written");
    expect(mem.request_reason).toBeTruthy(); // the promotion rationale
  });

  it("G-42: an execution_memory event promotes to a staging org_memory candidate", async () => {
    const outcome: ExecutionMemoryEvent = {
      type: "execution_memory",
      proposal_id: "prop-42",
      handoff_id: "h-42",
      outcome_status: "verified",
      evidence: { summary: "Renewal review plan delivered" },
      tenant_id: "t1",
      emitted_at: "2026-09-16T00:00:00Z",
    };
    const event = translatePromotionMessage(outcome);
    expect(event).not.toBeNull();
    await promote(event!, { CACHE_DB: makeD1(db) });

    const mem = db
      .prepare("SELECT governance_state, lineage_ref FROM org_memory WHERE lineage_ref='prop-42'")
      .get() as any;
    expect(mem).toBeTruthy();
    expect(mem.governance_state).toBe("staging"); // AI-origin — never auto-approves
  });

  it("forces staging for unconfigured tenants — defaults never auto-approve", async () => {
    await promote({ ...strategicEvent, tenant_id: "t-unknown" }, { CACHE_DB: makeD1(db) });
    const mem = db
      .prepare("SELECT governance_state FROM org_memory WHERE lineage_ref='acct-1'")
      .get() as any;
    expect(mem).toBeTruthy();
    expect(mem.governance_state).toBe("staging");
  });

  it("preserves approved content on repeat — confidence strengthens, text stands", async () => {
    await promote(strategicEvent, { CACHE_DB: makeD1(db) });
    const before = db
      .prepare("SELECT content, governance_state FROM org_memory WHERE lineage_ref='acct-1'")
      .get() as any;
    expect(before.governance_state).toBe("approved");
    await promote(
      { ...strategicEvent, data: { arr: 120000, status: "active" } },
      { CACHE_DB: makeD1(db) }
    );
    const after = db
      .prepare("SELECT content, confidence, governance_state FROM org_memory WHERE lineage_ref='acct-1'")
      .get() as any;
    expect(after.governance_state).toBe("approved");
    expect(after.content).toBe(before.content);
    expect(after.confidence).toBeGreaterThan(0.6);
  });
});
