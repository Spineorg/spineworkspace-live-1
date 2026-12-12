/**
 * Universal Account Anchor Architecture
 *
 * The Account is the gravitational center of the entire Spine.
 * Every entity, every event, every KPI, every interaction traces back to an Account.
 *
 * Principles:
 * 1. Account is the universal anchor — every table carries account_id
 * 2. Bridge keys connect everything — Linked_Initiative_ID, Linked_Feature_ID, etc.
 * 3. Count everything that happens across an account
 * 4. Connectors connect once in Spine — no duplicate connections through different hosts
 * 5. Connector data flows from Spine, not directly from source systems
 * 6. Progressive data maturation: Stage1 (visibility) → Stage2 (diagnosis) → Stage3 (optimization)
 */

// ─────────────────────────────────────────────────────────────────────────────
// Universal Anchor — Every table extends this
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Universal fields that EVERY canonical table must carry.
 * This is the minimum contract for any record in the Spine.
 */
export interface UniversalAnchor {
  /** Primary key — unique identifier for this record */
  entity_id: string;
  /** THE anchor — which Account does this record belong to? */
  account_id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** Who created this record */
  created_by: string;
  /** Who last modified this record */
  updated_by: string;
  /** When this record was created (ISO-8601) */
  created_at: string;
  /** When this record was last updated (ISO-8601) */
  updated_at: string;
  /** Current lifecycle status */
  status: string;
  /** Source system that produced this record */
  source_system: string;
  /** Source record ID in the originating system */
  source_record_id: string;
}

/**
 * Bridge keys that connect records across domains.
 * Not every record has every bridge key, but the ones it has
 * MUST be accurate — they are the connective tissue.
 */
export interface BridgeKeys {
  /** Link to a strategic initiative */
  linked_initiative_id?: string;
  /** Link to a product feature */
  linked_feature_id?: string;
  /** Link to a sales opportunity */
  linked_opportunity_id?: string;
  /** Link to a support ticket */
  linked_ticket_id?: string;
  /** Link to an engineering issue */
  linked_issue_id?: string;
  /** Link to a contract */
  linked_contract_id?: string;
  /** Link to an invoice */
  linked_invoice_id?: string;
  /** Link to a campaign */
  linked_campaign_id?: string;
  /** Link to a value stream */
  linked_value_stream_id?: string;
  /** Link to a capability */
  linked_capability_id?: string;
  /** Link to an engagement */
  linked_engagement_id?: string;
  /** Link to a risk */
  linked_risk_id?: string;
  /** Link to a decision */
  linked_decision_id?: string;
  /** Link to a work unit */
  linked_work_id?: string;
  /** Link to a person/contact */
  linked_person_id?: string;
  /** Link to an employee */
  linked_employee_id?: string;
  /** Link to a vendor */
  linked_vendor_id?: string;
  /** Link to a process */
  linked_process_id?: string;
  /** Link to a success plan */
  linked_success_plan_id?: string;
  /** Link to a milestone */
  linked_milestone_id?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Account Activity Counter — Count everything that happens across an Account
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Real-time activity counters aggregated at the Account level.
 * Every domain writes to these counters when events occur.
 * This is the "pulse" of the Account.
 */
export interface AccountActivityCounters {
  account_id: string;
  tenant_id: string;
  last_updated: string;

  // ── Commercial Activity ──
  total_opportunities: number;
  open_opportunities: number;
  won_opportunities: number;
  lost_opportunities: number;
  total_pipeline_value_usd: number;
  weighted_pipeline_value_usd: number;
  total_won_revenue_usd: number;
  deals_in_legal_review: number;
  average_deal_cycle_days: number;

  // ── Support Activity ──
  total_tickets: number;
  open_tickets: number;
  escalated_tickets: number;
  sla_breached_tickets: number;
  average_resolution_hours: number;
  tickets_last_30d: number;
  tickets_last_90d: number;

  // ── Engagement Activity ──
  total_engagements: number;
  engagements_last_30d: number;
  engagements_last_90d: number;
  days_since_last_engagement: number;
  qbrs_completed: number;
  next_qbr_date: string | null;

  // ── Product/Feature Activity ──
  features_adopted: number;
  features_available: number;
  feature_adoption_percent: number;
  api_calls_last_30d: number;
  api_error_rate_percent: number;
  integrations_active: number;

  // ── Risk Activity ──
  open_risks: number;
  critical_risks: number;
  risks_last_30d: number;
  risk_score: number;

  // ── Contract/Financial Activity ──
  active_contracts: number;
  contracts_expiring_90d: number;
  total_arr_usd: number;
  total_mrr_usd: number;
  overdue_invoices: number;
  overdue_amount_usd: number;

  // ── Initiative Activity ──
  active_initiatives: number;
  completed_initiatives: number;
  initiatives_at_risk: number;

  // ── Health ──
  health_score: number;
  health_trend: "improving" | "stable" | "declining";
  renewal_date: string | null;
  days_to_renewal: number;
  renewal_risk_level: "low" | "medium" | "high" | "critical";
}

// ─────────────────────────────────────────────────────────────────────────────
// Connector Category & Spine Connection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Connector categories — groups connectors by their function.
 * Once a connector is connected in Spine, all its data flows through Spine.
 * No duplicate connections through different hosts or agents.
 */
export type ConnectorCategory =
  | "crm" // Salesforce, HubSpot, Zoho
  | "support" // Zendesk, Freshdesk, Intercom
  | "billing" // Stripe, Chargebee, Zuora
  | "communication" // Slack, Teams, Email, Zoom
  | "product_analytics" // Mixpanel, Amplitude, Pendo
  | "project_management" // Jira, Linear, Asana
  | "marketing_automation" // Marketo, Mailchimp, Pardot
  | "erp" // NetSuite, SAP, QuickBooks
  | "hris" // BambooHR, Workday, Gusto
  | "document" // Google Drive, Notion, Confluence
  | "code_repository" // GitHub, GitLab, Bitbucket
  | "infrastructure" // AWS, GCP, Azure, Cloudflare
  | "security" // Okta, 1Password, CrowdStrike
  | "custom_api" // Custom integrations
  | "mcp_server" // MCP-based integrations
  | "database" // PostgreSQL, MySQL, MongoDB
  | "data_warehouse" // Snowflake, BigQuery, Redshift
  | "bi_tool" // Looker, Tableau, Metabase
  | "esign" // DocuSign, HelloSign
  | "legal_management" // Ironclad, Juro, ContractPodAi
  | "video" // Loom, Gong, Chorus
  | "survey" // Typeform, SurveyMonkey, Delighted
  | "calendar" // Google Calendar, Calendly
  | "social" // LinkedIn, Twitter, Facebook
  | "payment" // PayPal, Wise, Bill.com
  | "logistics" // ShipStation, Flexport
  | "iot" // IoT platforms
  | "ai_provider" // OpenAI, Anthropic, Google AI
  | "agent_platform" // Agent hosting platforms
  | "other";

/**
 * Connector connection state in Spine.
 * Once connected, data flows through Spine — no direct source queries.
 */
export interface ConnectorConnection {
  /** Unique connector instance ID */
  connection_id: string;
  /**
   * Account this connector serves.
   *
   * @deprecated A connection belongs to a tenant and workspace, not to a
   * customer account (ADR-2026-11-13-03). Which account a record belongs to is
   * decided by entity resolution: see `account-entity-fabric.ts`. Kept so the
   * published type does not break; do not add new readers.
   */
  account_id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** Connector category */
  category: ConnectorCategory;
  /** Specific provider (e.g. "salesforce", "hubspot") */
  provider: string;
  /** Display name */
  display_name: string;
  /** Current connection status */
  status: "connected" | "disconnected" | "error" | "expired" | "pending_auth" | "rate_limited";
  /** When this connector was first connected */
  connected_at: string;
  /** When data was last synced */
  last_sync_at: string;
  /** When data was last successfully synced */
  last_successful_sync_at: string;
  /** Sync frequency in minutes */
  sync_frequency_minutes: number;
  /** Number of records synced */
  records_synced: number;
  /** Last error message if status is error */
  last_error: string | null;
  /** OAuth scopes granted */
  scopes: string[];
  /** Provider-specific configuration */
  config: Record<string, unknown>;
  /** Which domains this connector feeds */
  feeds_domains: string[];
  /** Which tables this connector writes to */
  writes_to_tables: string[];
  /** Host that established this connection (prevents duplicate connections) */
  connected_by_host: string;
  /** Agent that established this connection (if applicable) */
  connected_by_agent: string | null;
  /** Whether this is the primary connector for its category on this account */
  is_primary_for_category: boolean;
}

/**
 * Registry of all connector instances across the tenant.
 * Used to prevent duplicate connections and track data provenance.
 */
export interface ConnectorRegistry {
  tenant_id: string;
  connections: ConnectorConnection[];
  last_updated: string;
}

/**
 * Checks if a connector category is already connected for an account.
 * If connected, data should flow from Spine — no direct source queries.
 */
export function isCategoryConnected(
  registry: ConnectorRegistry,
  account_id: string,
  category: ConnectorCategory
): ConnectorConnection | null {
  return (
    registry.connections.find(
      (c) => c.account_id === account_id && c.category === category && c.status === "connected"
    ) ?? null
  );
}

/**
 * Gets all connected connectors for an account.
 */
export function getAccountConnectors(
  registry: ConnectorRegistry,
  account_id: string
): ConnectorConnection[] {
  return registry.connections.filter(
    (c) => c.account_id === account_id && c.status === "connected"
  );
}

/**
 * Gets which domains are data-complete for an account
 * (i.e. have at least one connected connector feeding them).
 */
export function getDataCompleteDomains(registry: ConnectorRegistry, account_id: string): string[] {
  const connectors = getAccountConnectors(registry, account_id);
  const domains = new Set<string>();
  for (const c of connectors) {
    for (const d of c.feeds_domains) {
      domains.add(d);
    }
  }
  return Array.from(domains);
}

// ─────────────────────────────────────────────────────────────────────────────
// Cross-Domain Trace — Answer "Why?" across departments
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A cross-domain trace connects a chain of events across departments.
 * Example: Feature bug → Support ticket → Health drop → Renewal risk → Revenue impact
 */
export interface CrossDomainTrace {
  trace_id: string;
  account_id: string;
  tenant_id: string;
  /** The originating event */
  origin_entity_id: string;
  origin_domain: string;
  origin_event_type: string;
  /** The chain of connected events */
  chain: TraceLink[];
  /** The final impact */
  impact_type: "revenue" | "health" | "risk" | "retention" | "expansion" | "none";
  impact_value_usd: number;
  /** When the trace was created */
  created_at: string;
  /** Whether this trace has been acted upon */
  acted_upon: boolean;
  /** The recommended action */
  recommended_action: string;
}

export interface TraceLink {
  entity_id: string;
  domain: string;
  entity_type: string;
  event_type: string;
  timestamp: string;
  bridge_key_used: string;
  description: string;
}

/**
 * Builds a cross-domain trace by following bridge keys from an origin event.
 */
export function buildTrace(
  origin_entity_id: string,
  origin_domain: string,
  origin_event_type: string,
  account_id: string,
  chain: TraceLink[],
  impact_type: CrossDomainTrace["impact_type"],
  impact_value_usd: number,
  recommended_action: string
): CrossDomainTrace {
  return {
    trace_id: `trace_${account_id}_${Date.now()}`,
    account_id,
    tenant_id: "", // filled by caller
    origin_entity_id,
    origin_domain,
    origin_event_type,
    chain,
    impact_type,
    impact_value_usd,
    created_at: new Date().toISOString(),
    acted_upon: false,
    recommended_action,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Progressive Data Maturation — Stage1 → Stage2 → Stage3
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Data maturation stage for an Account's domain.
 * Tracks how complete and rich the data is for a given domain on a given account.
 */
export type MaturationStage = "stage1_visibility" | "stage2_diagnosis" | "stage3_optimization";

export interface DomainMaturation {
  account_id: string;
  tenant_id: string;
  domain: string;
  current_stage: MaturationStage;
  /** Which connector categories are connected for this domain */
  connected_categories: ConnectorCategory[];
  /** Which required fields are populated (0.0 - 1.0) */
  field_completeness: number;
  /** Which bridge keys are linked (0.0 - 1.0) */
  bridge_key_coverage: number;
  /** Whether automated data collection is active */
  automation_active: boolean;
  /** Whether AI-derived insights are available */
  ai_insights_available: boolean;
  /** Last assessment date */
  assessed_at: string;
}

/**
 * Determines the maturation stage based on data completeness.
 */
export function determineStage(
  field_completeness: number,
  bridge_key_coverage: number,
  has_automation: boolean,
  has_ai_insights: boolean
): MaturationStage {
  if (
    bridge_key_coverage >= 0.8 &&
    has_automation &&
    has_ai_insights &&
    field_completeness >= 0.7
  ) {
    return "stage3_optimization";
  }
  if (bridge_key_coverage >= 0.5 && field_completeness >= 0.4) {
    return "stage2_diagnosis";
  }
  return "stage1_visibility";
}

// ─────────────────────────────────────────────────────────────────────────────
// Account Intelligence Hub — The unified read model
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The complete Account Intelligence Hub — everything that happens across an Account,
 * connected through bridge keys, counted through activity counters,
 * and matured through progressive data stages.
 */
export interface AccountIntelligenceHubV2 {
  /** The Account anchor */
  account_id: string;
  tenant_id: string;

  /** Activity counters — the pulse of the account */
  activity_counters: AccountActivityCounters;

  /** Connected connectors — what data sources are active */
  connected_connectors: ConnectorConnection[];

  /** Data-complete domains — which domains have enough data */
  data_complete_domains: string[];

  /** Domain maturation — how mature is each domain's data */
  domain_maturation: DomainMaturation[];

  /** Cross-domain traces — chains of events across departments */
  active_traces: CrossDomainTrace[];

  /** Health summary */
  health: {
    score: number;
    trend: "improving" | "stable" | "declining";
    top_risks: string[];
    next_actions: string[];
    renewal_risk: "low" | "medium" | "high" | "critical";
    days_to_renewal: number;
  };
}

/**
 * Computes the Account Intelligence Hub from raw data.
 */
export function computeAccountHub(
  account_id: string,
  tenant_id: string,
  counters: AccountActivityCounters,
  connectors: ConnectorConnection[],
  maturation: DomainMaturation[],
  traces: CrossDomainTrace[]
): AccountIntelligenceHubV2 {
  const data_complete = maturation
    .filter((m) => m.current_stage !== "stage1_visibility")
    .map((m) => m.domain);

  const top_risks: string[] = [];
  if (counters.critical_risks > 0) top_risks.push(`${counters.critical_risks} critical risks`);
  if (counters.sla_breached_tickets > 0)
    top_risks.push(`${counters.sla_breached_tickets} SLA breaches`);
  if (counters.overdue_invoices > 0)
    top_risks.push(`${counters.overdue_invoices} overdue invoices`);
  if (counters.contracts_expiring_90d > 0)
    top_risks.push(`${counters.contracts_expiring_90d} contracts expiring in 90d`);
  if (counters.initiatives_at_risk > 0)
    top_risks.push(`${counters.initiatives_at_risk} initiatives at risk`);

  const next_actions: string[] = [];
  if (counters.days_to_renewal < 90) next_actions.push("Renewal approaching — schedule QBR");
  if (counters.open_risks > 3) next_actions.push("Multiple open risks — review risk register");
  if (counters.engagements_last_30d === 0)
    next_actions.push("No recent engagement — schedule check-in");
  if (counters.feature_adoption_percent < 50)
    next_actions.push("Low feature adoption — run adoption playbook");

  return {
    account_id,
    tenant_id,
    activity_counters: counters,
    connected_connectors: connectors,
    data_complete_domains: data_complete,
    domain_maturation: maturation,
    active_traces: traces,
    health: {
      score: counters.health_score,
      trend: counters.health_trend,
      top_risks,
      next_actions,
      renewal_risk: counters.renewal_risk_level,
      days_to_renewal: counters.days_to_renewal,
    },
  };
}
