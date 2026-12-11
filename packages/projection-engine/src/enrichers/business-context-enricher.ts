/**
 * Business Context Enricher
 *
 * Enriches the Shared Workbench projection with business context — objectives,
 * goals, KPIs, and derived priorities. This is the semantic foundation that
 * connects organizational business reality to Work, Humans, AI, Agents, Memory,
 * Knowledge, Capabilities, Decisions, Governance, Execution, and Evidence.
 *
 * It provides role-specific and domain-specific context for all 12 roles:
 * Founder, Sales, Marketing, Customer Success, Support, Finance, Human Resources,
 * Legal, Business Operations, Technology, Project Management, and Personal.
 *
 * It also dynamically calculates live metric values directly from assembled
 * Spine entities (deal amounts, ticket SLA status, invoice balances, account health).
 */

import type { BusinessObjective, BusinessGoal, BusinessKPI } from "../types/index";
import type { SpineEntity, LegacyProjectionRequest } from "../types";
import {
  buildDefinitionGoal,
  buildDefinitionKpi,
  buildDefinitionObjective,
  buildDerivedKpi,
  definitionGoalId,
  definitionObjectiveId,
  indexPersistedGoalsByMetricName,
  indexPersistedKpisByMetricKey,
  mapPersistedGoal,
  mapPersistedObjective,
  resolveKpiFromPersisted,
  isKpiLagging,
  type EntityDerivedMetric,
  type PersistedGoalRow,
  type PersistedKpiRow,
} from "../context/goal-context";

export interface BusinessContext {
  objectives: BusinessObjective[];
  goals: BusinessGoal[];
  kpis: BusinessKPI[];
  priorities: string[];
}

/**
 * G-19: shape of a first-class canonical KPI record (spine.kpi_records) as
 * surfaced into the projection. Mirrors the pipeline's CanonicalKPIRecord;
 * only the fields the projection needs are declared here. All additive.
 */
export interface CanonicalKpiRecordInput {
  kpi_id: string;
  tenant_id: string;
  metric_name: string;
  metric_key: string;
  value: number;
  target_value?: number;
  unit?: string;
  trend?: string;
  direction?: string;
  entity_type?: string;
  entity_id?: string;
  goal_id?: string;
  last_calculated_at?: string;
  created_at?: string;
  updated_at?: string;
}

interface DomainModelTemplate {
  objectives: Array<{
    suffix: string;
    name: string;
    description: string;
    priority: "critical" | "high" | "medium";
    goals: Array<{
      suffix: string;
      name: string;
      target_value: number;
      unit: string;
      kpis: Array<{
        suffix: string;
        name: string;
        target_value: number;
        unit: string;
        trend: "up" | "down" | "flat";
        direction: "higher_is_better" | "lower_is_better";
        entity_type?: string;
      }>;
    }>;
  }>;
}

export class BusinessContextEnricher {
  constructor(private env: any = {}) {}

  private static readonly DOMAIN_MAP: Record<string, string> = {
    founder: "FOUNDER",
    founderops: "FOUNDER",
    executive: "FOUNDER",
    sales: "SALES",
    salesops: "SALES",
    marketing: "MARKETING",
    campaigns: "MARKETING",
    content: "MARKETING",
    "customer-success": "CUSTOMER_SUCCESS",
    "account-success": "CUSTOMER_SUCCESS",
    cs: "CUSTOMER_SUCCESS",
    "technical-account-success": "CUSTOMER_SUCCESS",
    support: "SUPPORT",
    service: "SUPPORT",
    finance: "FINANCE",
    "finance-revops": "FINANCE",
    billing: "FINANCE",
    revops: "REVOPS",
    humanresources: "HUMAN_RESOURCES",
    "human-resources": "HUMAN_RESOURCES",
    hr: "HUMAN_RESOURCES",
    people: "HUMAN_RESOURCES",
    legal: "LEGAL",
    compliance: "LEGAL",
    businessops: "BIZOPS",
    bizops: "BIZOPS",
    operations: "BIZOPS",
    ops: "BIZOPS",
    productengineering: "PRODUCT_ENGINEERING",
    "product-engineering": "PRODUCT_ENGINEERING",
    technology: "PRODUCT_ENGINEERING",
    tech: "PRODUCT_ENGINEERING",
    engineering: "PRODUCT_ENGINEERING",
    "project-management": "PROJECT_MANAGEMENT",
    pm: "PROJECT_MANAGEMENT",
    personal: "PERSONAL",
    procurement: "PROCUREMENT",
  };

  private static readonly DOMAIN_TEMPLATES: Record<string, DomainModelTemplate> = {
    FOUNDER: {
      objectives: [
        {
          suffix: "obj_arr_scale",
          name: "Scale ARR to $5M with Free Cash Flow Discipline",
          description: "Expand enterprise customer base while controlling gross and net burn rate",
          priority: "critical",
          goals: [
            {
              suffix: "goal_arr_target",
              name: "Reach $400K MRR by end of fiscal cycle",
              target_value: 400000,
              unit: "USD",
              kpis: [
                {
                  suffix: "arr",
                  name: "Annual Recurring Revenue",
                  target_value: 5000000,
                  unit: "USD",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Account",
                },
                {
                  suffix: "mrr",
                  name: "Monthly Recurring Revenue",
                  target_value: 400000,
                  unit: "USD",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Account",
                },
              ],
            },
            {
              suffix: "goal_burn_runway",
              name: "Maintain 18+ months operating cash runway",
              target_value: 18,
              unit: "months",
              kpis: [
                {
                  suffix: "runway",
                  name: "Cash Runway",
                  target_value: 18,
                  unit: "months",
                  trend: "flat",
                  direction: "higher_is_better",
                },
                {
                  suffix: "burn_rate",
                  name: "Net Monthly Cash Burn",
                  target_value: 60000,
                  unit: "USD",
                  trend: "flat",
                  direction: "lower_is_better",
                },
              ],
            },
          ],
        },
        {
          suffix: "obj_org_health",
          name: "Sustain High Team Velocity and Customer Satisfaction",
          description:
            "Maintain organizational excellence across leadership and customer satisfaction",
          priority: "high",
          goals: [
            {
              suffix: "goal_nps",
              name: "Maintain customer Net Promoter Score above 60",
              target_value: 60,
              unit: "score",
              kpis: [
                {
                  suffix: "nps",
                  name: "Net Promoter Score",
                  target_value: 60,
                  unit: "score",
                  trend: "up",
                  direction: "higher_is_better",
                },
                {
                  suffix: "team_size",
                  name: "Total Active Headcount",
                  target_value: 45,
                  unit: "people",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    SALES: {
      objectives: [
        {
          suffix: "obj_sales_quota",
          name: "Exceed Quarterly New-Business Pipeline Quota ($1.2M)",
          description:
            "Accelerate deal qualification, reduce sales cycle days, and improve win rate",
          priority: "critical",
          goals: [
            {
              suffix: "goal_pipeline_coverage",
              name: "Maintain 4.0x Pipeline Coverage ($4.8M active pipeline)",
              target_value: 4800000,
              unit: "USD",
              kpis: [
                {
                  suffix: "pipeline_value",
                  name: "Total Open Pipeline Value",
                  target_value: 4800000,
                  unit: "USD",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Deal",
                },
                {
                  suffix: "win_rate",
                  name: "Opportunity Win Rate",
                  target_value: 28,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Deal",
                },
              ],
            },
            {
              suffix: "goal_velocity",
              name: "Shorten sales cycle length to under 45 days",
              target_value: 45,
              unit: "days",
              kpis: [
                {
                  suffix: "sales_cycle_days",
                  name: "Average Sales Cycle Days",
                  target_value: 45,
                  unit: "days",
                  trend: "down",
                  direction: "lower_is_better",
                },
                {
                  suffix: "quota_attainment",
                  name: "Team Quota Attainment",
                  target_value: 100,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    CUSTOMER_SUCCESS: {
      objectives: [
        {
          suffix: "obj_retention",
          name: "Maintain Customer Retention Above 95% & Zero Enterprise Churn",
          description:
            "Focus on proactive intervention for at-risk accounts, onboarding speed, and QBR coverage",
          priority: "critical",
          goals: [
            {
              suffix: "goal_health_score",
              name: "Average health score > 80 across all active accounts",
              target_value: 80,
              unit: "score",
              kpis: [
                {
                  suffix: "customer_health_score",
                  name: "Average Customer Health Score",
                  target_value: 80,
                  unit: "score",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Account",
                },
                {
                  suffix: "nrr",
                  name: "Net Revenue Retention",
                  target_value: 115,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Account",
                },
              ],
            },
            {
              suffix: "goal_grr",
              name: "Maintain 95%+ Gross Revenue Retention across all cohorts",
              target_value: 95,
              unit: "%",
              kpis: [
                {
                  suffix: "grr",
                  name: "Gross Revenue Retention",
                  target_value: 95,
                  unit: "%",
                  trend: "flat",
                  direction: "higher_is_better",
                },
                {
                  suffix: "time_to_value",
                  name: "Onboarding Time to Value",
                  target_value: 21,
                  unit: "days",
                  trend: "down",
                  direction: "lower_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    FINANCE: {
      objectives: [
        {
          suffix: "obj_cash_flow",
          name: "Optimize Working Capital & Operating Cash Collections",
          description:
            "Accelerate invoice collection, lower DSO, and maintain gross margins above 80%",
          priority: "critical",
          goals: [
            {
              suffix: "goal_dso",
              name: "Reduce Days Sales Outstanding below 35 days",
              target_value: 35,
              unit: "days",
              kpis: [
                {
                  suffix: "dso",
                  name: "Days Sales Outstanding",
                  target_value: 35,
                  unit: "days",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Invoice",
                },
                {
                  suffix: "gross_margin",
                  name: "Non-GAAP Gross Margin",
                  target_value: 82,
                  unit: "%",
                  trend: "flat",
                  direction: "higher_is_better",
                },
              ],
            },
            {
              suffix: "goal_overdue_ar",
              name: "Zero invoices past 60-day aging bucket",
              target_value: 0,
              unit: "USD",
              kpis: [
                {
                  suffix: "overdue_ar",
                  name: "Total Overdue Accounts Receivable",
                  target_value: 0,
                  unit: "USD",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Invoice",
                },
                {
                  suffix: "cash_flow",
                  name: "Net Operating Cash Flow",
                  target_value: 120000,
                  unit: "USD",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    SUPPORT: {
      objectives: [
        {
          suffix: "obj_support_sla",
          name: "Deliver World-Class Support with Sub-15 Minute SLA Response",
          description:
            "Exceed SLA response thresholds on critical incidents and maintain CSAT > 92%",
          priority: "critical",
          goals: [
            {
              suffix: "goal_sla_rate",
              name: "Maintain overall SLA compliance above 98%",
              target_value: 98,
              unit: "%",
              kpis: [
                {
                  suffix: "sla_compliance",
                  name: "SLA Compliance Rate",
                  target_value: 98,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Ticket",
                },
                {
                  suffix: "first_response_time_mins",
                  name: "First Response Time",
                  target_value: 15,
                  unit: "mins",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Ticket",
                },
              ],
            },
            {
              suffix: "goal_csat",
              name: "Support CSAT rating above 92%",
              target_value: 92,
              unit: "%",
              kpis: [
                {
                  suffix: "csat",
                  name: "Support Customer Satisfaction",
                  target_value: 92,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                },
                {
                  suffix: "ticket_resolution_time_hrs",
                  name: "Average Ticket Resolution Time",
                  target_value: 8,
                  unit: "hrs",
                  trend: "down",
                  direction: "lower_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    MARKETING: {
      objectives: [
        {
          suffix: "obj_pipeline_gen",
          name: "Generate $3.5M Sourced Qualified Pipeline with Efficient CAC",
          description:
            "Drive multi-channel acquisition, improve content conversions, and scale ROAS",
          priority: "critical",
          goals: [
            {
              suffix: "goal_mqls",
              name: "Generate 250 Marketing Qualified Leads monthly",
              target_value: 250,
              unit: "leads",
              kpis: [
                {
                  suffix: "mql",
                  name: "Marketing Qualified Leads (MQL)",
                  target_value: 250,
                  unit: "leads",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Lead",
                },
                {
                  suffix: "pipeline_generated",
                  name: "Marketing Sourced Pipeline",
                  target_value: 3500000,
                  unit: "USD",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
            {
              suffix: "goal_cac_efficiency",
              name: "Keep blended CAC below $4,500 with ROAS > 3.5x",
              target_value: 4500,
              unit: "USD",
              kpis: [
                {
                  suffix: "cac",
                  name: "Customer Acquisition Cost",
                  target_value: 4500,
                  unit: "USD",
                  trend: "down",
                  direction: "lower_is_better",
                },
                {
                  suffix: "roas",
                  name: "Return on Ad Spend",
                  target_value: 3.5,
                  unit: "ratio",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    PRODUCT_ENGINEERING: {
      objectives: [
        {
          suffix: "obj_dora_velocity",
          name: "Maintain 99.95% Availability & Elite DORA Engineering Velocity",
          description: "High deployment frequency, rapid MTTR, and minimal change failure rate",
          priority: "critical",
          goals: [
            {
              suffix: "goal_uptime_mttr",
              name: "Achieve 99.95% uptime with sub-30 minute MTTR",
              target_value: 99.95,
              unit: "%",
              kpis: [
                {
                  suffix: "uptime",
                  name: "Core Platform Service Uptime",
                  target_value: 99.95,
                  unit: "%",
                  trend: "flat",
                  direction: "higher_is_better",
                  entity_type: "Service",
                },
                {
                  suffix: "mttr",
                  name: "Mean Time to Recover (MTTR)",
                  target_value: 30,
                  unit: "mins",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Incident",
                },
              ],
            },
            {
              suffix: "goal_delivery_speed",
              name: "Deploy to production > 5 times per week with < 5% failure",
              target_value: 5,
              unit: "deploys/wk",
              kpis: [
                {
                  suffix: "deployment_frequency",
                  name: "Production Deployment Frequency",
                  target_value: 5,
                  unit: "deploys/wk",
                  trend: "up",
                  direction: "higher_is_better",
                },
                {
                  suffix: "change_failure_rate",
                  name: "Change Failure Rate",
                  target_value: 5,
                  unit: "%",
                  trend: "down",
                  direction: "lower_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    BIZOPS: {
      objectives: [
        {
          suffix: "obj_process_automation",
          name: "Automate 80% of Operational Workflows & Eliminate Bottlenecks",
          description: "Drive end-to-end process efficiency across cross-functional operations",
          priority: "high",
          goals: [
            {
              suffix: "goal_automation_rate",
              name: "Reach 85% autonomous execution across active workflows",
              target_value: 85,
              unit: "%",
              kpis: [
                {
                  suffix: "automation_rate",
                  name: "Autonomous Process Execution Rate",
                  target_value: 85,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Process",
                },
                {
                  suffix: "cycle_time",
                  name: "Average Process Cycle Time",
                  target_value: 48,
                  unit: "hrs",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Process",
                },
              ],
            },
          ],
        },
      ],
    },

    HUMAN_RESOURCES: {
      objectives: [
        {
          suffix: "obj_talent_growth",
          name: "Accelerate Hiring Velocity and Sustain Employee Retention",
          description:
            "Reduce time to hire, fill critical positions, and maintain voluntary attrition < 8%",
          priority: "high",
          goals: [
            {
              suffix: "goal_time_to_hire",
              name: "Time to hire under 30 days for approved requisitions",
              target_value: 30,
              unit: "days",
              kpis: [
                {
                  suffix: "time_to_hire",
                  name: "Time to Hire",
                  target_value: 30,
                  unit: "days",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Employee",
                },
                {
                  suffix: "attrition",
                  name: "Annualized Voluntary Attrition Rate",
                  target_value: 8,
                  unit: "%",
                  trend: "flat",
                  direction: "lower_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    LEGAL: {
      objectives: [
        {
          suffix: "obj_contract_velocity",
          name: "Accelerate Commercial Contract Turnaround with Zero High-Risk Concessions",
          description:
            "Maintain continuous SOC2/GDPR compliance and reduce contract execution cycles",
          priority: "high",
          goals: [
            {
              suffix: "goal_review_cycle",
              name: "Standard contract turnaround under 3 business days",
              target_value: 3,
              unit: "days",
              kpis: [
                {
                  suffix: "days_to_close",
                  name: "Contract Turnaround Time",
                  target_value: 3,
                  unit: "days",
                  trend: "down",
                  direction: "lower_is_better",
                  entity_type: "Contract",
                },
                {
                  suffix: "compliance_score",
                  name: "Security & Governance Compliance Score",
                  target_value: 100,
                  unit: "%",
                  trend: "flat",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    PROJECT_MANAGEMENT: {
      objectives: [
        {
          suffix: "obj_on_time_delivery",
          name: "Deliver 95%+ of Milestone Commitments on Agreed Schedule",
          description:
            "Maintain predictable sprint completion velocity and eliminate blocking dependencies",
          priority: "high",
          goals: [
            {
              suffix: "goal_sprint_velocity",
              name: "Sprint velocity > 85 story points with scope churn < 10%",
              target_value: 85,
              unit: "points",
              kpis: [
                {
                  suffix: "sprint_velocity",
                  name: "Sprint Story Points Completed",
                  target_value: 85,
                  unit: "points",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Project",
                },
                {
                  suffix: "on_time_milestones",
                  name: "On-Time Milestone Hit Rate",
                  target_value: 95,
                  unit: "%",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },

    PERSONAL: {
      objectives: [
        {
          suffix: "obj_deep_work",
          name: "Maximize Daily Deep Focus & High-Leverage Strategic Output",
          description:
            "Protect deep work blocks, eliminate meeting bloat, and close top daily priorities",
          priority: "high",
          goals: [
            {
              suffix: "goal_focus_time",
              name: "Achieve 4+ hours of uninterrupted Deep Work daily",
              target_value: 4,
              unit: "hrs/day",
              kpis: [
                {
                  suffix: "focus_hours",
                  name: "Daily Deep Focus Hours",
                  target_value: 4,
                  unit: "hrs/day",
                  trend: "up",
                  direction: "higher_is_better",
                  entity_type: "Task",
                },
                {
                  suffix: "tasks_done",
                  name: "Strategic Priorities Completed this Week",
                  target_value: 15,
                  unit: "tasks",
                  trend: "up",
                  direction: "higher_is_better",
                },
              ],
            },
          ],
        },
      ],
    },
  };

  async enrich(
    entities: SpineEntity[],
    request: LegacyProjectionRequest
  ): Promise<BusinessContext> {
    const { tenant_id, department } = request;
    const normalizedDomain = this.resolveDomain(department);

    const template =
      BusinessContextEnricher.DOMAIN_TEMPLATES[normalizedDomain] ||
      BusinessContextEnricher.DOMAIN_TEMPLATES.BIZOPS;

    const derivedMetrics = this.computeEntityDerivedMetrics(entities);
    const derivedByKey = new Map(derivedMetrics.map((m) => [m.metric_key, m]));

    const [persistedGoals, firstClassRows, canonicalRecords] = await Promise.all([
      this.fetchPersistedGoals(tenant_id),
      this.fetchFirstClassKpiRows(tenant_id),
      this.resolveCanonicalKpiRecords(request),
    ]);

    const persistedKpiRows: PersistedKpiRow[] = [
      ...firstClassRows,
      ...canonicalRecords.map((rec) => ({
        kpi_id: rec.kpi_id,
        tenant_id: rec.tenant_id,
        metric_name: rec.metric_name,
        metric_key: rec.metric_key,
        value: rec.value,
        target_value: rec.target_value,
        unit: rec.unit,
        trend: rec.trend,
        direction: rec.direction,
        entity_type: rec.entity_type,
        entity_id: rec.entity_id,
        goal_id: rec.goal_id,
        last_calculated_at: rec.last_calculated_at,
        updated_at: rec.updated_at,
        created_at: rec.created_at,
      })),
    ];

    const kpisByMetricKey = indexPersistedKpisByMetricKey(persistedKpiRows);
    const goalsByMetricName = indexPersistedGoalsByMetricName(persistedGoals);
    const consumedKpiIds = new Set<string>();
    const consumedGoalIds = new Set<string>();

    const objectives: BusinessObjective[] = [];
    const goals: BusinessGoal[] = [];
    const kpis: BusinessKPI[] = [];

    for (const objTpl of template.objectives) {
      const objectiveId = definitionObjectiveId(normalizedDomain, objTpl.suffix);
      objectives.push(buildDefinitionObjective(objTpl, tenant_id, normalizedDomain));

      for (const goalTpl of objTpl.goals) {
        const persistedGoal =
          goalsByMetricName.get(goalTpl.suffix.toLowerCase()) ??
          goalsByMetricName.get(goalTpl.name.toLowerCase());

        const goalId = persistedGoal
          ? persistedGoal.goal_id
          : definitionGoalId(normalizedDomain, goalTpl.suffix);

        if (persistedGoal) {
          consumedGoalIds.add(persistedGoal.goal_id);
          goals.push(
            mapPersistedGoal(
              persistedGoal,
              objectiveId,
              tenant_id,
              goalTpl.kpis[0]?.direction ?? "higher_is_better"
            )
          );
        } else {
          const derivedGoalMetric = derivedByKey.get(goalTpl.suffix);
          const definitionGoal = buildDefinitionGoal(goalTpl, objectiveId, tenant_id, normalizedDomain);
          if (derivedGoalMetric) {
            definitionGoal.current_value = derivedGoalMetric.current_value;
            definitionGoal.value_state = "available";
            definitionGoal.provenance = derivedGoalMetric.provenance;
            definitionGoal.status = "unknown";
          }
          goals.push(definitionGoal);
        }

        for (const kpiTpl of goalTpl.kpis) {
          const persistedKpi = kpisByMetricKey.get(kpiTpl.suffix.toLowerCase());
          if (persistedKpi) {
            consumedKpiIds.add(persistedKpi.kpi_id);
            kpis.push(resolveKpiFromPersisted(persistedKpi, tenant_id, goalId, kpiTpl));
            continue;
          }

          const derived = derivedByKey.get(kpiTpl.suffix);
          if (derived) {
            kpis.push(buildDerivedKpi(kpiTpl, goalId, tenant_id, normalizedDomain, derived));
            continue;
          }

          kpis.push(buildDefinitionKpi(kpiTpl, goalId, tenant_id, normalizedDomain));
        }
      }
    }

    for (const row of persistedGoals) {
      if (consumedGoalIds.has(row.goal_id)) continue;
      objectives.push(mapPersistedObjective(row, tenant_id, department));
      goals.push(mapPersistedGoal(row, row.goal_id, tenant_id));
    }

    for (const row of persistedKpiRows) {
      if (consumedKpiIds.has(row.kpi_id)) continue;
      const goalId = row.goal_id ?? definitionGoalId(normalizedDomain, "unassigned");
      kpis.push(resolveKpiFromPersisted(row, tenant_id, goalId));
      consumedKpiIds.add(row.kpi_id);
    }

    const priorities = this.derivePriorities(objectives, goals, kpis);

    return {
      objectives,
      goals,
      kpis,
      priorities,
    };
  }

  /**
   * Resolve first-class canonical KPI records for this tenant/domain.
   *
   * Additive + degrade-honestly: the records come from an optional env seam so
   * this never breaks callers that don't provide one. Supported seams:
   *  - env.canonicalKpiRecords: CanonicalKpiRecordInput[]  (static injection / tests)
   *  - env.getCanonicalKpiRecords(request): Promise<...> | ...  (resolver fn)
   * If neither is present (or it throws), we return [] — no fabrication.
   */
  private async resolveCanonicalKpiRecords(
    request: LegacyProjectionRequest
  ): Promise<CanonicalKpiRecordInput[]> {
    try {
      const env = this.env || {};
      if (typeof env.getCanonicalKpiRecords === "function") {
        const result = await env.getCanonicalKpiRecords(request);
        return Array.isArray(result) ? (result as CanonicalKpiRecordInput[]) : [];
      }
      if (Array.isArray(env.canonicalKpiRecords)) {
        return env.canonicalKpiRecords as CanonicalKpiRecordInput[];
      }
    } catch (err) {
      console.warn("[BusinessContextEnricher] canonical KPI resolve failed:", err);
    }
    return [];
  }

  /**
   * Fetch persisted goals from the Pipeline read binding (spine.goal).
   */
  private async fetchPersistedGoals(tenantId: string): Promise<PersistedGoalRow[]> {
    const pipeline = (this.env as Record<string, unknown> | undefined)?.PIPELINE as
      | { fetch?: (url: string, init?: RequestInit) => Promise<Response> }
      | undefined;
    if (!pipeline || typeof pipeline.fetch !== "function" || !tenantId) {
      return [];
    }

    try {
      const res = await pipeline.fetch("http://internal/v1/spine/goals?limit=200", {
        headers: {
          "x-tenant-id": tenantId,
          "cf-worker": "projection-engine",
        },
      });
      if (!res.ok) return [];
      const body: any = await res.json();
      const rows: PersistedGoalRow[] = Array.isArray(body) ? body : body.goals || body.data || [];
      return rows;
    } catch (err) {
      console.warn("[BusinessContextEnricher] Persisted goal fetch failed:", err);
      return [];
    }
  }

  /**
   * Fetch first-class KPI rows from Pipeline (spine.kpi_records).
   */
  private async fetchFirstClassKpiRows(tenantId: string): Promise<PersistedKpiRow[]> {
    const pipeline = (this.env as Record<string, unknown> | undefined)?.PIPELINE as
      | { fetch?: (url: string, init?: RequestInit) => Promise<Response> }
      | undefined;
    if (!pipeline || typeof pipeline.fetch !== "function" || !tenantId) {
      return [];
    }

    try {
      const res = await pipeline.fetch("http://internal/v1/spine/kpis?limit=200", {
        headers: {
          "x-tenant-id": tenantId,
          "cf-worker": "projection-engine",
        },
      });
      if (!res.ok) return [];
      const body: any = await res.json();
      const rows: PersistedKpiRow[] = Array.isArray(body) ? body : body.kpis || body.data || [];
      return rows;
    } catch (err) {
      console.warn("[BusinessContextEnricher] First-class KPI fetch failed:", err);
      return [];
    }
  }

  private resolveDomain(department?: string): string {
    if (!department) return "BIZOPS";
    const slug = department.toLowerCase().trim();
    return BusinessContextEnricher.DOMAIN_MAP[slug] || department.toUpperCase();
  }

  /**
   * Evidence-backed deterministic derivations from assembled Spine entities.
   * These are factual only when underlying entity evidence exists.
   */
  private computeEntityDerivedMetrics(entities: SpineEntity[]): EntityDerivedMetric[] {
    const live = this.computeLiveEntityMetrics(entities);
    const derived: EntityDerivedMetric[] = [];

    if (live.pipelineValue > 0) {
      derived.push({
        metric_key: "pipeline_value",
        current_value: live.pipelineValue,
        provenance: {
          source: "derived",
          derived_from: "entity:deal:aggregate",
          evidence: "sum(deal.amount) from assembled entities",
        },
      });
    }

    if (live.winRate !== null) {
      derived.push({
        metric_key: "win_rate",
        current_value: live.winRate,
        provenance: {
          source: "derived",
          derived_from: "entity:deal:closed_ratio",
          evidence: "closed_won / (closed_won + closed_lost)",
        },
      });
    }

    if (live.averageHealthScore > 0) {
      derived.push({
        metric_key: "customer_health_score",
        current_value: live.averageHealthScore,
        provenance: {
          source: "derived",
          derived_from: "entity:account:health_average",
          evidence: "average(account.health_score)",
        },
      });
    }

    if (live.overdueInvoicesAmount > 0) {
      derived.push({
        metric_key: "overdue_ar",
        current_value: live.overdueInvoicesAmount,
        provenance: {
          source: "derived",
          derived_from: "entity:invoice:overdue_sum",
          evidence: "sum(invoice.amount where status=overdue)",
        },
      });
    }

    return derived;
  }

  private computeLiveEntityMetrics(entities: SpineEntity[]): {
    pipelineValue: number;
    winRate: number | null;
    averageHealthScore: number;
    overdueInvoicesAmount: number;
  } {
    let pipelineValue = 0;
    let closedWonCount = 0;
    let closedLostCount = 0;

    let totalHealth = 0;
    let healthCount = 0;

    let overdueInvoicesAmount = 0;

    for (const entity of entities) {
      const type = (entity.entity_type || "").toLowerCase();
      const rawMeta = (entity as any).metadata;
      const meta =
        typeof rawMeta === "string"
          ? (() => {
              try {
                return JSON.parse(rawMeta) as Record<string, unknown>;
              } catch {
                return {};
              }
            })()
          : (rawMeta as Record<string, unknown>) || {};

      if (type === "deal" || type === "opportunity") {
        const amount = Number(
          (entity as any).amount ?? (entity as any).value ?? meta.amount ?? meta.value ?? 0
        );
        if (Number.isFinite(amount) && amount > 0) {
          pipelineValue += amount;
        }

        const stage = String((entity as any).stage ?? meta.stage ?? "").toLowerCase();
        if (stage.includes("won") || stage === "closed_won") {
          closedWonCount++;
        } else if (stage.includes("lost") || stage === "closed_lost") {
          closedLostCount++;
        }
      }

      if (type === "account") {
        const score = Number((entity as any).health_score ?? meta.health_score ?? 0);
        if (Number.isFinite(score) && score > 0) {
          totalHealth += score;
          healthCount++;
        }
      }

      if (type === "invoice") {
        const status = String((entity as any).status ?? meta.status ?? "").toLowerCase();
        const amount = Number((entity as any).amount ?? meta.amount ?? 0);
        if (status.includes("overdue") && Number.isFinite(amount)) {
          overdueInvoicesAmount += amount;
        }
      }
    }

    const totalClosed = closedWonCount + closedLostCount;
    const winRate = totalClosed > 0 ? Math.round((closedWonCount / totalClosed) * 100) : null;
    const averageHealthScore = healthCount > 0 ? Math.round(totalHealth / healthCount) : 0;

    return {
      pipelineValue,
      winRate,
      averageHealthScore,
      overdueInvoicesAmount,
    };
  }

  private derivePriorities(
    _objectives: BusinessObjective[],
    goals: BusinessGoal[],
    kpis: BusinessKPI[]
  ): string[] {
    const priorities: string[] = [];

    const laggingKPIs = kpis.filter((k) => isKpiLagging(k));
    for (const kpi of laggingKPIs) {
      priorities.push(
        `Address at-risk metric: ${kpi.name} (current: ${kpi.current_value}${kpi.unit ?? ""}, target: ${kpi.target_value}${kpi.unit ?? ""})`
      );
    }

    const atRiskGoals = goals.filter((g) => g.status === "at_risk");
    for (const goal of atRiskGoals) {
      priorities.push(`Recover goal: ${goal.name}`);
    }

    const missingData = kpis.filter((k) => k.value_state === "source_required").length;
    if (missingData > 0) {
      priorities.push(`Connect sources for ${missingData} expected KPI definition(s) without observations`);
    }

    if (priorities.length === 0) {
      priorities.push("Maintain trajectory across all core operational objectives");
    }

    return priorities;
  }
}
