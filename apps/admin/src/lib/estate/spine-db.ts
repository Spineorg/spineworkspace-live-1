/**
 * Canonical Spine database adapter.
 *
 * The console reads the canonical database through a fixed relation catalogue.
 * Every relation below is an existing table from `sql-migrations/legacy/postgres/` — the catalogue
 * is the console's read contract, not a new source of truth. No caller-supplied
 * identifier ever reaches SQL: callers name a catalogue key, and the SQL is
 * built from the catalogue entry.
 *
 * A relation that exists but holds no rows is reported as `empty`, which is
 * different from `absent` (the migration has not been applied) and from
 * `unavailable` (the database could not be read).
 */

import "server-only";
import { readQuery, isDatabaseConfigured } from "@spineworkspace/operator-auth/pool";

export type RelationState = "populated" | "empty" | "absent" | "unavailable" | "not-configured";

export interface RelationDescriptor {
  key: string;
  schema: string;
  table: string;
  label: string;
  /** Columns the console is allowed to project. */
  columns: readonly string[];
  orderBy?: string;
  /**
   * Migration(s) that create the relation, as repo paths separated by ";".
   * `null` means no applied migration is on record, and `unrecorded` must say why.
   */
  provenance: string | null;
  unrecorded?: string;
}

const SYNC_DRAFT_ONLY =
  "No applied migration is on record for this relation. Its only definition is the unnumbered draft sql-migrations/xxx_sync_entitlements_and_paywall.sql, which no migration runner applies, so it is treated as not configured until a numbered migration creates it.";

export const CONSOLE_RELATIONS = {
  tenants: {
    key: "tenants",
    schema: "platform",
    table: "tenants",
    label: "Tenants",
    columns: ["id", "name", "slug", "status", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  tenantConfig: {
    key: "tenantConfig",
    schema: "platform",
    table: "tenant_config",
    label: "Tenant configuration",
    columns: ["tenant_id", "key", "value", "updated_at"],
    orderBy: "updated_at desc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  connectorConnections: {
    key: "connectorConnections",
    schema: "platform",
    table: "connector_connections",
    label: "Connector connections",
    columns: ["id", "tenant_id", "provider", "status", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  capabilities: {
    key: "capabilities",
    schema: "platform",
    table: "capabilities",
    label: "Capabilities",
    columns: ["id", "name", "version", "status"],
    orderBy: "name asc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  toolCapabilities: {
    key: "toolCapabilities",
    schema: "platform",
    table: "tool_capabilities",
    label: "Tool capabilities",
    columns: ["id", "name", "version", "status"],
    orderBy: "name asc",
    provenance: "sql-migrations/095_platform_capability_registry.sql",
  },
  hostEnvironmentInventory: {
    key: "hostEnvironmentInventory",
    schema: "platform",
    table: "host_environment_inventory",
    label: "Host environment inventory",
    columns: ["id", "host", "environment", "observed_at"],
    orderBy: "observed_at desc",
    provenance: "sql-migrations/096_host_environment_inventory.sql",
  },
  outboxEvents: {
    key: "outboxEvents",
    schema: "platform",
    table: "outbox_events",
    label: "Outbox events",
    columns: ["id", "event_type", "status", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  governanceRequests: {
    key: "governanceRequests",
    schema: "platform",
    table: "governance_requests",
    label: "Governance requests",
    columns: ["id", "status", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/081_neon_workbench_spine_v1.sql",
  },
  auditTrail: {
    key: "auditTrail",
    schema: "public",
    table: "audit_trail",
    label: "Audit trail",
    columns: [
      "id",
      "tenant_id",
      "event_category",
      "event_type",
      "actor_type",
      "actor_id",
      "target_type",
      "target_id",
      "severity",
      "created_at",
    ],
    orderBy: "created_at desc",
    provenance: "sql-migrations/025_layer2_cognitive_complete.sql",
  },
  engineeringIncidents: {
    key: "engineeringIncidents",
    schema: "public",
    table: "engineering_incidents",
    label: "Engineering incidents",
    columns: [
      "incident_id",
      "tenant_id",
      "title",
      "severity",
      "status",
      "detected_at",
      "acknowledged_at",
      "resolved_at",
      "affected_services",
      "affected_customers",
      "affected_accounts",
      "mttr_minutes",
      "root_cause",
      "remediation",
    ],
    orderBy: "detected_at desc",
    provenance: "sql-migrations/050_adaptive_spine_12_domains.sql",
  },
  deadLetterQueue: {
    key: "deadLetterQueue",
    schema: "public",
    table: "sync_dead_letter_queue",
    label: "Dead-letter queue",
    columns: [
      "id",
      "tenant_id",
      "correlation_id",
      "error_type",
      "error_message",
      "stage",
      "attempt_count",
      "status",
      "failed_at",
      "reprocessed_at",
    ],
    orderBy: "failed_at desc",
    provenance: null,
    unrecorded: SYNC_DRAFT_ONLY,
  },
  approvalQueue: {
    key: "approvalQueue",
    schema: "public",
    table: "approval_queue",
    label: "Approval queue",
    columns: [
      "id",
      "tenant_id",
      "action_type",
      "action_title",
      "severity",
      "status",
      "required_role",
      "created_at",
      "due_by",
      "decided_at",
    ],
    orderBy: "created_at desc",
    provenance: "sql-migrations/025_layer2_cognitive_complete.sql",
  },
  reconciliationRecords: {
    key: "reconciliationRecords",
    schema: "spine",
    table: "reconciliation_records",
    label: "Reconciliation records",
    columns: [
      "id",
      "tenant_id",
      "run_id",
      "verification_state",
      "reconciliation_state",
      "mismatch_reason",
      "resolved_by",
      "resolved_at",
      "created_at",
    ],
    orderBy: "created_at desc",
    provenance: "sql-migrations/084_spine_memory_continuity_reconciliation.sql",
  },
  continuityRuns: {
    key: "continuityRuns",
    schema: "spine",
    table: "continuity_runs",
    label: "Continuity runs",
    columns: [
      "id",
      "tenant_id",
      "work_id",
      "initiating_principal",
      "intent",
      "capability_id",
      "approval_ref",
      "execution_plan_ref",
      "provider_route",
      "execution_id",
      "outcome_ref",
      "verification_ref",
      "reconciliation_ref",
      "status",
      "current_stage",
      "trace_id",
      "started_at",
      "completed_at",
      "failure_reason",
    ],
    orderBy: "started_at desc",
    provenance:
      "sql-migrations/084_spine_memory_continuity_reconciliation.sql; sql-migrations/091_spine_work_continuity_run.sql; sql-migrations/097_customer_zero_account_loop_minimal.sql",
  },
  continuityCheckpoints: {
    key: "continuityCheckpoints",
    schema: "spine",
    table: "continuity_checkpoints",
    label: "Continuity checkpoints",
    columns: ["id", "tenant_id", "run_id", "session_ref", "checkpoint_at", "created_at"],
    orderBy: "checkpoint_at desc",
    provenance: "sql-migrations/084_spine_memory_continuity_reconciliation.sql",
  },
  promotionQueue: {
    key: "promotionQueue",
    schema: "spine",
    table: "promotion_queue",
    label: "Promotion queue",
    columns: [
      "promotion_id",
      "tenant_id",
      "scope",
      "candidate_type",
      "asset_class",
      "state",
      "authority_required",
      "confidence",
      "freshness",
      "contradiction_state",
      "classification",
      "reviewed_by",
      "reviewed_at",
      "supersedes",
      "superseded_by",
      "created_at",
      "updated_at",
      "promoted_at",
    ],
    orderBy: "updated_at desc",
    provenance: "sql-migrations/092_spine_promotion_queue.sql",
  },
  projectionConfigs: {
    key: "projectionConfigs",
    schema: "public",
    table: "spine_projection_configs",
    label: "Projection configurations",
    columns: ["id", "tenant_id", "projection_name", "role_filter", "view_mode", "updated_at"],
    orderBy: "updated_at desc",
    provenance: "sql-migrations/081_operational_definitions.sql",
  },
  schemaRegistry: {
    key: "schemaRegistry",
    schema: "public",
    table: "spine_schema_registry",
    label: "Schema registry",
    columns: [
      "id",
      "tenant_id",
      "bucket_type",
      "entity_type",
      "field_path",
      "observed_type",
      "observation_count",
      "stability_score",
      "last_observed_at",
    ],
    orderBy: "last_observed_at desc",
    provenance: "sql-migrations/001_supabase_schema.sql; sql-migrations/035_spine_adaptive_registry.sql; sql-migrations/050_adaptive_spine_12_domains.sql",
  },
  integrationRegistry: {
    key: "integrationRegistry",
    schema: "public",
    table: "spine_integration_registry",
    label: "Integration registry",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  releases: {
    key: "releases",
    schema: "public",
    table: "spine_releases",
    label: "Releases",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/legacy/postgres/038_tenant_lifecycle_entity_tables.sql; sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  deployments: {
    key: "deployments",
    schema: "public",
    table: "spine_deployments",
    label: "Deployments",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  queueManagement: {
    key: "queueManagement",
    schema: "public",
    table: "spine_queue_management",
    label: "Queue management",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/046_spine_marketing_support_intelligence.sql",
  },
  spineAuditLog: {
    key: "spineAuditLog",
    schema: "public",
    table: "spine_audit_log",
    label: "Spine audit log",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/legacy/postgres/035_canonical_spine_schema_fortress.sql; sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  capabilityRoutes: {
    key: "capabilityRoutes",
    schema: "platform",
    table: "capability_routes",
    label: "Capability routes",
    columns: [
      "route_id",
      "tenant_id",
      "workspace_id",
      "capability_id",
      "connection_binding_id",
      "tool_or_action_name",
      "transport",
      "risk_class",
      "requires_approval",
      "enabled",
      "updated_at",
    ],
    orderBy: "updated_at desc",
    provenance: "sql-migrations/095_platform_capability_registry.sql",
  },
  agentPerformance: {
    key: "agentPerformance",
    schema: "public",
    table: "spine_agent_performance",
    label: "Agent performance",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/046_spine_marketing_support_intelligence.sql",
  },
  agentDecisions: {
    key: "agentDecisions",
    schema: "public",
    table: "agent_decisions",
    label: "Agent decisions",
    columns: [
      "id",
      "tenant_id",
      "situation_id",
      "action_proposal_id",
      "decision_status",
      "decision_source",
      "decided_by",
      "decided_at",
      "reason",
      "act_execution_status",
      "created_at",
    ],
    orderBy: "created_at desc",
    provenance: "sql-migrations/004_canonical_artifacts.sql",
  },
  signalTuning: {
    key: "signalTuning",
    schema: "public",
    table: "vw_signal_tuning_dashboard",
    label: "Signal tuning",
    columns: [
      "signal_key",
      "total_decisions",
      "approved_count",
      "rejected_count",
      "modified_count",
      "noise_percentage",
    ],
    provenance: "sql-migrations/016_os_self_monitoring.sql",
  },
  quotas: {
    key: "quotas",
    schema: "public",
    table: "spine_quotas",
    label: "Quotas",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/045_spine_sales_revops_intelligence.sql",
  },
  subscriptions: {
    key: "subscriptions",
    schema: "public",
    table: "spine_subscriptions",
    label: "Subscriptions",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/legacy/postgres/038_tenant_lifecycle_entity_tables.sql; sql-migrations/045_spine_sales_revops_intelligence.sql",
  },
  subscriptionBilling: {
    key: "subscriptionBilling",
    schema: "public",
    table: "spine_subscription_billing",
    label: "Subscription billing",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  platformUsage: {
    key: "platformUsage",
    schema: "public",
    table: "spine_platform_usage",
    label: "Platform usage",
    columns: ["id", "tenant_id", "entity_type", "category", "created_at"],
    orderBy: "created_at desc",
    provenance: "sql-migrations/047_spine_remaining_domains_intelligence.sql",
  },
  tenantUsageDaily: {
    key: "tenantUsageDaily",
    schema: "public",
    table: "tenant_usage_daily",
    label: "Tenant usage (daily)",
    columns: ["tenant_id", "usage_date", "docs_ingested", "chunks_embedded", "api_calls"],
    orderBy: "usage_date desc",
    provenance: "sql-migrations/009_spine_ssot.sql",
  },
  syncQuotaStatus: {
    key: "syncQuotaStatus",
    schema: "public",
    table: "v_tenant_sync_quota_status",
    label: "Tenant sync quota status",
    columns: [
      "tenant_id",
      "tenant_name",
      "plan_tier",
      "records_synced_this_month",
      "monthly_quota",
      "quota_exceeded",
      "active_accelerators",
      "last_sync_reset_at",
    ],
    orderBy: "tenant_name asc",
    provenance: null,
    unrecorded: SYNC_DRAFT_ONLY,
  },
  supportTickets: {
    key: "supportTickets",
    schema: "public",
    table: "support_tickets",
    label: "Support tickets",
    columns: [
      "id",
      "tenant_id",
      "category",
      "subject",
      "status",
      "urgency",
      "priority",
      "severity",
      "request_kind",
      "owner",
      "external_system",
      "external_status",
      "created_at",
      "resolved_at",
    ],
    orderBy: "created_at desc",
    provenance: "sql-migrations/014_product_onboarding.sql",
  },
  viewRegistry: {
    key: "viewRegistry",
    schema: "public",
    table: "view_registry",
    label: "View registry",
    columns: [
      "id",
      "registry_key",
      "display_name",
      "world_scope",
      "department",
      "account_role",
      "enabled",
      "version",
      "updated_at",
    ],
    orderBy: "updated_at desc",
    provenance: "sql-migrations/029_view_registry_world_scope.sql",
  },
  resourceTypeRegistry: {
    key: "resourceTypeRegistry",
    schema: "public",
    table: "resource_type_registry",
    label: "Resource type registry",
    columns: ["resource_type", "display_name", "description", "created_at"],
    orderBy: "resource_type asc",
    provenance: "sql-migrations/003_signal_model.sql",
  },
} as const satisfies Record<string, RelationDescriptor>;

export type RelationKey = keyof typeof CONSOLE_RELATIONS;

export interface RelationStatus {
  key: RelationKey;
  label: string;
  schema: string;
  table: string;
  state: RelationState;
  rowCount: number | null;
  detail?: string;
  provenance: string | null;
}

export interface RelationPage {
  key: RelationKey;
  label: string;
  state: RelationState;
  columns: readonly string[];
  rows: Record<string, unknown>[];
  detail?: string;
}

function quoteIdent(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export async function getRelationStatus(key: RelationKey): Promise<RelationStatus> {
  const descriptor: RelationDescriptor = CONSOLE_RELATIONS[key];
  const base = {
    key,
    label: descriptor.label,
    schema: descriptor.schema,
    table: descriptor.table,
    provenance: descriptor.provenance,
  };

  if (!isDatabaseConfigured("canonical")) {
    return { ...base, state: "not-configured", rowCount: null, detail: "SPINE_DATABASE_URL is not set." };
  }

  const presence = await readQuery<{ present: boolean }>(
    "canonical",
    `select exists (
       select 1 from information_schema.tables
       where table_schema = $1 and table_name = $2
     ) as present`,
    [descriptor.schema, descriptor.table]
  );
  if (!presence.ok) {
    return { ...base, state: "unavailable", rowCount: null, detail: presence.error };
  }
  if (presence.rows[0]?.present !== true) {
    if (descriptor.unrecorded) {
      return { ...base, state: "not-configured", rowCount: null, detail: descriptor.unrecorded };
    }
    return { ...base, state: "absent", rowCount: null, detail: "Relation is not present in this database." };
  }

  const count = await readQuery<{ n: string }>(
    "canonical",
    `select count(*)::text as n from ${quoteIdent(descriptor.schema)}.${quoteIdent(descriptor.table)}`
  );
  if (!count.ok) {
    return { ...base, state: "unavailable", rowCount: null, detail: count.error };
  }
  const rowCount = Number.parseInt(count.rows[0]?.n ?? "0", 10);
  return {
    ...base,
    state: rowCount > 0 ? "populated" : "empty",
    rowCount: Number.isFinite(rowCount) ? rowCount : null,
    detail: descriptor.unrecorded,
  };
}

export async function getRelationStatuses(keys: readonly RelationKey[]): Promise<RelationStatus[]> {
  return Promise.all(keys.map((key) => getRelationStatus(key)));
}

export async function readRelation(
  key: RelationKey,
  limit = 50
): Promise<RelationPage> {
  const descriptor: RelationDescriptor = CONSOLE_RELATIONS[key];
  const status = await getRelationStatus(key);
  const base = {
    key,
    label: descriptor.label,
    state: status.state,
    columns: descriptor.columns,
    rows: [] as Record<string, unknown>[],
    detail: status.detail,
  };
  if (status.state !== "populated") return base;

  const bounded = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const projection = descriptor.columns.map(quoteIdent).join(", ");
  const orderBy = descriptor.orderBy ? ` order by ${descriptor.orderBy}` : "";
  const outcome = await readQuery<Record<string, unknown>>(
    "canonical",
    `select ${projection}
       from ${quoteIdent(descriptor.schema)}.${quoteIdent(descriptor.table)}${orderBy}
      limit ${bounded}`
  );
  if (!outcome.ok) {
    return { ...base, state: "unavailable", detail: outcome.error };
  }
  return { ...base, rows: outcome.rows };
}

export interface GroupedCounts {
  key: RelationKey;
  state: RelationState;
  counts: Map<string, number>;
  detail?: string;
}

/**
 * Row counts grouped by one catalogue column. The column must be one the
 * catalogue already allows the console to project, so no caller-supplied
 * identifier reaches SQL. The counts are exact, unlike a count of a bounded page.
 */
export async function readGroupedCounts(
  key: RelationKey,
  column: string
): Promise<GroupedCounts> {
  const descriptor: RelationDescriptor = CONSOLE_RELATIONS[key];
  const empty = new Map<string, number>();
  if (!descriptor.columns.includes(column)) {
    return { key, state: "unavailable", counts: empty, detail: "Column is not in the relation catalogue." };
  }
  const status = await getRelationStatus(key);
  if (status.state !== "populated") {
    return { key, state: status.state, counts: empty, detail: status.detail };
  }
  const outcome = await readQuery<{ value: string | null; n: string }>(
    "canonical",
    `select ${quoteIdent(column)}::text as value, count(*)::text as n
       from ${quoteIdent(descriptor.schema)}.${quoteIdent(descriptor.table)}
      group by 1`
  );
  if (!outcome.ok) {
    return { key, state: "unavailable", counts: empty, detail: outcome.error };
  }
  const counts = new Map<string, number>();
  for (const row of outcome.rows) {
    counts.set(row.value ?? "(null)", Number.parseInt(row.n, 10));
  }
  return { key, state: "populated", counts };
}

/** Total relation count in the canonical database, for the data inventory. */
export async function getSchemaInventory(): Promise<{
  configured: boolean;
  total: number | null;
  bySchema: { schema: string; relations: number }[];
  error?: string;
}> {
  if (!isDatabaseConfigured("canonical")) {
    return { configured: false, total: null, bySchema: [] };
  }
  const outcome = await readQuery<{ table_schema: string; relations: string }>(
    "canonical",
    `select table_schema, count(*)::text as relations
       from information_schema.tables
      where table_schema not in ('pg_catalog', 'information_schema')
      group by table_schema
      order by count(*) desc`
  );
  if (!outcome.ok) {
    return { configured: true, total: null, bySchema: [], error: outcome.error };
  }
  const bySchema = outcome.rows.map((row) => ({
    schema: row.table_schema,
    relations: Number.parseInt(row.relations, 10),
  }));
  return {
    configured: true,
    total: bySchema.reduce((sum, entry) => sum + entry.relations, 0),
    bySchema,
  };
}
