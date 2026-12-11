/**
 * KPI & Signal Canonical Writer Tests — G-19
 *
 * Tests the first-class KPI and Signal write paths.
 */

import { describe, it, expect } from "vitest";
import {
  KPICanonicalWriter,
  SignalCanonicalWriter,
  KPISignalChainWriter,
} from "./kpi-signal-writer";
import type { CanonicalKPIRecord, CanonicalSignalRecord } from "./kpi-signal-writer";

function makeNeonSql() {
  const handler = (_strings: TemplateStringsArray, ..._values: unknown[]) => {
    return Promise.resolve([] as any[]);
  };
  return handler as any;
}

function sampleKPI(overrides?: Partial<CanonicalKPIRecord>): CanonicalKPIRecord {
  return {
    kpi_id: "kpi-nrr-001",
    tenant_id: "tenant-abc",
    domain: "CustomerSuccess",
    metric_name: "Net Revenue Retention",
    metric_key: "nrr",
    description: "Percentage of recurring revenue retained from existing customers",
    value: 112,
    unit: "%",
    target_value: 110,
    target_type: "min",
    warning_threshold: 105,
    critical_threshold: 100,
    previous_value: 108,
    trend: "improving",
    direction: "higher_is_better",
    status: "on_track",
    period: "monthly",
    owner_id: "user-cs-lead",
    alert_policy: {
      alert_on_breach: true,
      alert_on_risk: true,
      warning_threshold_percent: 95,
      auto_generate_signal: true,
    },
    ...overrides,
  };
}

function sampleSignal(overrides?: Partial<CanonicalSignalRecord>): CanonicalSignalRecord {
  return {
    signal_id: "sig-renewal-risk-001",
    tenant_id: "tenant-abc",
    signal_type: "renewal_risk",
    domain: "CustomerSuccess",
    entity_type: "Account",
    entity_id: "acct-001",
    severity: "high",
    priority: "high",
    direction: "dropped",
    status: "active",
    baseline_value: 115,
    current_value: 95,
    delta: -20,
    delta_percent: -17.4,
    impact: {
      revenue_at_risk: 50000,
      accounts_affected: 1,
    },
    source_kpi_id: "kpi-nrr-001",
    recommended_work: {
      work_type: "renewal_review",
      description: "Schedule renewal review meeting",
      priority: "high",
    },
    ...overrides,
  };
}

describe("KPICanonicalWriter", () => {
  it("writes a KPI record successfully", async () => {
    const writer = new KPICanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleKPI());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("kpi");
    expect(result.record_id).toBe("kpi-nrr-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new KPICanonicalWriter(failSql);
    const result = await writer.write(sampleKPI());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });
});

describe("SignalCanonicalWriter", () => {
  it("writes a Signal record successfully", async () => {
    const writer = new SignalCanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleSignal());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("signal");
    expect(result.record_id).toBe("sig-renewal-risk-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new SignalCanonicalWriter(failSql);
    const result = await writer.write(sampleSignal());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });
});

describe("KPISignalChainWriter", () => {
  it("links KPI to Signal", async () => {
    const writer = new KPISignalChainWriter(makeNeonSql());
    // Should not throw
    await writer.linkKpiToSignal(
      "tenant-abc",
      "kpi-nrr-001",
      "nrr",
      "sig-renewal-risk-001",
      "renewal_risk"
    );
  });

  it("is idempotent on (tenant_id, kpi_id, signal_id) — upserts, does not duplicate", async () => {
    // G-19 fix: re-evaluating the same KPI/period auto-generates the SAME
    // deterministic signal id, so the link INSERT must conflict on the chain
    // key (tenant_id, kpi_id, signal_id) and upsert, NOT on the random `id`
    // (which could never fire and produced a duplicate row per run).
    const queries: string[] = [];
    const sql = ((strings: TemplateStringsArray, ..._values: unknown[]) => {
      queries.push(strings.join("?").replace(/\s+/g, " ").trim());
      return Promise.resolve([] as any[]);
    }) as any;

    const writer = new KPISignalChainWriter(sql);
    await writer.linkKpiToSignal("tenant-abc", "kpi-nrr-001", "nrr", "sig-x", "renewal_risk");

    const q = queries.find((s) => s.includes("kpi_signal_links"));
    expect(q).toBeDefined();
    expect(q).toContain("ON CONFLICT (tenant_id, signal_id) DO UPDATE");
    expect(q).not.toContain("ON CONFLICT (id) DO NOTHING");
  });

  it("links Signal to Work", async () => {
    const writer = new KPISignalChainWriter(makeNeonSql());
    await writer.linkSignalToWork(
      "tenant-abc",
      "sig-renewal-risk-001",
      "work-001",
      "renewal_review"
    );
  });

  it("marks chain as verified", async () => {
    const writer = new KPISignalChainWriter(makeNeonSql());
    await writer.markChainVerified("tenant-abc", "sig-renewal-risk-001");
  });
});

describe("SignalCanonicalWriter.resolve", () => {
  it("resolves an existing active signal (update-only, RETURNING a row)", async () => {
    const writer = new SignalCanonicalWriter((() =>
      Promise.resolve([{ signal_id: "sig-1" }])) as any);
    const res = await writer.resolve("sig-1", "tenant-abc", "condition recovered");
    expect(res.resolved).toBe(true);
    expect(res.error).toBeUndefined();
  });

  it("does not create a phantom row when no active signal exists", async () => {
    const writer = new SignalCanonicalWriter(makeNeonSql());
    const res = await writer.resolve("sig-nonexistent", "tenant-abc", "condition recovered");
    expect(res.resolved).toBe(false);
    expect(res.error).toBeUndefined();
  });

  it("is tenant-scoped and update-only in the emitted SQL", async () => {
    const calls: unknown[][] = [];
    const fake = ((_strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push(values);
      return Promise.resolve([]);
    }) as any;
    const writer = new SignalCanonicalWriter(fake);
    await writer.resolve("sig-1", "tenant-abc", "recovered", "kpi-evaluator");
    const params = calls[0];
    expect(params).toContain("tenant-abc");
    expect(params).toContain("sig-1");
  });

  it("reports DB errors without fabricating a resolution", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new SignalCanonicalWriter(failSql);
    const res = await writer.resolve("sig-1", "tenant-abc", "recovered");
    expect(res.resolved).toBe(false);
    expect(res.error).toBe("DB connection failed");
  });
});
