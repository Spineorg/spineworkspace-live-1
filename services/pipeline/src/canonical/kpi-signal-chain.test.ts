/**
 * KPI → Signal Auto-Generation Chain — Accelerator Entry Point Test — G-19
 *
 * Asserts that `ingestKpiMetric` routes a computed metric through
 * KpiSignalChainService: KPI canonical write, breach evaluation, auto-generated
 * Signal, and the kpi_signal_links row. Direct writer-orchestration coverage
 * lives in kpi-signal-evaluator.test.ts (same scenarios, canonical service).
 */

import { describe, it, expect } from "vitest";
import { ingestKpiMetric } from "./kpi-ingestion";

interface RecordedCall {
  sql: string;
  values: unknown[];
}

/**
 * Build a mocked Neon SQL tagged-template function that records the combined
 * SQL text (with values interleaved as placeholders) of every call.
 */
function makeRecordingNeonSql() {
  const calls: RecordedCall[] = [];
  const handler = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ sql: strings.join("?"), values });
    return Promise.resolve([] as any[]);
  };
  return { sql: handler as any, calls };
}

describe("ingestKpiMetric — accelerator metric → KPI → Signal chain", () => {
  it("routes a breaching computed metric through the chain end-to-end", async () => {
    const { sql, calls } = makeRecordingNeonSql();
    const result = await ingestKpiMetric(sql, {
      tenant_id: "tenant-abc",
      domain: "Executive",
      metric_name: "Cash Runway",
      metric_key: "runway",
      value: 4,
      unit: "months",
      target_value: 18,
      warning_threshold: 9,
      critical_threshold: 6,
      direction: "higher_is_better",
      trend: "down",
      period: "realtime",
    });

    expect(result.success).toBe(true);
    expect(result.auto_signal_id).toBeDefined();
    expect(result.chain_linked).toBe(true);
    expect(calls.find((c) => c.sql.includes("INSERT INTO spine.kpi_records"))).toBeDefined();
    expect(calls.find((c) => c.sql.includes("INSERT INTO spine.signal_records"))).toBeDefined();
    expect(calls.find((c) => c.sql.includes("INSERT INTO spine.kpi_signal_links"))).toBeDefined();
  });

  it("writes only the KPI (no Signal) for a healthy metric", async () => {
    const { sql, calls } = makeRecordingNeonSql();
    const result = await ingestKpiMetric(sql, {
      tenant_id: "tenant-abc",
      domain: "Executive",
      metric_name: "Cash Runway",
      metric_key: "runway",
      value: 24,
      unit: "months",
      target_value: 18,
      warning_threshold: 9,
      critical_threshold: 6,
      direction: "higher_is_better",
      trend: "up",
      period: "realtime",
    });

    expect(result.success).toBe(true);
    expect(result.auto_signal_id).toBeUndefined();
    expect(result.chain_linked).toBeFalsy();
    expect(calls.find((c) => c.sql.includes("INSERT INTO spine.signal_records"))).toBeUndefined();
    expect(calls.find((c) => c.sql.includes("INSERT INTO spine.kpi_signal_links"))).toBeUndefined();
  });
});
