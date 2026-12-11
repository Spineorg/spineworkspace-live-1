import { describe, expect, it } from "vitest";
import { computeKPIVariance, ENTERPRISE_KPI_CATALOG, evaluateKPIStatus, type KPI } from "./kpi.js";

describe("First-Class KPI Contract & Enterprise KPI Catalog", () => {
  it("provides comprehensive enterprise KPIs across 13 families", () => {
    const keys = Object.keys(ENTERPRISE_KPI_CATALOG);
    expect(keys.length).toBeGreaterThanOrEqual(25);

    // Executive
    expect(ENTERPRISE_KPI_CATALOG.arr.domain).toBe("Executive");
    expect(ENTERPRISE_KPI_CATALOG.nrr.domain).toBe("Executive");
    expect(ENTERPRISE_KPI_CATALOG.runway.domain).toBe("Executive");

    // Sales
    expect(ENTERPRISE_KPI_CATALOG.pipeline_value.domain).toBe("Sales");
    expect(ENTERPRISE_KPI_CATALOG.win_rate.domain).toBe("Sales");
    expect(ENTERPRISE_KPI_CATALOG.quota_attainment.domain).toBe("Sales");

    // RevOps
    expect(ENTERPRISE_KPI_CATALOG.pipeline_coverage.domain).toBe("RevOps");
    expect(ENTERPRISE_KPI_CATALOG.cac.domain).toBe("RevOps");

    // Customer Success
    expect(ENTERPRISE_KPI_CATALOG.customer_health_score.domain).toBe("CustomerSuccess");
    expect(ENTERPRISE_KPI_CATALOG.renewal_rate.domain).toBe("CustomerSuccess");

    // Support
    expect(ENTERPRISE_KPI_CATALOG.sla_compliance.domain).toBe("Support");

    // Marketing
    expect(ENTERPRISE_KPI_CATALOG.mql.domain).toBe("Marketing");
    expect(ENTERPRISE_KPI_CATALOG.pipeline_generated.domain).toBe("Marketing");

    // Finance
    expect(ENTERPRISE_KPI_CATALOG.dso.domain).toBe("Finance");
    expect(ENTERPRISE_KPI_CATALOG.gross_margin.domain).toBe("Finance");

    // Operations
    expect(ENTERPRISE_KPI_CATALOG.cycle_time.domain).toBe("Operations");
    expect(ENTERPRISE_KPI_CATALOG.automation_rate.domain).toBe("Operations");

    // Product
    expect(ENTERPRISE_KPI_CATALOG.feature_adoption.domain).toBe("Product");
    expect(ENTERPRISE_KPI_CATALOG.roadmap_attainment.domain).toBe("Product");

    // Engineering
    expect(ENTERPRISE_KPI_CATALOG.deployment_frequency.domain).toBe("Engineering");
    expect(ENTERPRISE_KPI_CATALOG.change_failure_rate.domain).toBe("Engineering");
    expect(ENTERPRISE_KPI_CATALOG.mttr_hours.domain).toBe("Engineering");

    // People
    expect(ENTERPRISE_KPI_CATALOG.headcount.domain).toBe("People");

    // Legal
    expect(ENTERPRISE_KPI_CATALOG.contract_cycle_time_days.domain).toBe("Legal");

    // Platform
    expect(ENTERPRISE_KPI_CATALOG.sync_success_rate.domain).toBe("Platform");
    expect(ENTERPRISE_KPI_CATALOG.capability_availability.domain).toBe("Platform");
  });

  it("calculates KPI variance and variance percentage accurately", () => {
    // Overperforming target
    const res1 = computeKPIVariance(120, 100);
    expect(res1.variance).toBe(20);
    expect(res1.variance_percent).toBe(20);

    // Underperforming target
    const res2 = computeKPIVariance(80, 100);
    expect(res2.variance).toBe(-20);
    expect(res2.variance_percent).toBe(-20);

    // Exact match
    const res3 = computeKPIVariance(50, 50);
    expect(res3.variance).toBe(0);
    expect(res3.variance_percent).toBe(0);
  });

  it("evaluates KPI health status for higher_is_better metrics", () => {
    // Achieved (>= target)
    expect(
      evaluateKPIStatus({
        value: 105,
        target: 100,
        direction: "higher_is_better",
        lower_threshold: 90,
      })
    ).toBe("achieved");

    // On track (within 10% tolerance, above lower_threshold)
    expect(
      evaluateKPIStatus({
        value: 95,
        target: 100,
        direction: "higher_is_better",
        lower_threshold: 90,
      })
    ).toBe("on_track");

    // At risk (below 90% of target but above threshold)
    expect(
      evaluateKPIStatus({
        value: 85,
        target: 100,
        direction: "higher_is_better",
        lower_threshold: 80,
      })
    ).toBe("at_risk");

    // Breached (below lower_threshold)
    expect(
      evaluateKPIStatus({
        value: 75,
        target: 100,
        direction: "higher_is_better",
        lower_threshold: 80,
      })
    ).toBe("breached");
  });

  it("evaluates KPI health status for lower_is_better metrics", () => {
    // Achieved (<= target)
    expect(
      evaluateKPIStatus({
        value: 15,
        target: 20,
        direction: "lower_is_better",
        upper_threshold: 30,
      })
    ).toBe("achieved");

    // On track (within 10% over target)
    expect(
      evaluateKPIStatus({
        value: 21,
        target: 20,
        direction: "lower_is_better",
        upper_threshold: 30,
      })
    ).toBe("on_track");

    // Breached (above upper_threshold)
    expect(
      evaluateKPIStatus({
        value: 35,
        target: 20,
        direction: "lower_is_better",
        upper_threshold: 30,
      })
    ).toBe("breached");
  });

  it("constructs a compliant 40-field KPI object", () => {
    const kpi: KPI = {
      kpi_id: "kpi_nrr_tenant1_2026q3",
      tenant_id: "tenant_acme",
      domain: "Executive",
      metric_name: "Net Revenue Retention",
      metric_key: "nrr",
      description: "Quarterly NRR across all customer cohorts",
      dimension_set: { cohort: "enterprise", region: "na" },
      value: 114.5,
      normalized_value: 0.95,
      unit: "%",
      currency: "USD",
      aggregation: "ratio",
      formula: "((starting_arr + expansions - contractions - churn) / starting_arr) * 100",
      period: "quarterly",
      period_start: "2026-07-01T00:00:00Z",
      period_end: "2026-09-30T23:59:59Z",
      comparison_period: "2026q2",
      target: 110.0,
      target_type: "min",
      threshold: 100.0,
      lower_threshold: 100.0,
      variance: 4.5,
      variance_percent: 4.09,
      trend: "improving",
      direction: "higher_is_better",
      status: "achieved",
      confidence: 0.98,
      freshness_at: "2026-09-04T12:00:00Z",
      source_systems: ["salesforce", "stripe"],
      source_record_refs: [
        {
          source_system: "stripe",
          source_record_id: "sub_12345",
          observed_at: "2026-09-04T12:00:00Z",
        },
      ],
      attribution: { expansion: 18.2, churn: 3.7 },
      owner_id: "usr_cro_01",
      audience: "board",
      visibility_scope: "tenant",
      alert_policy: {
        alert_on_breach: true,
        alert_on_risk: true,
        warning_threshold_percent: 5,
        critical_threshold_percent: 10,
        auto_generate_signal: true,
      },
      evidence_refs: ["doc_q3_revops_ledger"],
    };

    expect(kpi.kpi_id).toBe("kpi_nrr_tenant1_2026q3");
    expect(kpi.status).toBe("achieved");
    expect(kpi.variance).toBe(4.5);
    expect(kpi.alert_policy.auto_generate_signal).toBe(true);
  });

  it("validates enterprise-grade coverage across all expanded business KPIs (70+ metrics)", () => {
    const keys = Object.keys(ENTERPRISE_KPI_CATALOG);
    expect(keys.length).toBeGreaterThanOrEqual(70);

    // Executive financial & efficiency benchmarks
    expect(ENTERPRISE_KPI_CATALOG.ebitda_margin.aggregation).toBe("ratio");
    expect(ENTERPRISE_KPI_CATALOG.magic_number.unit).toBe("ratio");
    expect(ENTERPRISE_KPI_CATALOG.rule_of_40.default_target).toBe(40.0);

    // Sales velocity & slippage
    expect(ENTERPRISE_KPI_CATALOG.pipeline_velocity.unit).toBe("USD/day");
    expect(ENTERPRISE_KPI_CATALOG.average_deal_size.domain).toBe("Sales");
    expect(ENTERPRISE_KPI_CATALOG.deal_slippage_rate.direction).toBe("lower_is_better");
    expect(ENTERPRISE_KPI_CATALOG.expansion_pipeline.domain).toBe("Sales");

    // RevOps forecast & conversion
    expect(ENTERPRISE_KPI_CATALOG.forecast_accuracy.domain).toBe("RevOps");
    expect(ENTERPRISE_KPI_CATALOG.lead_to_opportunity_conversion_rate.domain).toBe("RevOps");

    // CS retention & milestones
    expect(ENTERPRISE_KPI_CATALOG.gross_churn_rate.direction).toBe("lower_is_better");
    expect(ENTERPRISE_KPI_CATALOG.net_churn_rate.domain).toBe("CustomerSuccess");
    expect(ENTERPRISE_KPI_CATALOG.logo_retention_rate.default_target).toBe(95.0);
    expect(ENTERPRISE_KPI_CATALOG.csat_score.unit).toBe("%");
    expect(ENTERPRISE_KPI_CATALOG.time_to_first_onboarding_milestone.unit).toBe("days");

    // Support effort & deflection
    expect(ENTERPRISE_KPI_CATALOG.customer_effort_score.domain).toBe("Support");
    expect(ENTERPRISE_KPI_CATALOG.first_contact_resolution_rate.direction).toBe("higher_is_better");
    expect(ENTERPRISE_KPI_CATALOG.ticket_reopen_rate.direction).toBe("lower_is_better");

    // Marketing unit economics
    expect(ENTERPRISE_KPI_CATALOG.cac_payback_months.unit).toBe("months");
    expect(ENTERPRISE_KPI_CATALOG.sql_to_opportunity_rate.domain).toBe("Marketing");

    // Finance health
    expect(ENTERPRISE_KPI_CATALOG.quick_ratio.domain).toBe("Finance");
    expect(ENTERPRISE_KPI_CATALOG.deferred_revenue.unit).toBe("USD");

    // Product engagement
    expect(ENTERPRISE_KPI_CATALOG.dau_to_mau_stickiness.unit).toBe("%");
    expect(ENTERPRISE_KPI_CATALOG.license_seat_utilization.domain).toBe("Product");

    // AI & Platform closed-loop execution
    expect(ENTERPRISE_KPI_CATALOG.ai_proposal_acceptance_rate.domain).toBe("Platform");
    expect(ENTERPRISE_KPI_CATALOG.reconciliation_match_rate.default_target).toBe(99.0);
  });

  it("enriches enterprise KPI definitions with real business context fields", () => {
    const arrDef = ENTERPRISE_KPI_CATALOG.arr;
    expect(arrDef.indicator_type).toBe("lagging");
    expect(arrDef.business_question).toBeTruthy();
    expect(arrDef.decision_impact.length).toBeGreaterThan(0);
    expect(arrDef.data_sources.length).toBeGreaterThan(0);
    expect(arrDef.audience).toBe("board");
    expect(arrDef.good_looks_like).toBeTruthy();
    expect(arrDef.bad_looks_like).toBeTruthy();
    expect(arrDef.review_cadence).toBeTruthy();
    expect(arrDef.computation_cadence).toBeTruthy();

    const allEntries = Object.values(ENTERPRISE_KPI_CATALOG);
    for (const entry of allEntries) {
      expect(entry.indicator_type).toBeTruthy();
      expect(entry.business_question).toBeTruthy();
      expect(entry.decision_impact.length).toBeGreaterThan(0);
      expect(entry.data_sources.length).toBeGreaterThan(0);
      expect(entry.audience).toBeTruthy();
      expect(entry.owner_role).toBeTruthy();
      expect(entry.good_looks_like).toBeTruthy();
      expect(entry.bad_looks_like).toBeTruthy();
      expect(entry.review_cadence).toBeTruthy();
      expect(entry.computation_cadence).toBeTruthy();
    }
  });
});
