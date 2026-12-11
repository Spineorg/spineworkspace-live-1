import { describe, it, expect } from "vitest";
import {
  CanonicalSpineWriter,
  validateBoundaryGuard,
  resolveDatabaseUrl,
  type NeonSqlFunction,
  type NeonSqlFunctionWithTransaction,
} from "./canonical-writer";

/**
 * R8 BOUNDARY ENFORCEMENT TESTS
 *
 * These tests ensure the canonical writer never targets D1 as the
 * canonical store. Neon PostgreSQL is the single source of truth.
 *
 * R8 = Pipeline writes canonical entities to Neon, not D1.
 * See: docs/architecture/SPINEWORKSPACE_ARCHITECTURE.md §7.4
 */

function makeNeonSql(
  opts: {
    existing?: { id: string; version: number };
    failOn?: "invalidate" | "entity" | "timeline";
    trackTransaction?: boolean;
  } = {}
) {
  const executed: string[] = [];
  const transactionCalls: number[] = [];

  const handler: NeonSqlFunctionWithTransaction = (strings: TemplateStringsArray) => {
    const query = strings.join("?").trim().toUpperCase();
    executed.push(query);

    if (query.startsWith("SELECT")) {
      return Promise.resolve(
        opts.existing ? [opts.existing as Record<string, unknown>] : []
      );
    }

    if (opts.failOn === "invalidate" && query.startsWith("UPDATE")) {
      return Promise.reject(new Error("invalidate failed"));
    }
    if (opts.failOn === "entity" && query.startsWith("INSERT INTO SPINE_ENTITIES")) {
      return Promise.reject(new Error("entity insert failed"));
    }
    if (opts.failOn === "timeline" && query.startsWith("INSERT INTO SPINE_TIMELINE")) {
      return Promise.reject(new Error("timeline insert failed"));
    }

    return Promise.resolve([] as Record<string, unknown>[]);
  };

  handler.transaction = async (queries: unknown[]) => {
    transactionCalls.push(queries.length);
    for (const query of queries) {
      await query;
    }
    return [];
  };

  return { sql: handler, executed, transactionCalls };
}

function makeD1(opts?: {
  failOutboxInsert?: boolean;
  order?: string[];
}) {
  const rows = new Map<string, { status: string; payload: string }>();

  const spineInserts: unknown[][] = [];

  return {
    spineInserts,
    prepare(sql: string) {
      let params: unknown[] = [];
      const api = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          if (sql.includes("pipeline_outbox_events") && sql.trim().startsWith("INSERT")) {
            opts?.order?.push("outbox-pending");
            if (opts?.failOutboxInsert) {
              throw new Error("outbox insert failed");
            }
            const [id, , payload] = params as [string, string, string, string];
            rows.set(id, { status: "pending", payload });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO spine_entities")) {
            spineInserts.push(params);
            return { meta: { changes: 1 } };
          }
          if (sql.includes("pipeline_outbox_events") && sql.includes("status = 'ready'")) {
            opts?.order?.push("outbox-ready");
            const id = params[1] as string;
            const row = rows.get(id);
            if (row) row.status = "ready";
            return { meta: { changes: 1 } };
          }
          return { meta: {} };
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [] };
        },
      };
      return api;
    },
    rows,
  } as any;
}

const baseRecord = {
  id: "rec-g22-1",
  tenant_id: "tenant-g22",
  type: "account",
  data: { Name: "Acme Corp", Industry: "Technology" },
  source_tool: "salesforce",
  source_id: "001xx",
};

describe("R8: Canonical Spine Writer boundary enforcement", () => {
  it("rejects writes when Neon SQL is missing (D1-only would be canonical)", () => {
    const result = validateBoundaryGuard(undefined, makeD1());
    expect(result.valid).toBe(false);
    expect(result.error).toContain("R8 VIOLATION");
    expect(result.error).toContain("Neon SQL function is required");
  });

  it("rejects writes when only Neon SQL is undefined", () => {
    const result = validateBoundaryGuard(undefined, undefined);
    expect(result.valid).toBe(false);
    expect(result.error).toContain("R8 VIOLATION");
  });

  it("accepts writes when Neon SQL is provided (D1 optional as edge cache)", () => {
    const { sql } = makeNeonSql();
    const result = validateBoundaryGuard(sql, makeD1());
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });

  it("accepts writes when only Neon SQL is provided (no D1)", () => {
    const { sql } = makeNeonSql();
    const result = validateBoundaryGuard(sql, undefined);
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });
});

describe("G-22: canonical record/version/timeline + outbox atomicity", () => {
  it("commits invalidate + entity + timeline in one Neon transaction", async () => {
    const { sql, transactionCalls } = makeNeonSql({
      existing: { id: "old-row", version: 2 },
    });
    const d1 = makeD1();
    const writer = new CanonicalSpineWriter(sql, d1);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(true);
    expect(result.neon_written).toBe(true);
    expect(transactionCalls).toEqual([3]);
    expect(result.outbox_id).toBeDefined();
    const row = d1.rows.get(result.outbox_id!);
    expect(row?.status).toBe("ready");
    expect(JSON.parse(row!.payload).entity_id).toBe(result.canonical_id);
  });

  it("records pending outbox before Neon commit and marks ready only after success", async () => {
    const order: string[] = [];
    const { sql } = makeNeonSql();
    sql.transaction = async (queries) => {
      order.push("neon-transaction-start");
      for (const query of queries) await query;
      order.push("neon-transaction-end");
      return [];
    };

    const d1 = makeD1({ order });
    const writer = new CanonicalSpineWriter(sql, d1);
    await writer.write(baseRecord);

    expect(order.indexOf("outbox-pending")).toBeLessThan(order.indexOf("neon-transaction-start"));
    expect(order.indexOf("neon-transaction-end")).toBeLessThan(order.indexOf("outbox-ready"));
  });

  it("fails the write when outbox intent cannot be recorded — Neon never commits", async () => {
    const { sql, transactionCalls } = makeNeonSql();
    const d1 = makeD1({ failOutboxInsert: true });
    const writer = new CanonicalSpineWriter(sql, d1);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(false);
    expect(result.neon_written).toBe(false);
    expect(transactionCalls).toHaveLength(0);
    expect(d1.rows.size).toBe(0);
  });

  it("leaves outbox pending when Neon transaction fails — no ready/sent state", async () => {
    const { sql } = makeNeonSql({ failOn: "timeline" });
    const d1 = makeD1();
    const writer = new CanonicalSpineWriter(sql, d1);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(false);
    expect(result.neon_written).toBe(false);
    const pending = [...d1.rows.values()].filter((r) => r.status === "pending");
    expect(pending).toHaveLength(1);
    expect([...d1.rows.values()].some((r) => r.status === "ready")).toBe(false);
  });

  it("does not mark outbox ready when Neon transaction fails mid-flight", async () => {
    const { sql } = makeNeonSql({ failOn: "entity" });
    const d1 = makeD1();
    const writer = new CanonicalSpineWriter(sql, d1);

    await writer.write(baseRecord);

    for (const row of d1.rows.values()) {
      expect(row.status).toBe("pending");
    }
  });

  it("caches the current account on D1 with the source name the canvas reads", async () => {
    const { sql } = makeNeonSql();
    const d1 = makeD1();
    const writer = new CanonicalSpineWriter(sql, d1);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(true);
    expect(result.d1_written).toBe(true);
    expect(d1.spineInserts).toHaveLength(1);
    const [
      ,
      canonicalId,
      entityType,
      tenantId,
      ,
      name,
      status,
      ,
      ,
      ,
      ,
      ,
      payload,
      sourceConnector,
      sourceRecordId,
      ,
      ,
      validUntil,
    ] = d1.spineInserts[0];
    expect(canonicalId).toBe(result.canonical_id);
    expect(entityType).toBe("Account");
    expect(tenantId).toBe("tenant-g22");
    expect(name).toBe("Acme Corp");
    expect(status).toBe("active");
    expect(JSON.parse(String(payload)).Name).toBe("Acme Corp");
    expect(sourceConnector).toBe("salesforce");
    expect(sourceRecordId).toBe("001xx");
    expect(validUntil).toBeNull();
  });

  it("succeeds without outbox when D1 is not configured", async () => {
    const { sql, transactionCalls } = makeNeonSql();
    const writer = new CanonicalSpineWriter(sql);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(true);
    expect(result.outbox_id).toBeUndefined();
    expect(transactionCalls).toEqual([2]);
  });

  it("promotes an explicitly mapped fortress type into spine.current_entities and ignores promotion failure", async () => {
    const { sql, executed } = makeNeonSql();
    const writer = new CanonicalSpineWriter(sql);
    const result = await writer.write({
      ...baseRecord,
      type: "document",
      data: { name: "Activation doctrine", summary: "How the workbench is fed." },
    });
    expect(result.success).toBe(true);
    expect(result.neon_written).toBe(true);
    expect(executed.some((query) => query.includes("SPINE.WRITE_ENTITY"))).toBe(true);

    const failing = makeNeonSql();
    const original = failing.sql;
    const wrapped: NeonSqlFunctionWithTransaction = (strings, ...values) => {
      const query = strings.join("?").trim().toUpperCase();
      if (query.includes("SPINE.WRITE_ENTITY")) return Promise.reject(new Error("fortress missing"));
      return original(strings, ...values);
    };
    wrapped.transaction = original.transaction;
    const still = await new CanonicalSpineWriter(wrapped).write({
      ...baseRecord,
      type: "document",
      data: { name: "Activation doctrine" },
    });
    expect(still.success).toBe(true);
    expect(still.neon_written).toBe(true);
  });

  it("promotes a calendar event as Meeting, the same write as any mapped tool", async () => {
    const { sql, executed } = makeNeonSql();
    const result = await new CanonicalSpineWriter(sql).write({
      ...baseRecord,
      type: "event",
      source_tool: "google-calendar",
      data: { name: "QBR", summary: "Thursday 10:00" },
    });
    expect(result.success).toBe(true);
    expect(result.entity_type).toBe("Meeting");
    expect(executed.some((query) => query.includes("SPINE.WRITE_ENTITY"))).toBe(true);
  });
});

describe("Truth gate: mapping conflicts and legacy quarantine", () => {
  it("returns MAPPING_CONFLICT without writing when the mapping reports source_conflict", async () => {
    const { sql, transactionCalls } = makeNeonSql();
    const conflictingResolver = {
      resolve: () => ({
        has_mapping: true,
        canonical_type: "Account",
        canonical_table: "spine_entities",
        resolved_fields: { name: "Acme Corp" },
        field_resolutions: [
          { canonical_field: "name", value: null, state: "source_conflict" },
        ],
        record_state: "source_conflict",
        activation: { mapping_version: { id: "mv-conflict-001", hash: "h1" } },
        errors: ["salesforce.Name vs hubspot.name disagree"],
      }),
    } as any;
    const writer = new CanonicalSpineWriter(sql, undefined, conflictingResolver);

    const result = await writer.write(baseRecord);

    expect(result.success).toBe(false);
    expect(result.code).toBe("MAPPING_CONFLICT");
    expect(result.neon_written).toBe(false);
    expect(result.error).toContain("source_conflict");
    expect(transactionCalls).toHaveLength(0);
  });

  it("holds an unmapped source type instead of writing it as Asset", async () => {
    const { sql, transactionCalls } = makeNeonSql();
    const result = await new CanonicalSpineWriter(sql).write({
      ...baseRecord,
      type: "client",
      data: { name: "Not a mapped type" },
    });

    expect(result.success).toBe(false);
    expect(result.code).toBe("UNMAPPED_TYPE");
    expect(result.entity_type).toBe("client");
    expect(result.neon_written).toBe(false);
    expect(transactionCalls).toHaveLength(0);
  });

  it("quarantines unmapped legacy fields under _unmapped instead of spreading them", async () => {
    const { sql } = makeNeonSql();
    const seen: string[] = [];
    const trackingSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      seen.push(JSON.stringify(values));
      return (sql as any)(strings, ...values);
    }) as NeonSqlFunction;
    (trackingSql as any).transaction = (sql as any).transaction;
    const writer = new CanonicalSpineWriter(trackingSql);

    const result = await writer.write({
      ...baseRecord,
      data: { Name: "Acme Corp", Custom_Totally_Unknown__c: "sneaky" },
    });

    expect(result.success).toBe(true);
    const joined = seen.join("\n");
    expect(joined).toContain("_unmapped");
    expect(joined).toContain("Custom_Totally_Unknown__c");
  });

  describe("resolveDatabaseUrl", () => {
    it("E2E-G12: prefers pooled Hyperdrive connection string over raw DATABASE_URL", async () => {
      const pooled = "postgres://pooled-user:pass@hyperdrive.cloudflare.com:5432/db";
      const direct = "postgres://direct-user:pass@ep-direct.neon.tech/db";
      const resolved = await resolveDatabaseUrl({
        HYPERDRIVE: { connectionString: pooled },
        DATABASE_URL: direct,
      });
      expect(resolved).toBe(pooled);
    });

    it("falls back to DATABASE_URL string or secret object when HYPERDRIVE is absent", async () => {
      const direct = "postgres://direct-user:pass@ep-direct.neon.tech/db";
      expect(await resolveDatabaseUrl({ DATABASE_URL: direct })).toBe(direct);
      expect(
        await resolveDatabaseUrl({
          DATABASE_URL: { get: async () => direct },
        })
      ).toBe(direct);
      expect(await resolveDatabaseUrl({})).toBeUndefined();
    });
  });
});
