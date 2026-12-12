import { describe, it, expect } from "vitest";
import {
  buildDefinitionKpi,
  buildDerivedKpi,
  findFabricatedFacts,
  resolveKpiFromPersisted,
} from "./goal-context";

describe("fabrication guard", () => {
  it("emits template KPIs with null current — never a default_current stand-in", () => {
    const kpi = buildDefinitionKpi(
      {
        suffix: "nrr",
        name: "NRR",
        target_value: 110,
        unit: "%",
        trend: "flat",
        direction: "higher_is_better",
      },
      "goal-1",
      "tenant-a",
      "CUSTOMER_SUCCESS"
    );
    expect(kpi.current_value).toBeNull();
    expect(kpi.value_state).toBe("source_required");
    expect(kpi.provenance?.source).toBe("template_definition");
    expect(kpi).not.toHaveProperty("default_current");
  });

  it("flags template-derived KPIs that carry factual current values", () => {
    const violations = findFabricatedFacts(
      [
        {
          ...buildDefinitionKpi(
            {
              suffix: "nrr",
              name: "NRR",
              target_value: 110,
              unit: "%",
              trend: "flat",
              direction: "higher_is_better",
            },
            "goal-1",
            "tenant-a",
            "CUSTOMER_SUCCESS"
          ),
          current_value: 92,
        },
      ],
      []
    );
    expect(violations.length).toBeGreaterThan(0);
  });

  it("does not evaluate derived observations against template targets", () => {
    const kpi = buildDerivedKpi(
      {
        suffix: "pipeline_value",
        name: "Pipeline Value",
        target_value: 500000,
        unit: "USD",
        trend: "up",
        direction: "higher_is_better",
      },
      "goal-1",
      "tenant-a",
      "SALES",
      {
        metric_key: "pipeline_value",
        current_value: 400000,
        provenance: { source: "derived", derived_from: "entity:deal" },
      }
    );

    expect(kpi.current_value).toBe(400000);
    expect(kpi.target_value).toBeNull();
    expect(kpi.evaluation_status).toBe("unknown");
    expect(findFabricatedFacts([kpi], [])).toEqual([]);
  });

  it("passes when persisted KPIs carry factual values with provenance", () => {
    const kpi = resolveKpiFromPersisted(
      {
        kpi_id: "kpi-001",
        tenant_id: "tenant-a",
        metric_key: "nrr",
        metric_name: "NRR",
        value: 96,
        target_value: 110,
        freshness_at: "2026-09-06T00:00:00.000Z",
        updated_at: "2026-09-06T00:00:00.000Z",
      },
      "tenant-a",
      "goal-1"
    );
    expect(findFabricatedFacts([kpi], [])).toEqual([]);
    expect(kpi.provenance?.source).toBe("persisted");
  });
});
