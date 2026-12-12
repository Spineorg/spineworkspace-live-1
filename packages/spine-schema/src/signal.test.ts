import { describe, expect, it } from "vitest";
import type { KPI } from "./kpi.js";
import { createSignalFromKPI, OPERATIONAL_SIGNAL_TYPES, type Signal } from "./signal.js";

describe("First-Class Signal Contract & KPI → Signal Bridge", () => {
  it("registers canonical operational signal types", () => {
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("renewal_risk");
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("pipeline_drop");
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("sla_breach");
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("customer_health_drop");
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("cash_runway_change");
    expect(OPERATIONAL_SIGNAL_TYPES).toContain("deployment_regression");
  });

  it("creates a traceable Signal from a degraded KPI", () => {
    const kpi: KPI = {
      kpi_id: "kpi_health_acc99",
      tenant_id: "tenant_acme",
      domain: "CustomerSuccess",
      metric_name: "Customer Health Score",
      metric_key: "customer_health_score",
      description: "Composite account health score",
      entity_type: "Account",
      entity_id: "acc_99",
      value: 52,
      unit: "score",
      aggregation: "avg",
      period: "daily",
      period_start: "2026-09-04T00:00:00Z",
      period_end: "2026-09-04T23:59:59Z",
      target: 80,
      target_type: "min",
      threshold: 60,
      lower_threshold: 60,
      variance: -28,
      variance_percent: -35,
      trend: "down",
      direction: "higher_is_better",
      status: "breached",
      confidence: 0.95,
      freshness_at: "2026-09-04T15:30:00Z",
      source_systems: ["hubspot", "zendesk"],
      source_record_refs: [
        {
          source_system: "hubspot",
          source_record_id: "comp_99",
          observed_at: "2026-09-04T15:30:00Z",
        },
      ],
      owner_id: "usr_csm_lead",
      visibility_scope: "tenant",
      alert_policy: {
        alert_on_breach: true,
        alert_on_risk: true,
        auto_generate_signal: true,
      },
      evidence_refs: ["ev_ticket_cluster_88"],
    };

    const signal: Signal = createSignalFromKPI({
      kpi,
      signal_id: "sig_renewal_risk_acc99_001",
      signal_type: "customer_health_drop",
      severity: "critical",
      impact: "$120k ARR at risk due to steep health score drop to 52 across 3 product modules",
      recommended_work: "Initiate Customer Success Renewal Intervention workflow",
      capability_refs: ["cap_schedule_executive_review", "cap_generate_health_audit"],
    });

    expect(signal.signal_id).toBe("sig_renewal_risk_acc99_001");
    expect(signal.signal_type).toBe("customer_health_drop");
    expect(signal.severity).toBe("critical");
    expect(signal.priority).toBe("urgent");
    expect(signal.domain).toBe("CustomerSuccess");
    expect(signal.entity_type).toBe("Account");
    expect(signal.entity_id).toBe("acc_99");
    expect(signal.metric_refs).toContain("kpi_health_acc99");
    expect(signal.metric_refs).toContain("customer_health_score");
    expect(signal.current_value).toBe(52);
    expect(signal.baseline).toBe(80);
    expect(signal.delta).toBe(-28);
    expect(signal.direction).toBe("dropped");
    expect(signal.capability_refs).toContain("cap_schedule_executive_review");
    expect(signal.status).toBe("active");
  });
});
