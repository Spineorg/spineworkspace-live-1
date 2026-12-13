/**
 * Integration (real SQL via node:sqlite) — Promotion Outbox (G-39).
 * Validates the pending → ready → sent|orphaned lifecycle: intent is durable
 * before any queue send, unconfirmed rows are audited as orphaned (never
 * silently lost), and queue failures leave rows ready for the next drain.
 *
 * Run: NODE_OPTIONS=--experimental-sqlite npx vitest run src/canonical/promotion-outbox.test.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  buildOutboxEventStatement,
  drainPromotionOutbox,
  drainBoundPromotionOutboxes,
  markOutboxReady,
  recordOutboxEvent,
} from "./promotion-outbox";
import pipeline, { writeToEntityCache } from "../index";
import { CanonicalSpineWriter } from "./canonical-writer";
import { compileTestDataSchema } from "../../../../scripts/release/test-data-schema.mjs";
import type { SpineWriteEvent } from "../memory-promoter";

let DatabaseSync: any = null;
try {
  DatabaseSync = (process as any).getBuiltinModule?.("node:sqlite")?.DatabaseSync ?? null;
} catch {
  DatabaseSync = null;
}
const maybeDescribe = DatabaseSync ? describe : describe.skip;
const databases: any[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));

// Minimal D1Database adapter backed by a real in-memory SQLite database.
function makeD1(db: any): D1Database {
  return {
    prepare(sql: string) {
      // D1 supports `?N` indexed placeholders; node:sqlite's positional
      // run(...) binding does not map onto them ("column index out of
      // range"). The generated upsert binds values in ascending index
      // order, so normalizing `?N` → `?` preserves semantics 1:1.
      const normalized = sql.replace(/\?(\d+)/g, "?");
      let params: unknown[] = [];
      const api: any = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          const r = db.prepare(normalized).run(...(params as any[]));
          return { success: true, meta: { changes: r.changes } };
        },
        async first<T>() {
          const r = db.prepare(normalized).get(...(params as any[]));
          return (r ?? null) as T | null;
        },
        async all<T>() {
          const results = db.prepare(normalized).all(...(params as any[])) as T[];
          return { results, success: true, meta: {} };
        },
      };
      return api;
    },
    // D1 batch semantics: all statements in one transaction — any failure
    // rolls the whole batch back (mirrors D1's implicit transaction).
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

function setupDb(): any {
  const db = new DatabaseSync(":memory:");
  databases.push(db);
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(compileTestDataSchema("operational").sql);
  return db;
}

const kvStub = { async put() {} } as unknown as KVNamespace;

const entityRec = {
  id: "ent-atomic-1",
  tenant_id: "t1",
  type: "note",
  source: "salesforce",
  source_id: "sf-1",
  data: { name: "Atomic note", priority: "high" },
} as const;

const outboxEvent: SpineWriteEvent = {
  event: "spine.written",
  tenant_id: "t1",
  entity_id: "ent-atomic-1",
  entity_type: "note",
  name: "Atomic note",
  source: "salesforce",
  data: { name: "Atomic note" },
  written_at: "2026-09-16T00:00:00Z",
};

function makeQueue(fail = false): { queue: Queue; sent: unknown[] } {
  const sent: unknown[] = [];
  return {
    sent,
    queue: {
      async send(body: unknown) {
        if (fail) throw new Error("queue unavailable");
        sent.push(body);
      },
    } as unknown as Queue,
  };
}

const ev: SpineWriteEvent = {
  event: "spine.written",
  tenant_id: "t1",
  entity_id: "e-1",
  entity_type: "account",
  name: "Acme",
  source: "salesforce",
  data: { arr: 50000 },
  written_at: "2026-09-16T00:00:00Z",
};

maybeDescribe("promotion outbox (G-39)", () => {
  let db: any;
  beforeEach(() => {
    db = setupDb();
  });

  it("persists intent as pending before any queue send", async () => {
    const d1 = makeD1(db);
    const id = await recordOutboxEvent(d1, ev);
    const row = db
      .prepare(`SELECT status, payload FROM pipeline_outbox_events WHERE id = ?`)
      .get(id);
    expect(row.status).toBe("pending");
    expect(JSON.parse(row.payload).entity_id).toBe("e-1");
  });

  it("drains ready rows to sent; pending rows are never sent", async () => {
    const d1 = makeD1(db);
    const { queue, sent } = makeQueue();
    const confirmed = await recordOutboxEvent(d1, ev);
    const unconfirmed = await recordOutboxEvent(d1, { ...ev, entity_id: "e-2" });
    await markOutboxReady(d1, confirmed);

    const r = await drainPromotionOutbox(d1, queue);
    expect(r.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect((sent[0] as SpineWriteEvent).entity_id).toBe("e-1");
    expect(
      db.prepare(`SELECT status FROM pipeline_outbox_events WHERE id = ?`).get(confirmed).status
    ).toBe("sent");
    // e-2 stayed pending (fresh — within the confirm window), never sent
    expect(
      db.prepare(`SELECT status FROM pipeline_outbox_events WHERE id = ?`).get(unconfirmed).status
    ).toBe("pending");
  });

  it("a queue failure leaves the row ready with attempts+1 — not lost", async () => {
    const d1 = makeD1(db);
    const { queue, sent } = makeQueue(true);
    const id = await recordOutboxEvent(d1, ev);
    await markOutboxReady(d1, id);

    const r = await drainPromotionOutbox(d1, queue);
    expect(r.failed).toBe(1);
    expect(sent).toHaveLength(0);
    const row = db
      .prepare(`SELECT status, attempts, last_error FROM pipeline_outbox_events WHERE id = ?`)
      .get(id);
    expect(row.status).toBe("ready");
    expect(row.attempts).toBe(1);
    expect(row.last_error).toContain("queue unavailable");

    // next drain (healthy queue) delivers it
    const ok = makeQueue();
    const r2 = await drainPromotionOutbox(d1, ok.queue);
    expect(r2.sent).toBe(1);
    expect(ok.sent).toHaveLength(1);
  });

  it("stale pending rows are orphaned — audited loss, never sent", async () => {
    const d1 = makeD1(db);
    const { queue, sent } = makeQueue();
    const id = await recordOutboxEvent(d1, ev);
    db.prepare(`UPDATE pipeline_outbox_events SET created_at = ? WHERE id = ?`).run(
      new Date(Date.now() - 300_000).toISOString(),
      id
    );

    const r = await drainPromotionOutbox(d1, queue);
    expect(r.orphaned).toBe(1);
    expect(sent).toHaveLength(0);
    const row = db
      .prepare(`SELECT status, last_error FROM pipeline_outbox_events WHERE id = ?`)
      .get(id);
    expect(row.status).toBe("orphaned");
    expect(row.last_error).toBe("canonical_write_unconfirmed");
  });

  it("tenant-scoped drainage cannot orphan or send another tenant's events", async () => {
    const d1 = makeD1(db);
    const stale = await recordOutboxEvent(d1, { ...ev, tenant_id: "t2" });
    const ready = await recordOutboxEvent(d1, { ...ev, tenant_id: "t2", entity_id: "ready" });
    await markOutboxReady(d1, ready);
    db.prepare("UPDATE pipeline_outbox_events SET created_at = ? WHERE id = ?").run(
      new Date(0).toISOString(),
      stale
    );
    const { queue, sent } = makeQueue();
    expect(
      await drainBoundPromotionOutboxes({ CACHE_DB: d1, MEMORY_PROMOTE: queue }, { tenantId: "t1" })
    ).toMatchObject({ sent: 0, orphaned: 0 });
    expect(
      db.prepare("SELECT status FROM pipeline_outbox_events WHERE id = ?").get(stale).status
    ).toBe("pending");
    expect(sent).toHaveLength(0);
    expect(
      await drainBoundPromotionOutboxes({ CACHE_DB: d1, MEMORY_PROMOTE: queue })
    ).toMatchObject({ sent: 1, orphaned: 1 });
  });

  it("a failed delivery is attempted once when both bindings alias the same database", async () => {
    const d1 = makeD1(db);
    const id = await recordOutboxEvent(d1, ev);
    await markOutboxReady(d1, id);
    expect(
      await drainBoundPromotionOutboxes({
        CACHE_DB: d1,
        CANONICAL_SPINE_DB: d1,
        MEMORY_PROMOTE: makeQueue(true).queue,
      })
    ).toMatchObject({ failed: 1 });
    expect(
      db.prepare("SELECT attempts FROM pipeline_outbox_events WHERE id=?").get(id).attempts
    ).toBe(1);
  });

  it("canonical writer persists a sendable event in the separate canonical schema", async () => {
    const canonical = new DatabaseSync(":memory:");
    databases.push(canonical);
    canonical.exec(compileTestDataSchema("canonical").sql);
    const canonicalD1 = makeD1(canonical);
    const neon = Object.assign(async () => [], {
      transaction: async (queries: Promise<unknown>[]) => Promise.all(queries),
    });
    const writer = new CanonicalSpineWriter(neon as never, canonicalD1 as never);
    const written = await writer.write(
      {
        id: "account-source",
        tenant_id: "t1",
        type: "account",
        source_tool: "hubspot",
        source_id: "crm-1",
        data: { name: "Synthetic Account", arr: 10 },
      },
      { create_relationships: false }
    );
    expect(written).toMatchObject({ success: true, d1_written: true });
    expect(canonical.prepare("SELECT name FROM spine_entities").get().name).toBe(
      "Synthetic Account"
    );
    const { queue, sent } = makeQueue();
    // A broken operational store cannot prevent canonical recovery.
    db.exec("DROP TABLE pipeline_outbox_events");
    expect(
      await drainBoundPromotionOutboxes({
        CACHE_DB: makeD1(db),
        CANONICAL_SPINE_DB: canonicalD1,
        MEMORY_PROMOTE: queue,
      })
    ).toMatchObject({ sent: 1, database_failures: ["cache"] });
    expect(sent).toHaveLength(1);
    expect(canonical.prepare("SELECT status FROM pipeline_outbox_events").get().status).toBe(
      "sent"
    );
  });

  it("scheduled recovery drains a canonical-only binding", async () => {
    const d1 = makeD1(db);
    const id = await recordOutboxEvent(d1, ev);
    await markOutboxReady(d1, id);
    const { queue, sent } = makeQueue();
    await pipeline.scheduled(
      {} as ScheduledEvent,
      { CANONICAL_SPINE_DB: d1, MEMORY_PROMOTE: queue } as never
    );
    expect(sent).toHaveLength(1);
  });

  it("a scheduled run with nothing to drain and no database failures succeeds", async () => {
    const canonical = new DatabaseSync(":memory:");
    databases.push(canonical);
    canonical.exec(compileTestDataSchema("canonical").sql);
    await expect(
      pipeline.scheduled({} as ScheduledEvent, {
        CACHE_DB: makeD1(db),
        CANONICAL_SPINE_DB: makeD1(canonical),
        MEMORY_PROMOTE: makeQueue().queue,
      } as never)
    ).resolves.toBeUndefined();
  });

  it("a scheduled run fails visibly when the canonical drain hits a missing table", async () => {
    // Production state: migration 100 never reached the canonical-spine D1.
    const canonical = new DatabaseSync(":memory:");
    databases.push(canonical);
    canonical.exec(compileTestDataSchema("canonical").sql);
    canonical.exec("DROP TABLE pipeline_outbox_events");
    expect(() => canonical.prepare("SELECT id FROM pipeline_outbox_events")).toThrow(
      /no such table/
    );
    const cache = makeD1(db);
    await markOutboxReady(cache, await recordOutboxEvent(cache, ev));
    const { queue, sent } = makeQueue();
    // Secrets Store-shaped binding resolving to no URL: shows the later
    // (Neon) drains still got their turn before the run failed.
    const databaseUrl = { get: vi.fn(async () => undefined) };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        pipeline.scheduled({} as ScheduledEvent, {
          CACHE_DB: cache,
          CANONICAL_SPINE_DB: makeD1(canonical),
          MEMORY_PROMOTE: queue,
          DATABASE_URL: databaseUrl,
        } as never)
      ).rejects.toThrow("promotion outbox drain failed for 1 database(s): canonical");
      expect(sent).toHaveLength(1);
      expect(databaseUrl.get).toHaveBeenCalled();
      const logged = errors.mock.calls.flatMap(([line]) => {
        try {
          return [JSON.parse(String(line))];
        } catch {
          return [];
        }
      });
      expect(logged).toContainEqual(
        expect.objectContaining({
          event: "outbox_drain_failed",
          database_failures: ["canonical"],
          count: 1,
        })
      );
      // Same outcome when the canonical database is the only one bound.
      await expect(
        pipeline.scheduled(
          {} as ScheduledEvent,
          { CANONICAL_SPINE_DB: makeD1(canonical), MEMORY_PROMOTE: queue } as never
        )
      ).rejects.toThrow("promotion outbox drain failed for 1 database(s): canonical");
    } finally {
      errors.mockRestore();
    }
  });

  it("actual account cache writes fit the provisioned domain schema", async () => {
    await writeToEntityCache(makeD1(db), kvStub, {
      ...entityRec,
      id: "account-a",
      type: "account",
      data: { name: "Synthetic Account", arr: 1000 },
    } as never);
    expect(
      db.prepare("SELECT tenant_id, name FROM grow_data WHERE id='account-a'").get()
    ).toMatchObject({ tenant_id: "t1", name: "Synthetic Account" });
  });
});

maybeDescribe("atomic entity write + outbox intent (G-39 seam)", () => {
  let db: any;
  beforeEach(() => {
    db = setupDb();
  });

  it("batch success: entity and pending intent persist together", async () => {
    const d1 = makeD1(db);
    const built = buildOutboxEventStatement(d1, outboxEvent);
    await writeToEntityCache(d1, kvStub, entityRec as any, [built.statement]);

    const entity = db.prepare(`SELECT id, type FROM cross_data WHERE id = ?`).get("ent-atomic-1");
    expect(entity).toBeTruthy();
    const outbox = db
      .prepare(`SELECT status, payload FROM pipeline_outbox_events WHERE id = ?`)
      .get(built.id);
    expect(outbox.status).toBe("pending");
    expect(JSON.parse(outbox.payload).entity_id).toBe("ent-atomic-1");

    // canonical confirmation → ready → drainable
    await markOutboxReady(d1, built.id);
    const { queue, sent } = makeQueue();
    const r = await drainPromotionOutbox(d1, queue);
    expect(r.sent).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("outbox insert failure rolls back the entity mutation — nothing persists", async () => {
    const d1 = makeD1(db);
    // Force the outbox insert to fail: drop the payload column.
    db.exec(`ALTER TABLE pipeline_outbox_events DROP COLUMN payload`);
    const built = buildOutboxEventStatement(d1, outboxEvent);

    await expect(
      writeToEntityCache(d1, kvStub, entityRec as any, [built.statement])
    ).rejects.toThrow();

    // The entity mutation must NOT exist — under the old implementation the
    // entity would have committed before the intent insert was attempted.
    const entities = db.prepare(`SELECT COUNT(*) AS n FROM cross_data`).get();
    expect(entities.n).toBe(0);
  });

  it("entity write failure creates no outbox row — symmetric atomicity", async () => {
    const d1 = makeD1(db);
    // Force the entity insert to fail: drop a column the writer targets.
    db.exec(`ALTER TABLE cross_data DROP COLUMN confidence`);
    const built = buildOutboxEventStatement(d1, outboxEvent);

    await expect(
      writeToEntityCache(d1, kvStub, entityRec as any, [built.statement])
    ).rejects.toThrow();

    const outboxRows = db.prepare(`SELECT COUNT(*) AS n FROM pipeline_outbox_events`).get();
    expect(outboxRows.n).toBe(0);
  });
});
