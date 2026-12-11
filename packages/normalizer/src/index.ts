/**
 * @spineworkspace/normalizer — Data Normalization Kernel
 *
 * The 6-stage normalizer that transforms raw SaaS API data into governed,
 * strongly-typed Spine business entities without dropping core operational fields.
 *
 * Grounded in:
 * - 037_spine_seed_expected_fields.sql (SSOT required & expected fields)
 * - 002_accounts_intelligence_os.sql (Accounts Intelligence OS relational tables)
 * - 006_create_emails_table.sql (Sender, Recipient, Body, Attachments)
 * - 025_create_slack_discord_tables.sql (Messages, Reactions, Threads, Users)
 * - 005_create_calendar_events_table.sql (Meetings, Attendees, Recordings)
 * - 004_create_tasks_table.sql (Tasks, Due Dates, Assignees)
 * - 017_create_crm_schema.sql (Leads, Deals, Pipelines)
 * - 030_create_billing_schema.sql (Invoices, Line Items, Payments)
 * - 005-neon-neutron-tam-tables.sql (TAM Accounts, RAG Status, Renewal Risk)
 *
 * Stages:
 *   NA0: Schema Detector (Tool → SSOT Entity)
 *   NA1: Canonical Transformer (Traits mapping & field preservation)
 *   NA2: SSOT Binder (ID registry & canonical_id)
 *   NA3: Lineage Manager (Evidence refs & Correlation)
 *   NA4: Relation Binder (Canonical Edge mapping)
 *   NA5: Spine Publisher (Final Commit)
 */

// ─── Default Canonical Fields Registry (037 & Operational Schema) ────────────

export const DEFAULT_CANONICAL_FIELDS: Record<string, string[]> = {
  account: [
    "id",
    "name",
    "company_name",
    "domain",
    "industry",
    "employee_count",
    "arr",
    "mrr",
    "region",
    "segment",
    "status",
    "health_score",
    "health_band",
    "risk_tier",
    "created_at",
    "updated_at",
  ],
  contact: [
    "id",
    "email",
    "first_name",
    "last_name",
    "name",
    "title",
    "account_id",
    "phone",
    "linkedin_url",
    "status",
    "sentiment",
    "stakeholder_tier",
    "created_at",
    "updated_at",
  ],
  user: [
    "id",
    "email",
    "name",
    "full_name",
    "role",
    "department",
    "status",
    "is_active",
    "avatar_url",
    "created_at",
    "updated_at",
  ],
  deal: [
    "id",
    "name",
    "deal_name",
    "account_id",
    "lead_id",
    "client_id",
    "product_id",
    "amount",
    "value",
    "currency",
    "stage",
    "probability",
    "forecast_category",
    "expected_close_date",
    "actual_close_date",
    "assigned_to",
    "source",
    "lost_reason",
    "hubspot_deal_id",
    "pipedrive_deal_id",
    "created_at",
    "updated_at",
  ],
  opportunity: [
    "id",
    "name",
    "account_id",
    "amount",
    "currency",
    "stage",
    "probability",
    "close_date",
    "expected_close_date",
    "owner_id",
    "source",
    "type",
    "forecast_category",
    "created_at",
    "updated_at",
  ],
  email: [
    "id",
    "subject",
    "sender_name",
    "sender_email",
    "recipient_emails",
    "cc_emails",
    "bcc_emails",
    "preview",
    "body",
    "body_html",
    "folder",
    "is_read",
    "is_starred",
    "has_attachments",
    "attachments",
    "thread_id",
    "message_id",
    "in_reply_to",
    "extracted_intent",
    "extracted_sentiment",
    "extracted_action_items",
    "account_id",
    "lead_id",
    "received_at",
    "created_at",
  ],
  chat_message: [
    "id",
    "platform",
    "platform_id",
    "channel_id",
    "channel_name",
    "guild_id",
    "team_id",
    "user_id",
    "user_name",
    "user_email",
    "content",
    "thread_id",
    "is_bot",
    "attachments",
    "reactions",
    "mentions",
    "extracted_tasks",
    "urgency",
    "sent_at",
    "created_at",
  ],
  chat_channel: [
    "id",
    "platform",
    "platform_id",
    "name",
    "type",
    "guild_id",
    "team_id",
    "topic",
    "member_count",
    "is_archived",
    "created_at",
    "updated_at",
  ],
  chat_user: [
    "id",
    "platform",
    "platform_id",
    "username",
    "display_name",
    "email",
    "avatar_url",
    "is_bot",
    "is_admin",
    "status",
    "timezone",
  ],
  calendar_event: [
    "id",
    "title",
    "description",
    "event_type",
    "start_time",
    "end_time",
    "duration_minutes",
    "location",
    "meeting_url",
    "attendees",
    "organizer",
    "color",
    "is_all_day",
    "recurrence_rule",
    "recording_url",
    "transcript_summary",
    "action_items",
    "account_id",
    "deal_id",
    "created_at",
    "updated_at",
  ],
  meeting: [
    "id",
    "title",
    "description",
    "event_type",
    "start_time",
    "end_time",
    "duration_minutes",
    "location",
    "meeting_url",
    "attendees",
    "organizer",
    "recording_url",
    "transcript_summary",
    "action_items",
    "account_id",
    "deal_id",
    "created_at",
    "updated_at",
  ],
  task: [
    "id",
    "title",
    "description",
    "priority",
    "status",
    "due_date",
    "assignee",
    "assignee_id",
    "tags",
    "account_id",
    "project_id",
    "related_to_type",
    "related_to_id",
    "source_tool",
    "source_id",
    "completed_at",
    "created_at",
    "updated_at",
  ],
  ticket: [
    "id",
    "account_id",
    "contact_id",
    "subject",
    "description",
    "status",
    "priority",
    "severity",
    "category",
    "assigned_to",
    "resolved_at",
    "csat_rating",
    "sla_due_at",
    "created_at",
    "updated_at",
  ],
  invoice: [
    "id",
    "account_id",
    "org_id",
    "subscription_id",
    "invoice_number",
    "amount",
    "amount_cents",
    "currency",
    "status",
    "due_at",
    "due_date",
    "paid_at",
    "paid_date",
    "payment_method",
    "line_items",
    "stripe_id",
    "razorpay_id",
    "corr_id",
    "created_at",
    "updated_at",
  ],
  campaign: [
    "id",
    "name",
    "description",
    "type",
    "status",
    "target_audience",
    "channel",
    "budget",
    "actual_cost",
    "currency",
    "sent_count",
    "opened_count",
    "clicked_count",
    "leads_generated",
    "conversions",
    "revenue_generated",
    "start_date",
    "end_date",
    "owner_id",
    "tags",
    "created_at",
    "updated_at",
  ],
  lead: [
    "id",
    "name",
    "email",
    "phone",
    "company",
    "title",
    "linkedin_url",
    "website",
    "status",
    "source",
    "source_detail",
    "score",
    "assigned_to",
    "assigned_at",
    "converted_to_client_id",
    "tags",
    "notes",
    "last_contacted_at",
    "created_at",
    "updated_at",
  ],
  revenue_transaction: [
    "id",
    "client_id",
    "project_id",
    "subscription_id",
    "product_id",
    "service_id",
    "amount",
    "currency",
    "type",
    "invoice_number",
    "invoice_date",
    "payment_date",
    "payment_status",
    "stripe_id",
    "razorpay_id",
    "description",
    "notes",
    "created_at",
  ],
  tam_account: [
    "id",
    "workspace_id",
    "name",
    "segment",
    "rag_status",
    "technical_score",
    "adoption_score",
    "arr",
    "renewal_date",
    "renewal_risk",
    "renewal_revenue",
    "athr_percentage",
    "created_at",
    "updated_at",
  ],
  document: [
    "id",
    "title",
    "content",
    "category",
    "description",
    "icon",
    "is_starred",
    "view_count",
    "author",
    "tags",
    "created_at",
    "updated_at",
  ],
  engagement: [
    "id",
    "account_id",
    "contact_id",
    "user_id",
    "type",
    "channel",
    "subject",
    "sentiment",
    "direction",
    "duration",
    "timestamp",
    "created_at",
  ],
  activity: [
    "id",
    "account_id",
    "contact_id",
    "user_id",
    "type",
    "subject",
    "description",
    "status",
    "due_date",
    "completed_at",
    "created_at",
    "updated_at",
  ],
};

// ─── Types ───────────────────────────────────────────────────────────────────

export interface NormalizerConfig {
  tenant_id: string;
  schema_version: string;
  allowed_entity_types?: string[];
  canonical_fields?: Record<string, string[]>;
}

export interface NormalizerContext {
  tenant_id: string;
  entity_type: string;
  source: string;
  category?: string;
  user_id?: string;
  account_id?: string;
  team_id?: string;
  user_role?: string;
  resolved_schema?: ResolvedSchema | null;
}

export interface ResolvedSchema {
  entity_type: string;
  allowed_fields: Set<string>;
  canonical_mapping: Record<string, string>;
  schema_bound: boolean;
}

export interface NormalizedEntity {
  id: string;
  canonical_id: string;
  entity_type: string;
  tenant_id: string;
  source: string;
  source_id: string;
  name: string;
  attributes: Record<string, unknown>;
  lineage: LineageRef[];
  relationships: Relationship[];
  metadata: EntityMetadata;
  created_at: string;
  updated_at: string;
}

export interface LineageRef {
  source: string;
  source_id: string;
  event_id: string;
  timestamp: string;
}

export interface Relationship {
  target_id: string;
  target_type: string;
  relation_type: string;
  confidence: number;
}

export interface EntityMetadata {
  schema_version: string;
  normalization_version: string;
  flow_type: "A" | "B" | "C";
  pipeline_stage: string;
  provenance: ProvenanceRef;
}

export interface ProvenanceRef {
  source_connector: string;
  source_record_id: string;
  lineage: string[];
  reconciliation_state: "none" | "read" | "write" | "bidirectional";
}

// ─── Normalizer Pipeline ─────────────────────────────────────────────────────

export async function normalize(
  data: Record<string, unknown>,
  ctx: NormalizerContext,
  config: NormalizerConfig
): Promise<NormalizedEntity> {
  let current = data;

  // NA0: Schema Detector (Tool → SSOT Entity)
  current = await stageNA0_SchemaDetector(current, ctx, config);

  // NA1: Canonical Transformer (Traits mapping & field preservation)
  current = await stageNA1_CanonicalTransformer(current, ctx, config);

  // NA2: SSOT Binder (ID registry)
  current = await stageNA2_SSOTBinder(current, ctx);

  // NA3: Lineage Manager (Evidence refs & Correlation)
  current = await stageNA3_LineageManager(current, ctx);

  // NA4: Relation Binder (Canonical Edge mapping)
  current = await stageNA4_RelationBinder(current, ctx);

  // NA5: Spine Publisher (Final Commit)
  const normalized = await stageNA5_SpinePublisher(current, ctx, config);

  return normalized;
}

// ─── Stage NA0: Schema Detector ──────────────────────────────────────────────

async function stageNA0_SchemaDetector(
  data: Record<string, unknown>,
  ctx: NormalizerContext,
  config: NormalizerConfig
): Promise<Record<string, unknown>> {
  const configuredFields = config.canonical_fields?.[ctx.entity_type] || [];
  const defaultFields = DEFAULT_CANONICAL_FIELDS[ctx.entity_type] || [];
  const allowedFields = Array.from(new Set([...configuredFields, ...defaultFields]));

  return {
    ...data,
    _adaptive_schema: {
      entity_type: ctx.entity_type,
      allowed_fields: allowedFields,
      schema_bound: allowedFields.length > 0,
    },
  };
}

// ─── Stage NA1: Canonical Transformer ────────────────────────────────────────

async function stageNA1_CanonicalTransformer(
  data: Record<string, unknown>,
  ctx: NormalizerContext,
  config: NormalizerConfig
): Promise<Record<string, unknown>> {
  const configuredFields = config.canonical_fields?.[ctx.entity_type] || [];
  const defaultFields = DEFAULT_CANONICAL_FIELDS[ctx.entity_type] || [];
  const allowedFields = Array.from(new Set([...configuredFields, ...defaultFields]));

  // If no fields are configured or defaulted, retain data as-is without destructive pruning
  if (allowedFields.length === 0) return data;

  const pruned: Record<string, unknown> = {};
  const droppedFields: string[] = [];

  for (const [key, value] of Object.entries(data)) {
    // Preserve allowed fields, internal markers, and lineage/relationships
    if (
      allowedFields.includes(key) ||
      key.startsWith("_") ||
      key === "id" ||
      key === "source_id" ||
      key === "name" ||
      key === "title" ||
      key === "deal_name" ||
      key === "company_name" ||
      key === "invoice_number" ||
      key === "subject" ||
      key === "lineage" ||
      key === "relationships"
    ) {
      pruned[key] = value;
    } else {
      droppedFields.push(key);
    }
  }

  if (droppedFields.length > 0) {
    pruned._schema_pruned_fields = droppedFields;
  }

  return pruned;
}

// ─── Stage NA2: SSOT Binder ──────────────────────────────────────────────────

async function stageNA2_SSOTBinder(
  data: Record<string, unknown>,
  ctx: NormalizerContext
): Promise<Record<string, unknown>> {
  if (!data.id) {
    data.id = crypto.randomUUID();
  }

  const sourceId = data.source_id || data.id;
  data.canonical_id = `${ctx.source}:${ctx.entity_type}:${sourceId}`;
  // SSOT marker: truth is entity/relationship/work state — not a full tool extract.
  data._truth_shape =
    data._truth_shape ??
    (Array.isArray(data.relationships) && data.relationships.length > 0
      ? "relationship"
      : "entity");

  return data;
}

// ─── Stage NA3: Lineage Manager ──────────────────────────────────────────────

async function stageNA3_LineageManager(
  data: Record<string, unknown>,
  ctx: NormalizerContext
): Promise<Record<string, unknown>> {
  const lineage = Array.isArray(data.lineage) ? data.lineage : [];
  lineage.push({
    source: ctx.source,
    source_id: data.source_id || data.id,
    event_id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  });

  data.lineage = lineage;
  return data;
}

// ─── Stage NA4: Relation Binder ──────────────────────────────────────────────

async function stageNA4_RelationBinder(
  data: Record<string, unknown>,
  ctx: NormalizerContext
): Promise<Record<string, unknown>> {
  const relationships = Array.isArray(data.relationships) ? data.relationships : [];

  // Contact belongs to Account
  if (ctx.entity_type === "contact" && data.account_id) {
    relationships.push({
      target_id: `${ctx.source}:account:${data.account_id}`,
      target_type: "account",
      relation_type: "belongs_to",
      confidence: 1.0,
    });
  }

  // Deal relates to Account
  if ((ctx.entity_type === "deal" || ctx.entity_type === "opportunity") && data.account_id) {
    relationships.push({
      target_id: `${ctx.source}:account:${data.account_id}`,
      target_type: "account",
      relation_type: "opportunity_for",
      confidence: 1.0,
    });
  }

  // Task belongs to Account or Project
  if (ctx.entity_type === "task" && data.account_id) {
    relationships.push({
      target_id: `${ctx.source}:account:${data.account_id}`,
      target_type: "account",
      relation_type: "associated_with",
      confidence: 1.0,
    });
  }

  // Email relates to Account or Lead
  if (ctx.entity_type === "email" && data.account_id) {
    relationships.push({
      target_id: `${ctx.source}:account:${data.account_id}`,
      target_type: "account",
      relation_type: "communicated_with",
      confidence: 1.0,
    });
  }

  data.relationships = relationships;
  return data;
}

// ─── Stage NA5: Spine Publisher ──────────────────────────────────────────────

async function stageNA5_SpinePublisher(
  data: Record<string, unknown>,
  ctx: NormalizerContext,
  config: NormalizerConfig
): Promise<NormalizedEntity> {
  const now = new Date().toISOString();

  return {
    id: String(data.id || crypto.randomUUID()),
    canonical_id: String(
      data.canonical_id || `${ctx.source}:${ctx.entity_type}:${data.source_id || data.id}`
    ),
    entity_type: ctx.entity_type,
    tenant_id: ctx.tenant_id,
    source: ctx.source,
    source_id: String(data.source_id || data.id || ""),
    // F-V17 repair: the Normalizer maps and validates; it does not invent
    // business meaning. When no real name-bearing field exists the name is
    // empty — downstream validation decides whether that record is acceptable.
    // The previous "Untitled" default fabricated a canonical-looking value.
    name: String(
      data.name ||
        data.title ||
        data.subject ||
        data.deal_name ||
        data.company_name ||
        data.invoice_number ||
        ""
    ),
    attributes: data as Record<string, unknown>,
    lineage: (data.lineage || []) as LineageRef[],
    relationships: (data.relationships || []) as Relationship[],
    metadata: {
      schema_version: config.schema_version,
      normalization_version: "2.0.0",
      flow_type: "A",
      pipeline_stage: "normalized",
      provenance: {
        source_connector: ctx.source,
        source_record_id: String(data.source_id || data.id || ""),
        lineage: [],
        reconciliation_state: "bidirectional",
      },
    },
    created_at: now,
    updated_at: now,
  };
}

// ─── Factory ─────────────────────────────────────────────────────────────────

export function createNormalizer(config: NormalizerConfig) {
  return {
    normalize: (data: Record<string, unknown>, ctx: NormalizerContext) =>
      normalize(data, ctx, config),
  };
}

export default createNormalizer;
