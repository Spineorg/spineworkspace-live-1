/**
 * KPI Evaluation Tests — G-19
 *
 * Covers no-breach, warning breach, critical breach, and trend-based signal
 * generation, grounded in the existing kpi.ts contract fields.
 */

import { describe, it, expect } from "vitest";
import { evaluateKPI } from "./kpi-evaluation";
import type { CanonicalKPIRecord } from "./kpi-signal-writer";

function baseKPI(overrides?: Partial<CanonicalKPIRecord>): CanonicalKPIRecord {
  return {
    kpi_id: "kpi-nrr-001",
    tenant_id: "tenant-abc",
    domain: "CustomerSuccess",
    metric_name: "Net Revenue Retention",
    metric_key: "nrr",
    value: 112,
    unit: "%",
    target_value: 110,
    warning_threshold: 105,
    critical_threshold: 100,
    previous_value: 111,
    direction: "higher_is_better",
    trend: "flat",
    period: "monthly",
    ...overrides,
  };
}

describe("evaluateKPI", () => {
  it("produces no signal for a healthy KPI above thresholds", () => {
    const result = evaluateKPI(baseKPI({ value: 112, trend: "up" }));
    expect(result.breached).toBe(false);
    expect(result.signal).toBeUndefined();
  });

  it("produces a high-severity signal on a warning-threshold breach (higher_is_better)", () => {
    const result = evaluateKPI(baseKPI({ value: 103 }));
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("high");
    expect(result.reason).toBe("warning_threshold");
    expect(result.signal?.severity).toBe("high");
    expect(result.signal?.source_kpi_id).toBe("kpi-nrr-001");
  });

  it("produces a critical-severity signal on a critical-threshold breach (higher_is_better)", () => {
    const result = evaluateKPI(baseKPI({ value: 95 }));
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("critical");
    expect(result.reason).toBe("critical_threshold");
    expect(result.signal?.priority).toBe("urgent");
  });

  it("breaches on a ceiling crossing for lower_is_better KPIs", () => {
    const result = evaluateKPI(
      baseKPI({
        metric_key: "burn_rate",
        domain: "Executive",
        direction: "lower_is_better",
        value: 80000,
        warning_threshold: 60000,
        critical_threshold: 75000,
        target_value: 50000,
      })
    );
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("critical");
  });

  it("generates a medium-severity signal on a degrading trend without a hard breach", () => {
    const result = evaluateKPI(
      baseKPI({ value: 112, trend: "down", direction: "higher_is_better" })
    );
    expect(result.breached).toBe(true);
    expect(result.severity).toBe("medium");
    expect(result.reason).toBe("degrading_trend");
    expect(result.signal?.direction).toBe("dropped");
  });

  it("uses a deterministic signal id derived from kpi id + period by default", () => {
    const result = evaluateKPI(baseKPI({ value: 95 }));
    expect(result.signal?.signal_id).toBe("sig-kpi-nrr-001-monthly");
  });

  it("honors an explicit signal id override", () => {
    const result = evaluateKPI(baseKPI({ value: 95 }), { signalId: "sig-custom" });
    expect(result.signal?.signal_id).toBe("sig-custom");
  });
});
