/**
 * ContinuityObjectStore persistence + G-10 grounding fields.
 *
 * These tests run the store against an in-memory FAKE `CouchDbClient` — there
 * is no live CouchDB in the sandbox, and the store is designed to be usable
 * behind an injected client. They assert:
 *  - a continuity object persists and reads back through the store;
 *  - the optional grounding fields (businessContextRef + groundingState) survive
 *    the round-trip, additively, without disturbing the existing model;
 *  - a re-assessed grounding state can be stamped onto a stored item (the
 *    persistence half of invalidation — the pure decision lives in spine-schema).
 */

import { describe, expect, it } from "vitest";

import { CouchDbClient } from "./client.js";
import { ContinuityObjectStore, type CreateObjectInput } from "./continuity-objects.js";
import { buildDbName } from "./namespaces.js";
import type {
  BusinessContextRef,
  ContinuityObject,
  CouchDbResponse,
  GroundingState,
} from "./types.js";

/**
 * Minimal in-memory fake standing in for `CouchDbClient`. Implements only the
 * surface the store touches (ensureDatabase, createIndex, putDoc, getDoc,
 * findDocs, deleteDoc). Docs are keyed by db name + `_id`.
 */
class FakeCouchDbClient {
  private dbs = new Map<string, Map<string, ContinuityObject & { _rev: string }>>();
  private revCounter = 0;

  private db(name: string) {
    let db = this.dbs.get(name);
    if (!db) {
      db = new Map();
      this.dbs.set(name, db);
    }
    return db;
  }

  async ensureDatabase(dbName: string): Promise<void> {
    this.db(dbName);
  }

  async createIndex(): Promise<void> {
    // Indexes are a no-op for the in-memory fake.
  }

  async putDoc<T extends { _id: string; _rev?: string }>(
    dbName: string,
    doc: T
  ): Promise<CouchDbResponse> {
    const db = this.db(dbName);
    this.revCounter += 1;
    const rev = `${this.revCounter}-fake`;
    db.set(doc._id, { ...(doc as unknown as ContinuityObject), _rev: rev });
    return { ok: true, id: doc._id, rev };
  }

  async getDoc<T>(dbName: string, docId: string): Promise<T | null> {
    const found = this.db(dbName).get(docId);
    return (found ? ({ ...found } as unknown as T) : null) as T | null;
  }

  async findDocs<T>(dbName: string, selector: Record<string, unknown>): Promise<{ docs: T[] }> {
    const all = [...this.db(dbName).values()];
    const docs = all.filter((d) =>
      Object.entries(selector).every(([k, v]) => (d as unknown as Record<string, unknown>)[k] === v)
    );
    return { docs: docs as unknown as T[] };
  }

  async deleteDoc(dbName: string, docId: string): Promise<void> {
    this.db(dbName).delete(docId);
  }
}

function makeStore(): { store: ContinuityObjectStore; fake: FakeCouchDbClient } {
  const fake = new FakeCouchDbClient();
  // The store depends only on the CouchDbClient surface; inject the fake.
  const store = new ContinuityObjectStore(fake as unknown as CouchDbClient);
  return { store, fake };
}

const AGENT = "twin-csm";

const FORMED_AGAINST: BusinessContextRef = {
  objectiveId: "obj_growth",
  goalId: "goal_expand_emea",
  kpiRefs: ["kpi_arr"],
  contextSnapshotId: "ctx_snap_100",
  contextVersion: 5,
  formedAgainstAt: "2026-09-08T10:00:00Z",
};

const FRESH_STATE: GroundingState = {
  freshness: "live",
  chainComplete: true,
  stale: false,
};

const baseInput = (overrides: Partial<CreateObjectInput> = {}): CreateObjectInput => ({
  type: "organizational-synthesis",
  domain: "revenue",
  content: { theme: "EMEA expansion" },
  userId: "user-1",
  scope: "ai",
  agentId: AGENT,
  ...overrides,
});

describe("ContinuityObjectStore with a fake CouchDbClient", () => {
  it("persists a continuity object and reads it back", async () => {
    const { store } = makeStore();
    const { id } = await store.create(baseInput());

    const read = await store.read("ai", AGENT, id);
    expect(read).not.toBeNull();
    expect(read?.type).toBe("organizational-synthesis");
    expect(read?.scope).toBe("ai");
    expect(read?.agentId).toBe(AGENT);
    expect(read?.domain).toBe("revenue");
  });

  it("writes to the AI participant's own namespace database", async () => {
    const { store, fake } = makeStore();
    const { id } = await store.create(baseInput());
    // The doc lands in iw_mem_ai_{agentId}, not the human's namespace.
    const direct = await fake.getDoc<ContinuityObject>(buildDbName("ai", AGENT), id);
    expect(direct?._id).toBe(id);
  });

  it("round-trips the optional grounding fields (additive, no loss)", async () => {
    const { store } = makeStore();
    const { id } = await store.create(
      baseInput({ businessContextRef: FORMED_AGAINST, groundingState: FRESH_STATE })
    );

    const read = await store.read("ai", AGENT, id);
    expect(read?.businessContextRef).toEqual(FORMED_AGAINST);
    expect(read?.groundingState).toEqual(FRESH_STATE);
  });

  it("omits grounding fields cleanly when none are supplied (backward compatible)", async () => {
    const { store } = makeStore();
    const { id } = await store.create(baseInput());
    const read = await store.read("ai", AGENT, id);
    expect(read?.businessContextRef).toBeUndefined();
    expect(read?.groundingState).toBeUndefined();
  });

  it("stamps a re-assessed (stale) grounding state onto a stored item", async () => {
    const { store } = makeStore();
    const { id } = await store.create(
      baseInput({ businessContextRef: FORMED_AGAINST, groundingState: FRESH_STATE })
    );

    const staleState: GroundingState = {
      freshness: "historical",
      chainComplete: true,
      stale: true,
      uncertainty: ["Grounding stale: business context moved (objective_changed)."],
    };
    await store.recordGroundingState("ai", AGENT, id, staleState);

    const read = await store.read("ai", AGENT, id);
    expect(read?.groundingState?.stale).toBe(true);
    expect(read?.groundingState?.freshness).toBe("historical");
    // The original binding is preserved — we invalidate, we do not erase.
    expect(read?.businessContextRef).toEqual(FORMED_AGAINST);
  });
});
