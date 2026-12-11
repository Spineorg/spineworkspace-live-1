/**
 * Work Ingestion Entry Tests — G-20
 *
 * Verifies that a `work`-typed record becomes a first-class Work record
 * (spine.work_records) via WorkCanonicalWriter, and that a Work created to
 * resolve a Signal advances the KPI -> Signal -> Work chain
 * (kpi_signal_links.chain_state) to 'work_created' and, on a verified outcome,
 * to 'verified'.
 */

import { describe, it, expect } from "vitest";
import {
  ingestWork,
  verifyWorkChain,
  resolvedSignalId,
  normalizedRecordToWork,
} from "./work-ingestion";
import { getCanonicalType } from "./entity-type-map";
import type { CanonicalWorkRecord } from "./work-continuity-writer";

/** Capture Neon SQL calls so we can assert what was written. */
function makeNeonSql() {
  const queries: string[] = [];
  const handler = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const q = strings.join("?").replace(/\s+/g, " ").trim();
    queries.push(q);
    return Promise.resolve(
      q.includes("SELECT") ? [{ ok: 1, write_revision: 0, write_intent_id: null }] : ([] as any[])
    );
  };
  (handler as any).queries = queries;
  return handler as any;
}

function sampleWork(
  overrides?: Partial<CanonicalWorkRecord & { resolves_signal_id?: string }>
): CanonicalWorkRecord & { resolves_signal_id?: string } {
  return {
    work_id: "work-renewal-acme",
    tenant_id: "tenant-abc",
    work_type: "renewal_intervention",
    title: "Acme Renewal",
    objective: "Ensure renewal",
    status: "in_progress",
    priority: "high",
    owner_id: "user-cs-lead",
    initiator: "signal-engine",
    current_holder: "cs-twin",
    ...overrides,
  };
}

describe("normalizedRecordToWork (G51)", () => {
  it("maps mutable continuity fields from normalized data", () => {
    const work = normalizedRecordToWork(
      {
        tenant_id: "tenant-abc",
        type: "work",
        data: {
          work_id: "work-a",
          objective: "Close renewal",
          related_kpi_ids: ["kpi-1"],
          context_contract: { work_id: "work-a", role: "cs" },
          previous_holder: "user-a",
          continuity_thread_id: "thread-a",
          last_context_at: "2026-10-02T10:00:00.000Z",
        },
      },
      "tenant-abc"
    );

    expect(work.objective).toBe("Close renewal");
    expect(work.related_kpi_ids).toEqual(["kpi-1"]);
    expect(work.context_contract).toEqual({ work_id: "work-a", role: "cs" });
    expect(work.previous_holder).toBe("user-a");
    expect(work.continuity_thread_id).toBe("thread-a");
    expect(work.last_context_at).toBe("2026-10-02T10:00:00.000Z");
  });

  it("stamps last_context_at when context_contract changes without an explicit timestamp", () => {
    const work = normalizedRecordToWork({
      tenant_id: "tenant-abc",
      data: {
        work_id: "work-b",
        context_contract: { work_id: "work-b" },
      },
    });
    expect(work.last_context_at).toBeDefined();
  });
});

describe("entity-type-map guard", () => {
  it("still maps 'work' -> 'Work'", () => {
    expect(getCanonicalType("work")).toBe("Work");
  });

  it("does not classify an unknown source type as Asset", () => {
    expect(getCanonicalType("account")).toBe("Account");
    expect(getCanonicalType("unknown-domain-type")).toBeNull();
  });
});

describe("ingestWork", () => {
  it("writes a 'work'-typed record as a first-class Work record", async () => {
    const sql = makeNeonSql();
    const result = await ingestWork(sql, sampleWork());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("work");
    expect(result.record_id).toBe("work-renewal-acme");
    expect(result.neon_written).toBe(true);
    // Written to spine.work_records, not generic spine_entities.
    expect(sql.queries.some((q: string) => q.includes("spine.work_records"))).toBe(true);
    expect(sql.queries.some((q: string) => q.includes("INSERT INTO spine_entities"))).toBe(false);
  });

  it("does not touch the KPI/Signal chain when the Work resolves no Signal", async () => {
    const sql = makeNeonSql();
    const result = await ingestWork(sql, sampleWork());

    expect(result.chain_linked).toBeUndefined();
    expect(sql.queries.some((q: string) => q.includes("kpi_signal_links"))).toBe(false);
  });

  it("advances kpi_signal_links to 'work_created' when Work resolves a Signal", async () => {
    const sql = makeNeonSql();
    const result = await ingestWork(sql, sampleWork({ resolves_signal_id: "sig-renewal-acme" }));

    expect(result.success).toBe(true);
    expect(result.chain_linked).toBe(true);
    expect(result.chain_verified).toBeUndefined();
    const linkQuery = sql.queries.find((q: string) => q.includes("kpi_signal_links"));
    expect(linkQuery).toBeDefined();
    expect(linkQuery).toContain("'work_created'");
  });

  it("reads the resolved Signal id from metadata too", async () => {
    expect(resolvedSignalId(sampleWork({ resolves_signal_id: "sig-a" }))).toBe("sig-a");
    expect(resolvedSignalId(sampleWork({ metadata: { resolves_signal_id: "sig-b" } }))).toBe(
      "sig-b"
    );
    expect(resolvedSignalId(sampleWork({ metadata: { source_signal_id: "sig-c" } }))).toBe("sig-c");
    expect(resolvedSignalId(sampleWork())).toBeUndefined();
  });

  it("marks the chain 'verified' when the Work lands verified", async () => {
    const sql = makeNeonSql();
    const result = await ingestWork(
      sql,
      sampleWork({
        resolves_signal_id: "sig-renewal-acme",
        verification_state: "verified_passed",
      })
    );

    expect(result.chain_linked).toBe(true);
    expect(result.chain_verified).toBe(true);
    const verifyQuery = sql.queries.find(
      (q: string) => q.includes("kpi_signal_links") && q.includes("'verified'")
    );
    expect(verifyQuery).toBeDefined();
  });

  it("chain linkage is non-fatal to the Work write", async () => {
    const flakySql = ((strings: TemplateStringsArray, ..._values: unknown[]) => {
      const q = strings.join("?");
      // Work insert + post-write readback succeed; chain calls throw.
      if (q.includes("kpi_signal_links")) return Promise.reject(new Error("chain write failed"));
      if (q.includes("SELECT"))
        return Promise.resolve([{ ok: 1, write_revision: 0, write_intent_id: null }] as any[]);
      return Promise.resolve([] as any[]);
    }) as any;

    const result = await ingestWork(flakySql, sampleWork({ resolves_signal_id: "sig-x" }));

    // Work write still succeeded; chain link swallowed the failure.
    expect(result.success).toBe(true);
    expect(result.chain_linked).toBeUndefined();
  });

  it("does not attempt chain linkage if the Work write fails", async () => {
    const failSql = (() => {
      throw new Error("DB down");
    }) as any;
    const result = await ingestWork(failSql, sampleWork({ resolves_signal_id: "sig-x" }));

    expect(result.success).toBe(false);
    expect(result.chain_linked).toBeUndefined();
  });
});

describe("verifyWorkChain", () => {
  it("marks the chain verified", async () => {
    const sql = makeNeonSql();
    const ok = await verifyWorkChain(sql, "tenant-abc", "sig-renewal-acme");

    expect(ok).toBe(true);
    const verifyQuery = sql.queries.find(
      (q: string) => q.includes("kpi_signal_links") && q.includes("'verified'")
    );
    expect(verifyQuery).toBeDefined();
  });

  it("is non-fatal on failure", async () => {
    const failSql = (() => {
      throw new Error("DB down");
    }) as any;
    const ok = await verifyWorkChain(failSql, "tenant-abc", "sig-x");
    expect(ok).toBe(false);
  });
});
