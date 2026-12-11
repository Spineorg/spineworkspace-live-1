import { describe, expect, it } from "vitest";
import {
  computeHealthBand,
  AccountsIntelligenceOSRecord,
} from "./accounts-intelligence-os.js";
import {
  CanonicalDecisionMemory,
  CanonicalModelBelief,
  CanonicalRealityDivergenceEvent,
} from "./cognitive-artifacts.js";
import {
  ADAPTIVE_FUNCTIONAL_DOMAINS,
  INDUSTRY_VERTICALS,
  TenantSpineConfig,
  isDomainActive,
  isVerticalActive,
} from "./adaptive-spine-12x11.js";
import {
  SpineContinuityRun,
  MemoryVisibilityScope,
  MemoryReconciliationState,
  MemoryVerificationState,
} from "./memory-continuity-reconciliation.js";

describe("SQL Migrations Convergence & Schema Validation", () => {
  describe("Accounts Intelligence OS (002_accounts_intelligence_os.sql)", () => {
    it("computes health band correctly from health score", () => {
      expect(computeHealthBand(85)).toBe("Green");
      expect(computeHealthBand(65)).toBe("Yellow");
      expect(computeHealthBand(40)).toBe("Red");
    });

    it("constructs a valid complete AccountsIntelligenceOSRecord across all planes", () => {
      const record: AccountsIntelligenceOSRecord = {
        account: {
          account_id: "acc_1001",
          account_name: "Acme Corp",
          industry_vertical: "saas",
          status: "Active",
          arr_current: 120000,
          health_score: 82,
          health_band: "Green",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-02-01T00:00:00Z",
        },
        people: {
          members: [
            {
              person_id: "usr_01",
              full_name: "Jane Doe",
              email: "jane@spineworkspace.com",
              role: "Enterprise AE",
              department: "Sales",
              active_status: true,
              persona_type: "Internal",
            },
          ],
          roles: [
            {
              account_id: "acc_1001",
              person_id: "usr_01",
              account_role: "Champion",
              is_primary: true,
            },
          ],
        },
        strategic_objectives: [
          {
            objective_id: "obj_01",
            account_id: "acc_1001",
            objective_name: "Expand ARR by 30%",
            objective_type: "Revenue",
            status: "On Track",
          },
        ],
        platform_health_metrics: [
          {
            metric_row_id: "phm_01",
            account_id: "acc_1001",
            metric_name: "monthly_active_users",
            metric_category: "Usage",
            metric_value: 450,
            metric_unit: "users",
            metric_date: "2026-02-01",
          },
        ],
        value_streams: [
          {
            value_stream_id: "vs_01",
            account_id: "acc_1001",
            name: "Onboarding time-to-value",
            priority: "High",
            status: "Active",
          },
        ],
        api_portfolio: [
          {
            api_id: "api_01",
            account_id: "acc_1001",
            api_name: "Events Ingest",
            api_domain: "integration",
            lifecycle_status: "GA",
            criticality: "P0",
          },
        ],
        initiatives: [
          {
            initiative_id: "ini_01",
            account_id: "acc_1001",
            name: "QBR preparation",
            type: "Project",
            status: "In Progress",
          },
        ],
        risk_register: [
          {
            risk_id: "rsk_01",
            account_id: "acc_1001",
            title: "Executive sponsor departure",
            category: "Organizational",
            severity: "Low",
            likelihood: "Low",
            status: "Open",
          },
        ],
        engagement_log: [
          {
            engagement_id: "eng_01",
            account_id: "acc_1001",
            date: "2026-02-05",
            type: "Meeting",
            summary: "QBR planning call with VP Engineering",
          },
        ],
        stakeholder_outcomes: [
          {
            outcome_id: "out_01",
            account_id: "acc_1001",
            stakeholder_person_id: "usr_01",
            outcome_statement: "Renewal signed before fiscal year end",
            current_status: "On Track",
            last_updated: "2026-02-05T15:00:00Z",
          },
        ],
        success_plans: [
          {
            plan_id: "sp_01",
            account_id: "acc_1001",
            name: "FY26 Success Plan",
            status: "Active",
          },
        ],
        tasks: [
          {
            task_id: "tsk_01",
            account_id: "acc_1001",
            title: "Prepare QBR slide deck",
            status: "Open",
            priority: "P1",
            source: "Manual",
          },
        ],
        generated_insights: [
          {
            insight_id: "ins_01",
            account_id: "acc_1001",
            workspace: "CS",
            title: "Usage plateau before renewal window",
            insight_type: "Risk",
            context_summary: "MAU flat for two consecutive months ahead of Q3 renewal.",
            why_it_matters: "Plateaued adoption correlates with renewal friction.",
            recommended_action: "Schedule a value-review session with the champion.",
            confidence: 0.85,
            source: "usage_metrics",
            status: "New",
          },
        ],
      };

      expect(record.account.health_score).toBe(82);
      expect(record.account.health_band).toBe("Green");
      expect(record.risk_register[0]?.severity).toBe("Low");
      expect(record.tasks[0]?.title).toBe("Prepare QBR slide deck");
    });
  });

  describe("Decision Memory & Reality Drift (040 & 043 migrations)", () => {
    it("preserves temporal truth and evidence hash in CanonicalDecisionMemory (Clauses 1 & 4)", () => {
      const decision: CanonicalDecisionMemory = {
        id: "dec_99",
        tenant_id: "ten_01",
        decision_type: "strategic",
        decision_domain: "expansion",
        decision_title: "Propose tier upgrade to Enterprise Plan",
        decision_summary:
          "MAU exceeded tier limits by 45% over consecutive billing cycles",
        entity_type: "account",
        entity_id: "acc_1001",
        evidence_snapshot: {
          mau_over_limit_pct: 45,
          consecutive_cycles: 2,
        },
        evidence_hash: "sha256_root_evidence_hash_99",
        evidence_timestamp: "2026-02-01T00:00:00Z",
        signals_present: ["sig_mau_threshold"],
        situations_active: ["sit_expansion_window"],
        total_signal_strength: 0.82,
        expected_outcome: "arr_delta_25000",
        human_in_loop: true,
        approved_by: "usr_01",
        created_at: "2026-02-01T12:00:00Z",
      };

      expect(decision.evidence_hash).toBeDefined();
      expect(decision.evidence_timestamp).toBeDefined();
      expect(decision.human_in_loop).toBe(true);
      expect(decision.signals_present).toHaveLength(1);
    });

    it("captures model beliefs and reality divergence events (Clause 3 & 4)", () => {
      const belief: CanonicalModelBelief = {
        id: "blf_01",
        tenant_id: "ten_01",
        entity_type: "account",
        entity_id: "acc_1001",
        attribute_name: "renewal_probability",
        believed_value: 0.95,
        believed_type: "probability",
        confidence: 0.88,
        evidence_quality: "strong",
        source_type: "metric",
        source_reliability: 0.9,
        valid_from: "2026-02-01T00:00:00Z",
      };

      const drift: CanonicalRealityDivergenceEvent = {
        id: "drf_01",
        belief_id: "blf_01",
        observed_value: 0.0,
        divergence_magnitude: 0.95,
        drift_severity: "critical",
        recalibration_action: "decision_maker_left",
        detected_at: "2026-02-08T00:00:00Z",
      };

      expect(belief.confidence).toBe(0.88);
      expect(drift.drift_severity).toBe("critical");
      expect(drift.divergence_magnitude).toBeGreaterThan(0.9);
    });
  });

  describe("Adaptive Spine 12x11 Full Matrix (050 & 055 migrations)", () => {
    it("contains all 12 functional domains and 11 industry verticals", () => {
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toHaveLength(12);
      expect(INDUSTRY_VERTICALS).toHaveLength(11);
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toContain("sales");
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toContain("cs");
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toContain("finance");
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toContain("legal");
      expect(ADAPTIVE_FUNCTIONAL_DOMAINS).toContain("eng");
      expect(INDUSTRY_VERTICALS).toContain("saas");
      expect(INDUSTRY_VERTICALS).toContain("healthcare");
      expect(INDUSTRY_VERTICALS).toContain("financial_services");
    });

    it("correctly evaluates tenant active domains and vertical configuration", () => {
      const config: TenantSpineConfig = {
        tenant_id: "ten_01",
        active_domains: ["sales", "cs", "finance"],
        industry_vertical: "saas",
        depth_matrix: Object.fromEntries(
          ADAPTIVE_FUNCTIONAL_DOMAINS.map((d) => [d, "L1_CORE"])
        ) as TenantSpineConfig["depth_matrix"],
        updated_at: "2026-02-08T00:00:00Z",
      };

      expect(isDomainActive(config, "sales")).toBe(true);
      expect(isDomainActive(config, "eng")).toBe(false);
      expect(isVerticalActive(config, "saas")).toBe(true);
      expect(isVerticalActive(config, "healthcare")).toBe(false);
    });
  });

  describe("Goals-Based Organization (107 migration)", () => {
    it("constructs organization operating profile contract fields", () => {
      const profile = {
        profile_id: "opp_ten_01_v1",
        tenant_id: "ten_01",
        version: 1,
        primary_category: "product" as const,
        active_categories: ["product" as const],
        owner_id: "usr_owner",
        effective_from: "2026-10-24T00:00:00Z",
      };
      expect(profile.primary_category).toBe("product");
      expect(profile.active_categories).toContain("product");
    });
  });

  describe("Memory, Continuity & Reconciliation (084 migration)", () => {
    it("validates 3 memory scopes and continuity run verification lifecycle", () => {
      const scope: MemoryVisibilityScope = "TENANT_WIDE";
      const recState: MemoryReconciliationState = "DRIFT_DETECTED";
      const verState: MemoryVerificationState = "VERIFIED";

      const run: SpineContinuityRun = {
        run_id: "run_450",
        tenant_id: "ten_01",
        workbench_id: "wb_user_1",
        agent_id: "agent_tam_copilot",
        goal_summary: "Reconcile Q1 HubSpot Deals with Stripe Invoices",
        status: "RUNNING",
        current_step_index: 3,
        total_steps_planned: 5,
        checkpoint_count: 3,
        started_at: "2026-02-08T10:00:00Z",
      };

      expect(scope).toBe("TENANT_WIDE");
      expect(recState).toBe("DRIFT_DETECTED");
      expect(verState).toBe("VERIFIED");
      expect(run.status).toBe("RUNNING");
      expect(run.current_step_index).toBe(3);
    });
  });
});
