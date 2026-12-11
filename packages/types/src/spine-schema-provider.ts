/**
 * Spine Schema Provider
 *
 * Formula: Functional Category + Connector ⇒ Capabilities ⇒ Business Objects ⇒ Merge Fields
 *
 * Takes a (category, connector) pair and derives the complete schema:
 * - What capabilities are unlocked
 * - What business objects are needed
 * - What merge fields compose those objects
 *
 * Result: an adaptive schema tailored to this exact operational context.
 */

import type {
  FieldRole,
  DerivedFieldDefinition,
  KPIDefinition,
  GoalDefinition,
} from "./merge-fields";
import { DERIVED_FIELD_REGISTRY, KPI_REGISTRY, GOAL_REGISTRY } from "./merge-fields";

export type FunctionalCategory = "sales" | "cs" | "finance" | "support" | "hr" | "ops";
export type ConnectorName = string;

/**
 * Connector-level merge field definition
 * Maps connector source fields to canonical fields (before entity-specific binding)
 */
export interface ConnectorMergeField {
  canonical: string;
  sources: string[];
  role: FieldRole;
}

/**
 * Capability requirement specification
 * What a capability needs to operate
 */
export interface CapabilityRequirement {
  id: string;
  name: string;
  description: string;
  required_business_objects: string[];
  required_merge_fields: string[];
  inputs: Record<string, string>;
  outputs: Record<string, string>;
}

/**
 * Business object requirement specification
 * What business objects need to exist for a capability
 */
export interface BusinessObjectRequirement {
  id: string;
  entity_type: string;
  required_merge_fields: string[];
  description: string;
}

/**
 * Schema mapping for (category, connector) pair
 * Declares: capabilities → business objects → merge fields
 */
export interface CategoryConnectorSchemaMap {
  category: FunctionalCategory;
  connector: ConnectorName;
  capabilities: CapabilityRequirement[];
  business_objects: BusinessObjectRequirement[];
  merge_fields: ConnectorMergeField[];
}

/**
 * Complete resolved schema for a (category, connector) pair
 */
export interface ResolvedSpineSchema {
  category: FunctionalCategory;
  connector: ConnectorName;
  capabilities: CapabilityRequirement[];
  business_objects: BusinessObjectRequirement[];
  merge_fields: ConnectorMergeField[];
  entity_types: string[];
  entity_type_fields: Record<string, string[]>;

  // Universal Semantic Field System extensions
  derived_fields: DerivedFieldDefinition[];
  kpis: KPIDefinition[];
  goals: GoalDefinition[];
}

/**
 * Schema definitions following the formula:
 * Category + Connector → Capabilities → Business Objects → Merge Fields
 */
const SCHEMA_MAPPINGS: Record<string, Record<string, CategoryConnectorSchemaMap>> = {
  sales: {
    freshsales: {
      category: "sales",
      connector: "freshsales",
      capabilities: [
        {
          id: "qualify-lead",
          name: "Qualify Lead",
          description: "Score leads by ICP fit, engagement, and company signals",
          required_business_objects: ["lead", "contact"],
          required_merge_fields: [
            "fit_score",
            "engagement_score",
            "seniority",
            "company_size",
            "lead_score",
          ],
          inputs: {
            lead: "Lead entity with merge fields",
            contact: "Contact with seniority, company",
          },
          outputs: {
            qualification_score: "0-100 score",
            action: "call | email | skip",
          },
        },
        {
          id: "advance-deal",
          name: "Advance Deal",
          description: "Move deal stage based on engagement and buying signals",
          required_business_objects: ["opportunity", "contact"],
          required_merge_fields: ["stage", "champion_engaged", "budget_confirmed", "days_in_stage"],
          inputs: {
            opportunity: "Deal with current stage",
            contact: "Champion contact",
          },
          outputs: {
            next_stage: "Recommended next stage",
            risk: "Stalled or at-risk flag",
          },
        },
        {
          id: "forecast-revenue",
          name: "Forecast Revenue",
          description: "Pipeline forecast based on stage, probability, close date",
          required_business_objects: ["opportunity"],
          required_merge_fields: ["stage", "value", "probability", "close_date", "owner"],
          inputs: {
            opportunities: "All opportunities in pipeline",
          },
          outputs: {
            forecast: "Revenue forecast by period",
            confidence: "Forecast confidence",
          },
        },
      ],
      business_objects: [
        {
          id: "lead",
          entity_type: "lead",
          required_merge_fields: [
            "fit_score",
            "engagement_score",
            "lead_score",
            "seniority",
            "company_size",
            "industry",
            "last_activity_date",
          ],
          description: "Lead prospect before CRM opportunity",
        },
        {
          id: "opportunity",
          entity_type: "opportunity",
          required_merge_fields: [
            "stage",
            "value",
            "probability",
            "close_date",
            "owner",
            "champion_contact",
            "days_in_stage",
            "stalled_flag",
          ],
          description: "Deal in pipeline",
        },
        {
          id: "contact",
          entity_type: "contact",
          required_merge_fields: [
            "email",
            "title",
            "seniority",
            "decision_maker",
            "engagement_score",
          ],
          description: "Contact person",
        },
      ],
      merge_fields: [
        {
          canonical: "fit_score",
          sources: ["freshsales.custom_fit_score", "apollo.fit_score"],
          role: "score",
        },
        {
          canonical: "engagement_score",
          sources: ["gmail.engagement_score", "apollo.email_engagement"],
          role: "score",
        },
        {
          canonical: "lead_score",
          sources: ["freshsales.lead_score", "apollo.lead_score"],
          role: "score",
        },
        { canonical: "stage", sources: ["freshsales.deal_stage", "deal_status"], role: "stage" },
        { canonical: "value", sources: ["freshsales.amount", "deal_value"], role: "monetary" },
        {
          canonical: "probability",
          sources: ["freshsales.probability", "deal_probability"],
          role: "score",
        },
        {
          canonical: "close_date",
          sources: ["freshsales.close_date", "expected_close"],
          role: "temporal",
        },
        { canonical: "owner", sources: ["freshsales.owner_id", "assigned_to"], role: "identity" },
        {
          canonical: "seniority",
          sources: ["apollo.seniority", "contact_level"],
          role: "category",
        },
        {
          canonical: "company_size",
          sources: ["apollo.company_size", "employee_count"],
          role: "count",
        },
        {
          canonical: "industry",
          sources: ["apollo.industry", "company_industry"],
          role: "category",
        },
        {
          canonical: "days_in_stage",
          sources: ["freshsales.days_in_stage", "stage_duration"],
          role: "recency",
        },
        {
          canonical: "last_activity_date",
          sources: ["freshsales.last_activity", "last_touched"],
          role: "recency",
        },
        {
          canonical: "champion_engaged",
          sources: ["freshsales.primary_contact_engaged", "key_contact_active"],
          role: "status",
        },
        {
          canonical: "budget_confirmed",
          sources: ["freshsales.budget_status", "has_budget"],
          role: "status",
        },
        { canonical: "stalled_flag", sources: ["derived_stalled"], role: "status" },
      ],
    },
    apollo: {
      category: "sales",
      connector: "apollo",
      capabilities: [
        {
          id: "find-prospects",
          name: "Find Prospects",
          description: "Identify ICP-matching prospects via intent and firmographic signals",
          required_business_objects: ["lead", "account"],
          required_merge_fields: [
            "fit_score",
            "intent_signals",
            "company_size",
            "industry",
            "growth_signals",
          ],
          inputs: {
            filters: "ICP criteria",
          },
          outputs: {
            prospects: "List of matching leads",
            total_addressable_market: "TAM in target segment",
          },
        },
      ],
      business_objects: [
        {
          id: "lead",
          entity_type: "lead",
          required_merge_fields: [
            "fit_score",
            "email",
            "linkedin_url",
            "seniority",
            "company_size",
            "industry",
            "intent_signals",
          ],
          description: "Prospect lead",
        },
        {
          id: "account",
          entity_type: "account",
          required_merge_fields: [
            "domain",
            "company_size",
            "industry",
            "revenue_range",
            "funding_stage",
            "growth_signals",
            "technologies",
          ],
          description: "Account/company",
        },
      ],
      merge_fields: [
        { canonical: "fit_score", sources: ["apollo.fit_score"], role: "score" },
        { canonical: "email", sources: ["apollo.email", "verified_email"], role: "identity" },
        { canonical: "linkedin_url", sources: ["apollo.linkedin_url"], role: "identity" },
        { canonical: "seniority", sources: ["apollo.seniority", "job_level"], role: "category" },
        {
          canonical: "company_size",
          sources: ["apollo.company_size", "employee_count"],
          role: "category",
        },
        { canonical: "industry", sources: ["apollo.industry"], role: "category" },
        {
          canonical: "intent_signals",
          sources: ["apollo.intent_topics", "buying_signals"],
          role: "score",
        },
        {
          canonical: "domain",
          sources: ["apollo.company_domain", "company_website_domain"],
          role: "identity",
        },
        {
          canonical: "revenue_range",
          sources: ["apollo.company_annual_revenue"],
          role: "monetary",
        },
        { canonical: "funding_stage", sources: ["apollo.funding_stage"], role: "category" },
        {
          canonical: "growth_signals",
          sources: ["apollo.hiring_growth", "funding_alerts"],
          role: "score",
        },
        { canonical: "technologies", sources: ["apollo.technologies_used"], role: "category" },
      ],
    },
  },
  cs: {
    razorpay: {
      category: "cs",
      connector: "razorpay",
      capabilities: [
        {
          id: "monitor-health",
          name: "Monitor Customer Health",
          description: "Track subscription, usage, and payment health per customer",
          required_business_objects: ["account", "subscription"],
          required_merge_fields: ["mrr", "payment_status", "usage_trend", "subscription_status"],
          inputs: {
            account: "Customer account",
          },
          outputs: {
            health_score: "0-100 health score",
            risk_signals: "Array of risk indicators",
          },
        },
      ],
      business_objects: [
        {
          id: "account",
          entity_type: "account",
          required_merge_fields: ["mrr", "payment_status", "renewal_date", "health_score"],
          description: "Customer account",
        },
        {
          id: "subscription",
          entity_type: "subscription",
          required_merge_fields: ["subscription_id", "mrr", "payment_status", "renewal_date"],
          description: "Active subscription",
        },
      ],
      merge_fields: [
        {
          canonical: "mrr",
          sources: ["razorpay.recurring_amount", "subscription_monthly"],
          role: "monetary",
        },
        {
          canonical: "payment_status",
          sources: ["razorpay.payment_status", "invoice_status"],
          role: "status",
        },
        {
          canonical: "renewal_date",
          sources: ["razorpay.renewal_date", "next_billing"],
          role: "temporal",
        },
        {
          canonical: "subscription_status",
          sources: ["razorpay.subscription_status"],
          role: "status",
        },
        {
          canonical: "days_overdue",
          sources: ["razorpay.days_overdue", "payment_delay"],
          role: "recency",
        },
        { canonical: "health_score", sources: ["derived_health"], role: "score" },
      ],
    },
  },
  finance: {
    razorpay: {
      category: "finance",
      connector: "razorpay",
      capabilities: [
        {
          id: "prioritize-collections",
          name: "Prioritize Collections",
          description: "Rank overdue invoices by collection likelihood and risk",
          required_business_objects: ["invoice", "payment"],
          required_merge_fields: [
            "payment_status",
            "days_overdue",
            "payment_history",
            "account_health",
          ],
          inputs: {
            invoices: "Array of invoices",
          },
          outputs: {
            priority_list: "Ranked invoices by collection priority",
            collection_strategy: "Suggested collection approach",
          },
        },
        {
          id: "forecast-cash-flow",
          name: "Forecast Cash Flow",
          description: "Predict cash runway based on subscription, payments, churn",
          required_business_objects: ["subscription", "account"],
          required_merge_fields: ["mrr", "payment_status", "churn_risk", "runway_days"],
          inputs: {
            subscriptions: "All active subscriptions",
          },
          outputs: {
            cash_runway_months: "Months of cash runway",
            churn_risk: "Risk of revenue loss",
          },
        },
      ],
      business_objects: [
        {
          id: "invoice",
          entity_type: "invoice",
          required_merge_fields: [
            "invoice_id",
            "amount",
            "payment_status",
            "days_overdue",
            "customer",
          ],
          description: "Invoice",
        },
        {
          id: "payment",
          entity_type: "payment",
          required_merge_fields: ["payment_id", "amount", "payment_status", "payment_date"],
          description: "Payment record",
        },
        {
          id: "subscription",
          entity_type: "subscription",
          required_merge_fields: ["subscription_id", "mrr", "payment_status", "churn_risk"],
          description: "Subscription for forecasting",
        },
      ],
      merge_fields: [
        { canonical: "amount", sources: ["razorpay.amount", "invoice_amount"], role: "monetary" },
        {
          canonical: "payment_status",
          sources: ["razorpay.status", "invoice_status"],
          role: "status",
        },
        {
          canonical: "days_overdue",
          sources: ["razorpay.days_since_due", "payment_delay"],
          role: "recency",
        },
        {
          canonical: "payment_history",
          sources: ["razorpay.payment_history", "on_time_rate"],
          role: "score",
        },
        { canonical: "mrr", sources: ["razorpay.recurring_amount"], role: "monetary" },
        { canonical: "churn_risk", sources: ["derived_churn"], role: "score" },
        { canonical: "runway_days", sources: ["derived_runway"], role: "count" },
      ],
    },
  },
};

/**
 * Get the complete resolved schema for a (category, connector) pair
 *
 * Follows the formula:
 * Category + Connector → Capabilities → Business Objects → Merge Fields
 *
 * Extended with Universal Semantic Field System:
 * - Derived fields (calculated from raw data)
 * - KPIs (business metrics)
 * - Goals (organizational objectives)
 */
export function getSpineSchema(
  category: FunctionalCategory,
  connector: ConnectorName
): ResolvedSpineSchema {
  const mapping = SCHEMA_MAPPINGS[category]?.[connector];
  if (!mapping) {
    throw new Error(`No schema mapping for category="${category}", connector="${connector}"`);
  }

  // Extract unique entity types from business objects
  const entity_types = mapping.business_objects.map((bo) => bo.entity_type);

  // Build entity_type → fields map
  const entity_type_fields: Record<string, string[]> = {};
  for (const bo of mapping.business_objects) {
    entity_type_fields[bo.entity_type] = bo.required_merge_fields;
  }

  // Get derived fields for these entity types
  const derived_fields = DERIVED_FIELD_REGISTRY.filter((df) =>
    entity_types.includes(df.entityType)
  );

  // Get KPIs that use fields from these entity types
  const allFields = [
    ...mapping.merge_fields.map((mf) => mf.canonical),
    ...derived_fields.map((df) => df.canonical),
  ];
  const kpis = KPI_REGISTRY.filter((kpi) =>
    kpi.contributing_fields.some((f) => allFields.includes(f))
  );

  // Get goals that use these KPIs
  const kpiIds = kpis.map((kpi) => kpi.id);
  const goals = GOAL_REGISTRY.filter((goal) =>
    goal.contributing_kpis.some((kpi) => kpiIds.includes(kpi))
  );

  return {
    category: mapping.category,
    connector: mapping.connector,
    capabilities: mapping.capabilities,
    business_objects: mapping.business_objects,
    merge_fields: mapping.merge_fields,
    entity_types,
    entity_type_fields,
    derived_fields,
    kpis,
    goals,
  };
}

/**
 * Get all capabilities for a (category, connector) pair
 */
export function getCapabilities(
  category: FunctionalCategory,
  connector: ConnectorName
): CapabilityRequirement[] {
  const schema = getSpineSchema(category, connector);
  return schema.capabilities;
}

/**
 * Get all business objects for a (category, connector) pair
 */
export function getBusinessObjects(
  category: FunctionalCategory,
  connector: ConnectorName
): BusinessObjectRequirement[] {
  const schema = getSpineSchema(category, connector);
  return schema.business_objects;
}

/**
 * Get merge fields for a specific entity type and connector
 */
export function getMergeFields(
  category: FunctionalCategory,
  connector: ConnectorName,
  entity_type?: string
): ConnectorMergeField[] {
  const schema = getSpineSchema(category, connector);
  if (!entity_type) {
    return schema.merge_fields;
  }

  const bo = schema.business_objects.find((b) => b.entity_type === entity_type);
  if (!bo) return [];

  // Return only merge fields needed for this entity type
  return schema.merge_fields.filter((mf) => bo.required_merge_fields.includes(mf.canonical));
}

/**
 * Validate a record against the resolved schema for (category, connector, entity_type)
 */
export function validateRecordAgainstSchema(
  record: Record<string, any>,
  category: FunctionalCategory,
  connector: ConnectorName,
  entity_type: string
): { valid: boolean; missing_fields: string[] } {
  try {
    const schema = getSpineSchema(category, connector);
    const bo = schema.business_objects.find((b) => b.entity_type === entity_type);

    if (!bo) {
      return { valid: false, missing_fields: [`Unknown entity type: ${entity_type}`] };
    }

    const missing = bo.required_merge_fields.filter((field) => record[field] === undefined);

    return {
      valid: missing.length === 0,
      missing_fields: missing,
    };
  } catch (error) {
    return {
      valid: false,
      missing_fields: [error instanceof Error ? error.message : "Unknown error"],
    };
  }
}
