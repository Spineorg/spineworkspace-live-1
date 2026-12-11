/**
 * Fixed Base Account Schema & Domain Satellite Contracts
 *
 * Implements Canon 6.1 and 05-SPINE-SCHEMA-BUSINESS-CONTEXT-STANDARD:
 * - Account as the Universal Gravitational Anchor
 * - Fixed invariant base fields and cross-system external ID maps
 * - Core enterprise KPIs
 * - Invariant validation rules
 */

export type AccountLifecycleStage =
  | "lead"
  | "opportunity"
  | "customer"
  | "churned"
  | "partner"
  | "vendor";

export type AccountHealthCategory = "critical" | "at_risk" | "healthy" | "champion";

export type PaymentStatus = "current" | "overdue" | "grace_period" | "defaulted";

/**
 * Cross-system external IDs, keyed by connector identity.
 *
 * Canonical-law repair (GATE-08 / RCC-NORM-01 AC3): the canonical schema never
 * carries provider-named columns (`salesforce_id`, `hubspot_id`, …) — that would
 * let a provider schema determine the internal business model. Keys are the
 * connector/binding identity that owns the external record (e.g. the ConnectionBinding's
 * provider slug); values are that source's external id. Provider names are *values*
 * of the key, never schema members.
 */
export interface ExternalSystemIdMap {
  [connector_key: string]: string | undefined;
}

/**
 * Core enterprise KPIs computed and preserved at the Account level.
 */
export interface BaseAccountKPIs {
  // ── 1. Revenue & Commercial ──
  arr?: number;
  mrr?: number;
  contract_value?: number;
  pipeline_open_value?: number;
  win_probability?: number;
  expansion_potential_value?: number;
  days_to_renewal?: number;
  renewal_date?: string;
  sales_cycle_days?: number;

  // ── 2. Customer Success & Health ──
  health_score?: number; // 0 to 100
  health_category?: AccountHealthCategory;
  health_trend?: "improving" | "stable" | "declining";
  churn_risk_score?: number; // 0.0 to 1.0
  onboarding_progress_percent?: number; // 0 to 100
  time_to_value_days?: number;
  csm_sentiment_score?: number; // 1 to 5
  last_qbr_date?: string;
  next_qbr_date?: string;
  stakeholder_alignment_score?: number; // 0 to 100

  // ── 3. Customer Support ──
  open_tickets_count: number;
  unresolved_critical_incidents: number;
  avg_resolution_time_hrs?: number;
  first_response_sla_breached_count?: number;
  csat_score?: number; // 0 to 100 or 1 to 5
  escalation_count_30d?: number;

  // ── 4. Product Usage & Adoption ──
  active_users_30d?: number;
  active_users_7d?: number;
  dau_to_mau_ratio?: number;
  license_utilization_rate?: number; // active / purchased
  product_adoption_rate?: number; // 0.0 to 1.0
  key_workflow_completions_30d?: number;
  product_usage_trend?: "growing" | "stable" | "declining";

  // ── 5. Finance & Billing ──
  payment_status?: PaymentStatus;
  overdue_invoice_count?: number;
  total_overdue_amount?: number;
  days_sales_outstanding?: number;
  payment_method_valid?: boolean;
  gross_margin_percent?: number;
  lifetime_value?: number;

  // ── 6. Engagement & Context ──
  net_promoter_score?: number;
  last_activity_date?: string;
  days_since_last_interaction?: number;
  meeting_count_30d?: number;
  slack_message_volume_30d?: number;
  executive_sponsor_engaged?: boolean;
  champion_identified?: boolean;
  sentiment_score_30d?: number; // -1.0 to 1.0
}

/**
 * Standard foreign references to core domain entities attached to this Account.
 */
export interface BaseDomainRelations {
  contact_ids: string[];
  opportunity_ids: string[];
  ticket_ids: string[];
  incident_ids: string[];
  invoice_ids: string[];
  subscription_ids: string[];
  work_item_ids: string[]; // Jira/Linear issues
  communication_thread_ids: string[]; // Slack/Email threads
  decision_ids: string[]; // AI/Human decisions
}

/**
 * Namespace-isolated domain extension container for adaptive growth.
 */
export interface DomainExtension {
  connector_source: string;
  schema_version: string;
  last_updated_at: string;
  attributes: Record<string, unknown>;
  provenance?: {
    raw_payload_id?: string;
    confidence_score?: number;
  };
}

/**
 * Invariant Fixed Base Account Entity
 */
export interface BaseAccount {
  /** Canonical Spine UUID */
  id: string;
  /** Root partition key */
  tenant_id: string;
  /** Legal or primary operating name */
  name: string;
  /** Primary web domain used for entity deduplication */
  domain: string;
  /** Current account lifecycle stage */
  lifecycle_stage: AccountLifecycleStage;
  /** Primary owner (e.g. AE, CSM, Account Owner) */
  owner_id?: string;
  /** Customer Success Manager ID */
  csm_id?: string;
  /** Executive Sponsor Person ID */
  executive_sponsor_id?: string;
  /** Source tools external ID mapping */
  external_ids: ExternalSystemIdMap;
  /** Computed core KPIs */
  kpis: BaseAccountKPIs;
  /** Standard domain satellite links */
  relations: BaseDomainRelations;
  /** Adaptive extensions bag (namespaced by connector or domain) */
  extensions: Record<string, DomainExtension>;
  /** Timestamps */
  created_at: string;
  updated_at: string;
}

/**
 * Validation error thrown when base schema invariants are breached.
 */
export class SchemaInvarianceViolationError extends Error {
  constructor(
    public readonly violation: string,
    public readonly details?: unknown
  ) {
    super(`[SchemaInvarianceViolation] ${violation}`);
    this.name = "SchemaInvarianceViolationError";
  }
}

/**
 * Validates that an Account conforms to all invariant base rules.
 */
export function validateBaseAccountInvariants(account: Partial<BaseAccount>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!account.id || typeof account.id !== "string") {
    errors.push("Account invariant breach: id must be a non-empty string");
  }
  if (!account.tenant_id || typeof account.tenant_id !== "string") {
    errors.push("Account invariant breach: tenant_id must be a non-empty string");
  }
  if (!account.name || typeof account.name !== "string") {
    errors.push("Account invariant breach: name must be a non-empty string");
  }
  if (!account.domain || typeof account.domain !== "string") {
    errors.push("Account invariant breach: domain must be a non-empty string");
  }
  if (!account.lifecycle_stage) {
    errors.push("Account invariant breach: lifecycle_stage is required");
  }
  if (!account.external_ids || typeof account.external_ids !== "object") {
    errors.push("Account invariant breach: external_ids must be an object");
  }
  if (!account.kpis || typeof account.kpis !== "object") {
    errors.push("Account invariant breach: kpis must be an object");
  } else {
    if (typeof account.kpis.open_tickets_count !== "number") {
      errors.push("Account invariant breach: kpis.open_tickets_count must be a number");
    }
    if (typeof account.kpis.unresolved_critical_incidents !== "number") {
      errors.push("Account invariant breach: kpis.unresolved_critical_incidents must be a number");
    }
  }
  if (!account.relations || typeof account.relations !== "object") {
    errors.push("Account invariant breach: relations must be an object");
  }
  if (!account.extensions || typeof account.extensions !== "object") {
    errors.push("Account invariant breach: extensions bag must be an object");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Factory helper to construct a valid BaseAccount with default invariants.
 */
export function createBaseAccount(params: {
  id: string;
  tenant_id: string;
  name: string;
  domain: string;
  lifecycle_stage: AccountLifecycleStage;
  owner_id?: string;
  csm_id?: string;
  external_ids?: ExternalSystemIdMap;
  kpis?: Partial<BaseAccountKPIs>;
}): BaseAccount {
  const now = new Date().toISOString();

  const account: BaseAccount = {
    id: params.id,
    tenant_id: params.tenant_id,
    name: params.name,
    domain: params.domain.toLowerCase().trim(),
    lifecycle_stage: params.lifecycle_stage,
    owner_id: params.owner_id,
    csm_id: params.csm_id,
    external_ids: params.external_ids ?? {},
    kpis: {
      open_tickets_count: 0,
      unresolved_critical_incidents: 0,
      ...params.kpis,
    },
    relations: {
      contact_ids: [],
      opportunity_ids: [],
      ticket_ids: [],
      incident_ids: [],
      invoice_ids: [],
      subscription_ids: [],
      work_item_ids: [],
      communication_thread_ids: [],
      decision_ids: [],
    },
    extensions: {},
    created_at: now,
    updated_at: now,
  };

  const validation = validateBaseAccountInvariants(account);
  if (!validation.valid) {
    throw new SchemaInvarianceViolationError(
      "Failed to construct valid BaseAccount: " + validation.errors.join("; ")
    );
  }

  return account;
}
