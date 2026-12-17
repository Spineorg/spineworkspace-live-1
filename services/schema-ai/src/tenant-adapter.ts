/**
 * Schema AI — Tenant-Aware Schema Adapter
 *
 * Adapts normalized schemas based on tenant context:
 * - Industry-specific lifecycle events
 * - Goal-driven automations
 * - Milestone tracking
 * - Needs-based prioritization
 */

import type {
  TenantContext,
  NormalizedEntityType,
  NormalizedCapability,
  LifecycleEvent,
  IndustryVertical,
} from "./types.js";

// ─── Industry-Specific Lifecycle Events ────────────────────────

const INDUSTRY_LIFECYCLE_EVENTS: Record<IndustryVertical, LifecycleEvent[]> = {
  saas: [
    {
      id: "saas-trial-expiry",
      name: "Trial Expiry Warning",
      entityType: "account",
      trigger: { type: "time_based", field: "trial_end", operator: "lt", schedule: "7d_before" },
      actions: [{ type: "notify", target: "owner", parameters: { template: "trial_expiry" } }],
      conditions: [{ field: "status", operator: "eq", value: "trial" }],
      priority: "high",
      industrySpecific: true,
    },
    {
      id: "saas-churn-risk",
      name: "Churn Risk Detection",
      entityType: "account",
      trigger: { type: "field_change", field: "health_score", operator: "lt", value: 40 },
      actions: [
        { type: "score", target: "churn_risk", parameters: { model: "churn_predictor" } },
        { type: "route", target: "cs_team", parameters: { priority: "high" } },
      ],
      conditions: [{ field: "mrr", operator: "gt", value: 1000 }],
      priority: "critical",
      industrySpecific: true,
    },
  ],
  ecommerce: [
    {
      id: "ecom-order-fulfillment",
      name: "Order Fulfillment Tracking",
      entityType: "order",
      trigger: { type: "field_change", field: "status", operator: "eq", value: "paid" },
      actions: [
        { type: "create", target: "fulfillment_task", parameters: {} },
        { type: "notify", target: "warehouse", parameters: {} },
      ],
      conditions: [{ field: "payment_confirmed", operator: "eq", value: true }],
      priority: "high",
      industrySpecific: true,
    },
    {
      id: "ecom-cart-abandonment",
      name: "Cart Abandonment Recovery",
      entityType: "cart",
      trigger: { type: "time_based", field: "updated_at", operator: "lt", schedule: "1h_after" },
      actions: [
        { type: "notify", target: "customer", parameters: { template: "cart_abandonment" } },
        { type: "score", target: "recovery_probability", parameters: {} },
      ],
      conditions: [{ field: "status", operator: "eq", value: "abandoned" }],
      priority: "medium",
      industrySpecific: true,
    },
  ],
  healthcare: [
    {
      id: "health-patient-followup",
      name: "Patient Follow-up Reminder",
      entityType: "patient",
      trigger: { type: "time_based", field: "next_appointment", schedule: "24h_before" },
      actions: [
        { type: "notify", target: "patient", parameters: { template: "appointment_reminder" } },
      ],
      conditions: [{ field: "status", operator: "eq", value: "active" }],
      priority: "high",
      industrySpecific: true,
    },
  ],
  fintech: [
    {
      id: "fintech-transaction-anomaly",
      name: "Transaction Anomaly Detection",
      entityType: "transaction",
      trigger: { type: "threshold", field: "amount", operator: "gt", value: 10000 },
      actions: [
        { type: "score", target: "fraud_risk", parameters: { model: "anomaly_detector" } },
        { type: "route", target: "compliance", parameters: { priority: "critical" } },
      ],
      conditions: [],
      priority: "critical",
      industrySpecific: true,
    },
  ],
  education: [],
  manufacturing: [],
  "real-estate": [],
  legal: [],
  consulting: [],
  marketing: [],
  media: [],
  nonprofit: [],
  government: [],
  other: [],
};

// ─── Goal-Driven Schema Adaptation ─────────────────────────────

interface GoalSchemaMapping {
  goalPattern: RegExp;
  entityPriority: string[];
  fieldEmphasis: string[];
  lifecycleAdditions: string[];
}

const GOAL_SCHEMA_MAPPINGS: GoalSchemaMapping[] = [
  {
    goalPattern: /revenue|growth|sales|pipeline/i,
    entityPriority: ["opportunity", "deal", "pipeline", "forecast", "revenue"],
    fieldEmphasis: ["amount", "stage", "close_date", "probability", "owner"],
    lifecycleAdditions: ["deal_stage_change", "pipeline_milestone", "revenue_target"],
  },
  {
    goalPattern: /customer|retention|churn|satisfaction/i,
    entityPriority: ["account", "contact", "ticket", "feedback", "nps"],
    fieldEmphasis: ["health_score", "last_activity", "satisfaction", "renewal_date"],
    lifecycleAdditions: ["customer_health_change", "renewal_approaching", "churn_risk"],
  },
  {
    goalPattern: /efficiency|automation|productivity|workflow/i,
    entityPriority: ["task", "workflow", "automation", "process", "metric"],
    fieldEmphasis: ["status", "assignee", "due_date", "completion_rate", "cycle_time"],
    lifecycleAdditions: ["task_overdue", "workflow_bottleneck", "efficiency_drop"],
  },
  {
    goalPattern: /compliance|audit|security|risk/i,
    entityPriority: ["audit_log", "compliance_check", "risk_assessment", "policy"],
    fieldEmphasis: ["status", "severity", "due_date", "owner", "evidence"],
    lifecycleAdditions: ["compliance_violation", "audit_reminder", "risk_escalation"],
  },
];

// ─── Adapter Functions ─────────────────────────────────────────

export function adaptSchemaForTenant(
  entities: NormalizedEntityType[],
  capabilities: NormalizedCapability[],
  context: TenantContext
): {
  entities: NormalizedEntityType[];
  capabilities: NormalizedCapability[];
  lifecycleEvents: LifecycleEvent[];
} {
  // 1. Add industry-specific lifecycle events
  const industryEvents = getIndustryLifecycleEvents(context.industry);

  // 2. Add goal-driven lifecycle events
  const goalEvents = getGoalDrivenEvents(context.goals);

  // 3. Prioritize entities based on goals
  const prioritizedEntities = prioritizeEntitiesByGoals(entities, context.goals);

  // 4. Add milestone tracking events
  const milestoneEvents = getMilestoneEvents(context.milestones);

  // 5. Filter and prioritize capabilities
  const adaptedCapabilities = prioritizeCapabilitiesByNeeds(capabilities, context.needs);

  const allLifecycleEvents = [...industryEvents, ...goalEvents, ...milestoneEvents];

  return {
    entities: prioritizedEntities,
    capabilities: adaptedCapabilities,
    lifecycleEvents: allLifecycleEvents,
  };
}

function getIndustryLifecycleEvents(industry: IndustryVertical): LifecycleEvent[] {
  return INDUSTRY_LIFECYCLE_EVENTS[industry] || [];
}

function getGoalDrivenEvents(goals: string[]): LifecycleEvent[] {
  const events: LifecycleEvent[] = [];

  for (const goal of goals) {
    for (const mapping of GOAL_SCHEMA_MAPPINGS) {
      if (mapping.goalPattern.test(goal)) {
        for (const lifecycleName of mapping.lifecycleAdditions) {
          events.push({
            id: `goal-${lifecycleName}`,
            name: lifecycleName.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
            entityType: "generic",
            trigger: { type: "field_change", field: "status", operator: "changed" },
            actions: [{ type: "notify", target: "owner", parameters: { goal } }],
            conditions: [],
            priority: "medium",
            industrySpecific: false,
          });
        }
      }
    }
  }

  return events;
}

function prioritizeEntitiesByGoals(
  entities: NormalizedEntityType[],
  goals: string[]
): NormalizedEntityType[] {
  const priorityNames = new Set<string>();

  for (const goal of goals) {
    for (const mapping of GOAL_SCHEMA_MAPPINGS) {
      if (mapping.goalPattern.test(goal)) {
        mapping.entityPriority.forEach((name) => priorityNames.add(name.toLowerCase()));
      }
    }
  }

  // Boost priority entities
  return entities.map((e) => ({
    ...e,
    industryRelevance: priorityNames.has(e.name.toLowerCase()) ? 0.9 : 0.5,
  }));
}

function getMilestoneEvents(
  milestones: { id: string; name: string; metrics: string[] }[]
): LifecycleEvent[] {
  return milestones.map((m) => ({
    id: `milestone-${m.id}`,
    name: `Milestone: ${m.name}`,
    entityType: "metric",
    trigger: { type: "threshold", field: m.metrics[0] || "progress", operator: "gt", value: 0.9 },
    actions: [{ type: "notify", target: "owner", parameters: { milestone: m.name } }],
    conditions: [],
    priority: "high",
    industrySpecific: false,
  }));
}

function prioritizeCapabilitiesByNeeds(
  capabilities: NormalizedCapability[],
  needs: string[]
): NormalizedCapability[] {
  const needPatterns = needs.map((n) => new RegExp(n, "i"));

  return capabilities.map((c) => ({
    ...c,
    policy: {
      ...c.policy,
      requiresApproval:
        c.policy.sensitivityLevel === "high" || needPatterns.some((p) => p.test(c.name)),
    },
  }));
}
