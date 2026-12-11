/**
 * Work <-> Signal <-> KPI Chain Service tests — G-20 (FEAT-004)
 *
 * Proves that creating a Work for a Signal advances the kpi_signal_links
 * chain_state to 'work_created' via linkSignalToWork, that Work verification
 * advances it to 'verified' via markChainVerified, and that the source-Signal
 * reference is OPTIONAL (no link fabricated when absent). Uses a fake
 * NeonSqlFunction capturing the emitted SQL.
 */

import { describe, it, expect } from "vitest";
import { WorkSignalChainService } from "./work-signal-chain-service";
import type { CanonicalWorkRecord } from "./work-continuity-writer";

interface CapturedQuery {
  sql: string;
  values: unknown[];
}

function makeCapturingNeonSql() {
  const queries: CapturedQuery[] = [];
  const handler = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?");
    queries.push({ sql: q, values });
    // Canonical writers read back the row after INSERT to confirm it landed.
    return Promise.resolve(
      q.includes("SELECT")
        ? [{ ok: 1, write_revision: 0, write_intent_id: null }]
        : ([] as Record<string, unknown>[])
    );
  };
  return { sql: handler as any, queries };
}

function sampleWork(overrides?: Partial<CanonicalWorkRecord>): CanonicalWorkRecord {
  return {
    work_id: "work-sig-001",
    tenant_id: "tenant-abc",
    work_type: "work",
    title: "Resolve NRR breach for Acme",
    objective: "Address the churn-risk signal raised by the NRR KPI breach",
    owner_id: "user-cs-lead",
    initiator: "system-signal-engine",
    current_holder: "cs-twin",
    ...overrides,
  };
}

describe("WorkSignalChainService (G-20)", () => {
  it("advances kpi_signal_links to 'work_created' when a Work resolves a Signal", async () => {
    const { sql, queries } = makeCapturingNeonSql();
    const service = new WorkSignalChainService(sql);

    const result = await service.createWorkForSignal(sampleWork(), "sig-nrr-001");

    expect(result.work.success).toBe(true);
    expect(result.chainLinked).toBe(true);
    expect(result.sourceSignalId).toBe("sig-nrr-001");

    // One INSERT for the Work, one UPDATE for the chain link.
    const workInsert = queries.find((q) => q.sql.includes("INSERT INTO spine.work_records"));
    const chainUpdate = queries.find(
      (q) => q.sql.includes("UPDATE spine.kpi_signal_links") && q.sql.includes("'work_created'")
    );
    expect(workInsert).toBeDefined();
    expect(chainUpdate).toBeDefined();
    // linkSignalToWork binds work_id, work_type ('Work'), tenant_id, then the
    // WHERE signal_id — the chain advance is tenant-scoped.
    expect(chainUpdate!.values).toContain("work-sig-001");
    expect(chainUpdate!.values).toContain("Work");
    expect(chainUpdate!.values).toContain("tenant-abc");
    expect(chainUpdate!.values).toContain("sig-nrr-001");
  });

  it("does NOT touch the chain when no source Signal is supplied (Signal optional)", async () => {
    const { sql, queries } = makeCapturingNeonSql();
    const service = new WorkSignalChainService(sql);

    const result = await service.createWorkForSignal(sampleWork());

    expect(result.work.success).toBe(true);
    expect(result.chainLinked).toBe(false);
    expect(queries.some((q) => q.sql.includes("kpi_signal_links"))).toBe(false);
  });

  it("does NOT link when the Work write fails", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const service = new WorkSignalChainService(failSql);

    const result = await service.createWorkForSignal(sampleWork(), "sig-nrr-001");

    expect(result.work.success).toBe(false);
    expect(result.chainLinked).toBe(false);
  });

  it("advances the chain to 'verified' on Work verification via markChainVerified", async () => {
    const { sql, queries } = makeCapturingNeonSql();
    const service = new WorkSignalChainService(sql);

    await service.verifyWorkForSignal("tenant-abc", "sig-nrr-001");

    const verifyUpdate = queries.find(
      (q) => q.sql.includes("UPDATE spine.kpi_signal_links") && q.sql.includes("'verified'")
    );
    expect(verifyUpdate).toBeDefined();
    expect(verifyUpdate!.values).toContain("tenant-abc");
    expect(verifyUpdate!.values).toContain("sig-nrr-001");
  });
});
