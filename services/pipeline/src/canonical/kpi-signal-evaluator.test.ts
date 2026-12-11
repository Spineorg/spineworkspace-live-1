/**
 * KPI → Signal Evaluator + Chain Service Tests — G-19 (FEAT-003)
 *
 * Covers:
 *  - threshold breach at warning vs critical
 *  - honest-degradation: no thresholds -> no signal (no fabrication)
 *  - direction higher_is_better vs lower_is_better
 *  - delta / delta_percent math
 *  - chain orchestration: KPI write -> auto Signal -> linkKpiToSignal
 *    (proven with a fake NeonSqlFunction capturing the emitted SQL)
 */

import { describe, it, expect } from "vitest";
import { evaluateKpiForSignal } from "./kpi-signal-evaluator";
import { KpiSignalChainService } from "./kpi-signal-chain-service";
import type { CanonicalKPIRecord } from "./kpi-signal-writer";

function sampleKPI(overrides?: Partial<CanonicalKPIRecord>): CanonicalKPIRecord {
  return {
    kpi_id: "kpi-nrr-001",
    tenant_id: "tenant-abc",
    domain: "CustomerSuccess",
    metric_name: "Net Revenue Retention",
    metric_key: "nrr",
    value: 112,
    unit: "%",
    target_value: 115,
    warning_threshold: 105,
    critical_threshold: 100,
    previous_value: 108,
    trend: "improving",
    direction: "higher_is_better",
    status: "on_track",
    period: "monthly",
    ...overrides,
  };
}

/** Capture the SQL statement text + interpolated params for each call. */
function capturingNeonSql() {
  const calls: Array<{ text: string; params: unknown[] }> = [];
  const handler = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("?"), params: values });
    return Promise.resolve([] as any[]);
  };
  return { sql: handler as any, calls };
}

describe("evaluateKpiForSignal — thresholds & direction", () => {
  it("emits NO signal when the KPI has no thresholds (honest degradation)", () => {
    const result = evaluateKpiForSignal(
      sampleKPI({ warning_threshold: undefined, critical_threshold: undefined })
    );
    expect(result.breached).toBe(false);
    expect(result.signal).toBeUndefined();
    expect(result.reason).toBe("no_thresholds");
  });

  it("emits NO signal when the value is within thresholds", () => {
    // higher_is_better, value 112 is above warning(105) & critical(100)
    const result = evaluateKpiForSignal(sampleKPI({ value: 112 }));
    expect(result.breached).toBe(false);
    expect(result.reason).toBe("within_thresholds");
  });

  it("breaches at WARNING severity for higher_is_better below warning threshold", () => {
    const result = evaluateKpiForSignal(sampleKPI({ value: 103 }));
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("warning");
    expect(result.crossedThreshold).toBe(105);
    expect(result.signal?.severity).toBe("high");
    expect(result.signal?.source_kpi_id).toBe("kpi-nrr-001");
  });

  it("breaches at CRITICAL severity for higher_is_better at/below critical threshold", () => {
    const result = evaluateKpiForSignal(sampleKPI({ value: 98 }));
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("critical");
    expect(result.crossedThreshold).toBe(100);
    expect(result.signal?.severity).toBe("critical");
    expect(result.signal?.priority).toBe("urgent");
  });

  it("breaches for lower_is_better when value rises above thresholds", () => {
    // DSO: lower is better. warning 40, critical 50. value 55 -> critical.
    const kpi = sampleKPI({
      metric_key: "dso",
      metric_name: "Days Sales Outstanding",
      direction: "lower_is_better",
      value: 55,
      target_value: 35,
      warning_threshold: 40,
      critical_threshold: 50,
      previous_value: 45,
    });
    const result = evaluateKpiForSignal(kpi);
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("critical");
    expect(result.crossedThreshold).toBe(50);
    // rose vs previous 45 -> direction "spiked"
    expect(result.signal?.direction).toBe("spiked");
  });

  it("does not breach for lower_is_better when value is below thresholds", () => {
    const kpi = sampleKPI({
      metric_key: "dso",
      direction: "lower_is_better",
      value: 30,
      warning_threshold: 40,
      critical_threshold: 50,
    });
    expect(evaluateKpiForSignal(kpi).breached).toBe(false);
  });

  it("degrades honestly when direction is missing/ambiguous", () => {
    const result = evaluateKpiForSignal(sampleKPI({ direction: "target_range", value: 98 }));
    expect(result.breached).toBe(false);
    expect(result.reason).toBe("no_direction");
  });

  it("computes delta and delta_percent from previous_value", () => {
    // value 98, previous 108 -> delta -10, delta_percent = -10/108*100
    const result = evaluateKpiForSignal(sampleKPI({ value: 98, previous_value: 108 }));
    expect(result.signal?.baseline_value).toBe(108);
    expect(result.signal?.current_value).toBe(98);
    expect(result.signal?.delta).toBe(-10);
    expect(result.signal?.delta_percent).toBeCloseTo(-9.2593, 3);
  });
});

describe("KpiSignalChainService — orchestration", () => {
  it("writes KPI, auto-generates Signal, and records the KPI→Signal link on breach", async () => {
    const { sql, calls } = capturingNeonSql();
    const service = new KpiSignalChainService(sql);

    const result = await service.writeKpiAndEvaluate(sampleKPI({ value: 98 }));

    expect(result.kpi.success).toBe(true);
    expect(result.evaluation.breached).toBe(true);
    expect(result.signalRecord?.source_kpi_id).toBe("kpi-nrr-001");
    expect(result.signal?.success).toBe(true);
    expect(result.chainLinked).toBe(true);

    // 3 SQL statements: kpi_records insert, signal_records insert, kpi_signal_links insert
    expect(calls.length).toBe(3);
    expect(calls[0].text).toContain("INSERT INTO spine.kpi_records");
    expect(calls[1].text).toContain("INSERT INTO spine.signal_records");
    expect(calls[2].text).toContain("INSERT INTO spine.kpi_signal_links");

    // The link statement carries the KPI id, metric key, signal id and type.
    expect(calls[2].params).toContain("kpi-nrr-001");
    expect(calls[2].params).toContain("nrr");
    expect(calls[2].params).toContain(result.signalRecord!.signal_id);
  });

  it("writes only the KPI (no Signal, no link) when there is no breach", async () => {
    const { sql, calls } = capturingNeonSql();
    const service = new KpiSignalChainService(sql);

    const result = await service.writeKpiAndEvaluate(sampleKPI({ value: 120 }));

    expect(result.kpi.success).toBe(true);
    expect(result.evaluation.breached).toBe(false);
    expect(result.signalRecord).toBeUndefined();
    expect(result.chainLinked).toBe(false);

    // Only the KPI insert was emitted — no fabricated signal.
    expect(calls.length).toBe(1);
    expect(calls[0].text).toContain("INSERT INTO spine.kpi_records");
  });

  it("does not create a Signal when the KPI has no thresholds", async () => {
    const { sql, calls } = capturingNeonSql();
    const service = new KpiSignalChainService(sql);

    const result = await service.writeKpiAndEvaluate(
      sampleKPI({ warning_threshold: undefined, critical_threshold: undefined, value: 1 })
    );

    expect(result.evaluation.reason).toBe("no_thresholds");
    expect(result.chainLinked).toBe(false);
    expect(calls.length).toBe(1);
  });

  it("does not link when the Signal write fails", async () => {
    let callCount = 0;
    const failingSignalSql = ((strings: TemplateStringsArray) => {
      callCount++;
      if (strings.join("").includes("signal_records")) {
        throw new Error("signal write boom");
      }
      return Promise.resolve([] as any[]);
    }) as any;

    const service = new KpiSignalChainService(failingSignalSql);
    const result = await service.writeKpiAndEvaluate(sampleKPI({ value: 98 }));

    expect(result.evaluation.breached).toBe(true);
    expect(result.signal?.success).toBe(false);
    expect(result.chainLinked).toBe(false);
    // kpi insert + attempted signal insert; no link insert
    expect(callCount).toBe(2);
  });
});
