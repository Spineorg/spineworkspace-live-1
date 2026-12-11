/**
 * Merge Fields — the canonical-field layer that sits BETWEEN connectors and the Spine.
 *
 * Problem this solves:
 *   Every connector maps the same real-world concept to a DIFFERENT key:
 *     HubSpot deal amount  -> data.amount_usd
 *     Salesforce Amount    -> data.estimated_value_usd
 *     Stripe amount_due    -> data.amount_cents
 *     Razorpay order.amount-> data.order_amount
 *   Downstream (linking, signals, AI insights) cannot reason across these.
 *
 * A MERGE FIELD is the canonical destination key (e.g. `amount`) that ALL of those
 * source fields collapse into, tagged with a semantic ROLE so signal/insight engines
 * can operate generically (a `monetary` that fails, a `score` that spikes, a
 * `recency` that goes stale) regardless of which connector produced it.
 *
 * Connection-time contract (what the user asked for):
 *   "while connecting, if the number of fields grew, then HYDRATE and ADJUST"
 *     - GROW    : new fields observed that the resolved schema didn't know about
 *     - HYDRATE : re-map the batch through merge fields so canonical keys are populated
 *     - ADJUST  : write the grown fields into the registry + invalidate the schema cache
 *                 so the next resolve picks them up
 *
 * Universal Semantic Field System:
 *   Fields are not just key-value pairs. They have:
 *   - Semantic meaning (role, type, unit)
 *   - Provenance (source, timestamp, confidence)
 *   - Temporal history (valid_from, valid_to, previous_value)
 *   - Derived relationships (calculated_from, formula)
 *   - Governance (owner, visibility, sensitivity)
 */

import {
  type ResolvedAdaptiveSchema,
  ADAPTIVE_SCHEMA_PRESERVED_FIELDS,
  clearResolvedAdaptiveSchemaCache,
} from "./adaptive-schema";
import { observeAdaptiveSchemaFields, type SchemaUpdaterEnv } from "./schema-updater";

/**
 * Semantic role of a field. Signal/insight engines key off the ROLE, not the name,
 * so a new connector field automatically participates in detection once its role
 * is known.
 */
export type FieldRole =
  | "identity" // domain, email, phone — drives cross-source LINKING / entity merge
  | "monetary" // amount, mrr, arr, contract_value
  | "score" // lead_score, health_score, probability, fit_score
  | "stage" // pipeline_stage, deal_stage
  | "status" // open/closed/won/lost, payment status
  | "recency" // last_contacted, last_activity_date
  | "temporal" // close_date, renewal_date, due_date
  | "count" // num_employees, ticket_count, seats
  | "category" // industry, segment, tier
  | "text" // name, title, notes, subject
  | "derived" // calculated fields (win_rate, health_score)
  | "metric" // business metrics (conversion_rate, velocity)
  | "kpi" // key performance indicators
  | "relationship" // fields on relationships (role, start_date)
  | "evidence"; // provenance, audit, lineage

/**
 * Semantic field value envelope with full provenance.
 * This transforms a simple field value into Business Context.
 */
export interface SemanticFieldValue {
  /** The actual value */
  value: unknown;
  /** Source system that provided this value */
  source_system: string;
  /** Original field name in source system */
  source_field: string;
  /** When this value was observed/ingested */
  observed_at: string;
  /** Confidence in this value (0-1) */
  confidence?: number;
  /** Who/what changed this value */
  changed_by?: string;
  /** Reason for the change */
  change_reason?: string;
  /** Unit of measurement (for numeric fields) */
  unit?: string;
  /** Currency (for monetary fields) */
  currency?: string;
}

/**
 * Temporal value with full history tracking.
 * Tracks how a field value changes over time with complete lineage.
 */
export interface TemporalValue extends SemanticFieldValue {
  /** When this value became valid */
  valid_from: string;
  /** When this value stopped being valid (null = current) */
  valid_to: string | null;
  /** Previous value for this field */
  previous_value?: unknown;
  /** Hash of the value for deduplication */
  value_hash?: string;
}

/**
 * Extended merge field definition with provenance and temporal tracking.
 */
export interface MergeFieldDefinition {
  /** Canonical destination key written onto the Spine record. */
  canonical: string;
  /** Spine entity type this merge field belongs to. */
  entityType: string;
  /** Semantic role — what the signal/insight layer reasons about. */
  role: FieldRole;
  /**
   * Source field paths that collapse into `canonical`.
   * Entry forms (first match wins, in array order):
   *   "freshsales.deal_value"  — source-qualified (source_system.field)
   *   "amount_usd"             — any source with this raw key
   */
  sources: string[];
  /** Optional unit/shape normalization applied to the matched source value. */
  normalize?: (value: unknown, matchedKey: string) => unknown;
  description?: string;

  // ── Provenance & Temporal Tracking ──────────────────────────────────────────
  /** Whether to track provenance (default: true) */
  track_provenance?: boolean;
  /** Whether to track temporal history (default: false) */
  track_temporal?: boolean;
  /** Whether this field is sensitive (requires special handling) */
  is_sensitive?: boolean;
  /** Visibility restrictions (e.g., "public", "internal", "restricted") */
  visibility?: string;

  // ── Relationship Fields ─────────────────────────────────────────────────────
  /** For relationship fields, the relationship type */
  relationship_type?: string;
  /** Entity type on the "from" side of the relationship */
  from_entity_type?: string;
  /** Entity type on the "to" side of the relationship */
  to_entity_type?: string;

  // ── Derived Fields ──────────────────────────────────────────────────────────
  /** Whether this is a derived field */
  is_derived?: boolean;
  /** For derived fields, the fields this is calculated from */
  derived_from?: string[];
  /** For derived fields, the calculation formula (for documentation) */
  calculation_formula?: string;
}

// ── Built-in normalizers ───────────────────────────────────────────────────────

const centsToMajor = (value: unknown): unknown => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n / 100 : value;
};

const toNumber = (value: unknown): unknown => {
  if (value === null || value === undefined || value === "") return value;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : value;
};

const toIsoDate = (value: unknown): unknown => {
  if (value === null || value === undefined || value === "") return value;
  // Stripe/Razorpay send unix seconds; CRMs send ISO strings.
  if (typeof value === "number") {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? value : d.toISOString();
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? value : d.toISOString();
};

const lowerTrim = (value: unknown): unknown =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

/**
 * Seed registry of merge fields, keyed by entity type.
 * This is additive — connectors/tenants grow it at runtime; nothing here is exhaustive.
 */
export const MERGE_FIELD_REGISTRY: MergeFieldDefinition[] = [
  // ── opportunity / deal ────────────────────────────────────────────────────
  {
    canonical: "amount",
    entityType: "opportunity",
    role: "monetary",
    sources: [
      "stripe.amount_cents",
      "amount_cents",
      "salesforce.estimated_value_usd",
      "estimated_value_usd",
      "hubspot.amount_usd",
      "amount_usd",
      "freshsales.deal_value",
      "deal_value",
      "razorpay.order_amount",
      "order_amount",
      "amount",
    ],
    normalize: (v, key) => (/cents/i.test(key) ? centsToMajor(v) : toNumber(v)),
    description: "Deal/opportunity monetary value, normalized to major currency units.",
  },
  {
    canonical: "stage",
    entityType: "opportunity",
    role: "stage",
    sources: ["pipeline_stage", "dealstage", "stage", "deal_stage", "StageName"],
    description: "Pipeline stage the opportunity sits in.",
  },
  {
    canonical: "probability",
    entityType: "opportunity",
    role: "score",
    sources: ["probability", "win_probability", "forecast_probability"],
    normalize: toNumber,
  },
  {
    canonical: "close_date",
    entityType: "opportunity",
    role: "temporal",
    sources: ["expected_close_date", "close_date", "closedate", "CloseDate"],
    normalize: toIsoDate,
  },

  // ── account ─────────────────────────────────────────────────────────────────
  {
    canonical: "domain",
    entityType: "account",
    role: "identity",
    sources: ["domain", "website", "company_domain", "Website"],
    normalize: (v) => {
      if (typeof v !== "string") return v;
      return v
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .replace(/\/.*$/, "");
    },
    description: "Normalized company domain — primary key for cross-source account merge.",
  },
  {
    canonical: "employee_count",
    entityType: "account",
    role: "count",
    sources: ["num_employees", "numberofemployees", "NumberOfEmployees", "employee_count"],
    normalize: toNumber,
  },
  {
    canonical: "industry",
    entityType: "account",
    role: "category",
    sources: ["industry", "industry_vertical", "Industry"],
    normalize: lowerTrim,
  },
  {
    canonical: "mrr",
    entityType: "account",
    role: "monetary",
    sources: ["mrr", "monthly_recurring_revenue"],
    normalize: toNumber,
  },

  // ── contact ───────────────────────────────────────────────────────────────
  {
    canonical: "email",
    entityType: "contact",
    role: "identity",
    sources: ["email", "Email", "primary_email", "work_email"],
    normalize: lowerTrim,
    description: "Normalized email — primary key for cross-source contact merge.",
  },
  {
    canonical: "phone",
    entityType: "contact",
    role: "identity",
    sources: ["phone", "Phone", "mobile", "phone_number"],
    normalize: (v) => (typeof v === "string" ? v.replace(/[^\d+]/g, "") : v),
  },
  {
    canonical: "last_contacted",
    entityType: "contact",
    role: "recency",
    sources: ["last_contacted_time", "last_contacted_at", "last_activity_date", "lastactivitydate"],
    normalize: toIsoDate,
  },

  // ── lead ──────────────────────────────────────────────────────────────────
  {
    canonical: "lead_score",
    entityType: "lead",
    role: "score",
    sources: ["lead_score", "score", "fit_score", "hubspotscore"],
    normalize: toNumber,
  },
  {
    canonical: "lead_status",
    entityType: "lead",
    role: "status",
    sources: ["status", "lead_status", "lifecycle_stage", "lifecyclestage"],
    normalize: lowerTrim,
  },

  // ── invoice / payment ────────────────────────────────────────────────────
  {
    canonical: "amount",
    entityType: "invoice",
    role: "monetary",
    sources: ["amount_cents", "amount_due", "amount", "order_amount"],
    normalize: (v, key) => (/cents/i.test(key) ? centsToMajor(v) : toNumber(v)),
  },
  {
    canonical: "payment_status",
    entityType: "invoice",
    role: "status",
    sources: ["status", "payment_status", "paid"],
    normalize: lowerTrim,
  },
  {
    canonical: "due_date",
    entityType: "invoice",
    role: "temporal",
    sources: ["due_date", "due", "duedate"],
    normalize: toIsoDate,
  },
];

// ── Lookup helpers ───────────────────────────────────────────────────────────

function buildIndex(registry: MergeFieldDefinition[]): Map<string, MergeFieldDefinition[]> {
  const byEntity = new Map<string, MergeFieldDefinition[]>();
  for (const def of registry) {
    const list = byEntity.get(def.entityType) || [];
    list.push(def);
    byEntity.set(def.entityType, list);
  }
  return byEntity;
}

const PRESERVED = new Set<string>(ADAPTIVE_SCHEMA_PRESERVED_FIELDS);

/**
 * Apply merge fields to a single record's `data` payload.
 *
 * For each merge field defined on `entityType`, the first matching source field
 * (in declared order, source-qualified entries checked against `sourceSystem`)
 * is normalized and written to the canonical key. Original raw keys are preserved
 * so nothing is lost; the canonical key is added alongside.
 *
 * Returns provenance metadata for each canonical field, transforming simple
 * field values into Business Context with source, timestamp, and confidence.
 */
export function applyMergeFields(
  entityType: string,
  sourceSystem: string,
  data: Record<string, unknown>,
  registry: MergeFieldDefinition[] = MERGE_FIELD_REGISTRY
): {
  data: Record<string, unknown>;
  appliedMap: Record<string, string>;
  provenance: Record<string, SemanticFieldValue>;
} {
  const defs = buildIndex(registry).get(entityType);
  if (!defs || defs.length === 0) return { data, appliedMap: {}, provenance: {} };

  const out: Record<string, unknown> = { ...data };
  const appliedMap: Record<string, string> = {};
  const provenance: Record<string, SemanticFieldValue> = {};
  const src = sourceSystem.trim().toLowerCase();
  const now = new Date().toISOString();

  for (const def of defs) {
    for (const sourceEntry of def.sources) {
      let rawKey = sourceEntry;
      if (sourceEntry.includes(".")) {
        const [qualifier, field] = sourceEntry.split(".");
        if (qualifier.trim().toLowerCase() !== src) continue;
        rawKey = field;
      }
      if (rawKey in data && data[rawKey] !== undefined && data[rawKey] !== null) {
        const raw = data[rawKey];
        const normalizedValue = def.normalize ? def.normalize(raw, rawKey) : raw;

        // Write canonical value (backward compatible)
        out[def.canonical] = normalizedValue;

        // Write provenance metadata (new: transforms field into Business Context)
        if (def.track_provenance !== false) {
          provenance[def.canonical] = {
            value: normalizedValue,
            source_system: sourceSystem,
            source_field: rawKey,
            observed_at: now,
            confidence: 1.0, // Default confidence for direct source values
          };
        }

        appliedMap[rawKey] = def.canonical;
        break;
      }
    }
  }

  return { data: out, appliedMap, provenance };
}

/**
 * Apply merge fields with temporal history tracking.
 *
 * Extends applyMergeFields to track how field values change over time,
 * preserving complete lineage: value + time + source + actor + reason + evidence.
 */
export function applyMergeFieldsWithHistory(
  entityType: string,
  sourceSystem: string,
  data: Record<string, unknown>,
  existingValues?: Record<string, TemporalValue>,
  registry: MergeFieldDefinition[] = MERGE_FIELD_REGISTRY
): {
  data: Record<string, unknown>;
  appliedMap: Record<string, string>;
  provenance: Record<string, SemanticFieldValue>;
  history: Record<string, TemporalValue>;
  changedFields: string[];
} {
  const {
    data: out,
    appliedMap,
    provenance,
  } = applyMergeFields(entityType, sourceSystem, data, registry);
  const history: Record<string, TemporalValue> = {};
  const changedFields: string[] = [];
  const now = new Date().toISOString();

  // Get definitions for this entity type
  const defs = buildIndex(registry).get(entityType);
  if (!defs) {
    return { data: out, appliedMap, provenance, history, changedFields };
  }

  for (const def of defs) {
    if (!def.track_temporal) continue;

    const newValue = out[def.canonical];
    const existing = existingValues?.[def.canonical];

    // Extract the actual value from existing (could be raw or temporal object)
    const existingValue =
      existing && typeof existing === "object" && "value" in existing ? existing.value : existing;

    // Skip if value hasn't changed
    if (existing && existingValue === newValue) {
      history[def.canonical] = existing;
      continue;
    }

    if (existing && existingValue !== newValue) {
      // Value changed - close out existing, create new
      history[def.canonical] = {
        ...existing,
        valid_to: now,
      };
      changedFields.push(def.canonical);
    }

    // Create new temporal value
    const sourceField =
      Object.entries(appliedMap).find(([, v]) => v === def.canonical)?.[0] || def.canonical;
    out[def.canonical] = {
      value: newValue,
      source_system: sourceSystem,
      source_field: sourceField,
      observed_at: now,
      valid_from: now,
      valid_to: null,
      previous_value: existingValue,
      confidence: 1.0,
    };
  }

  return { data: out, appliedMap, provenance, history, changedFields };
}

/**
 * Apply merge fields for relationship fields.
 *
 * Handles fields that exist on relationships between entities,
 * not on the entities themselves.
 */
export function applyRelationshipMergeFields(
  relationshipType: string,
  sourceSystem: string,
  data: Record<string, unknown>,
  registry: MergeFieldDefinition[] = MERGE_FIELD_REGISTRY
): {
  data: Record<string, unknown>;
  appliedMap: Record<string, string>;
  provenance: Record<string, SemanticFieldValue>;
} {
  // Filter registry for relationship fields of this type
  const relationshipDefs = registry.filter(
    (def) => def.relationship_type === relationshipType && def.entityType === "relationship"
  );

  if (relationshipDefs.length === 0) {
    return { data, appliedMap: {}, provenance: {} };
  }

  const out: Record<string, unknown> = { ...data };
  const appliedMap: Record<string, string> = {};
  const provenance: Record<string, SemanticFieldValue> = {};
  const src = sourceSystem.trim().toLowerCase();
  const now = new Date().toISOString();

  for (const def of relationshipDefs) {
    for (const sourceEntry of def.sources) {
      let rawKey = sourceEntry;
      if (sourceEntry.includes(".")) {
        const [qualifier, field] = sourceEntry.split(".");
        if (qualifier.trim().toLowerCase() !== src) continue;
        rawKey = field;
      }
      if (rawKey in data && data[rawKey] !== undefined && data[rawKey] !== null) {
        const raw = data[rawKey];
        const normalizedValue = def.normalize ? def.normalize(raw, rawKey) : raw;

        // Write canonical value
        out[def.canonical] = normalizedValue;

        // Write provenance metadata
        if (def.track_provenance !== false) {
          provenance[def.canonical] = {
            value: normalizedValue,
            source_system: sourceSystem,
            source_field: rawKey,
            observed_at: now,
            confidence: 1.0,
          };
        }

        appliedMap[rawKey] = def.canonical;
        break;
      }
    }
  }

  return { data: out, appliedMap, provenance };
}

/**
 * The role a field plays, resolved from the merge registry (used by signal engines).
 * Returns null when the field has no known role yet.
 */
export function getFieldRole(
  entityType: string,
  canonicalKey: string,
  registry: MergeFieldDefinition[] = MERGE_FIELD_REGISTRY
): FieldRole | null {
  const defs = buildIndex(registry).get(entityType);
  return defs?.find((d) => d.canonical === canonicalKey)?.role ?? null;
}

// ── Growth detection ─────────────────────────────────────────────────────────

export interface FieldGrowthReport {
  grew: boolean;
  /** Canonical merge fields newly introduced (not in resolved schema). */
  newCanonicalFields: string[];
  /** Raw connector fields newly observed (not in resolved schema). */
  newRawFields: string[];
}

/**
 * Compare the fields present across a hydrated batch against what the resolved
 * schema already knows for this entity type.
 */
export function detectFieldGrowth(params: {
  entityType: string;
  resolvedSchema?: ResolvedAdaptiveSchema | null;
  observedFields: string[];
  registry?: MergeFieldDefinition[];
}): FieldGrowthReport {
  const { entityType, resolvedSchema, observedFields } = params;
  const registry = params.registry ?? MERGE_FIELD_REGISTRY;

  const known = new Set<string>([
    ...(resolvedSchema?.fieldsByEntity?.[entityType] ?? []),
    ...ADAPTIVE_SCHEMA_PRESERVED_FIELDS,
  ]);

  const canonicalKeys = new Set(
    (buildIndex(registry).get(entityType) || []).map((d) => d.canonical)
  );

  const newCanonicalFields: string[] = [];
  const newRawFields: string[] = [];

  for (const field of new Set(observedFields)) {
    if (!field || field.startsWith("_") || PRESERVED.has(field) || known.has(field)) continue;
    if (canonicalKeys.has(field)) newCanonicalFields.push(field);
    else newRawFields.push(field);
  }

  return {
    grew: newCanonicalFields.length > 0 || newRawFields.length > 0,
    newCanonicalFields: newCanonicalFields.sort(),
    newRawFields: newRawFields.sort(),
  };
}

// ── Grow → Hydrate → Adjust (the connection-time entry point) ─────────────────

export interface GrowHydrateAdjustParams extends SchemaUpdaterEnv {
  tenantId: string;
  entityType: string;
  sourceSystem: string;
  /** Batch of record `data` payloads coming off a connector sync. */
  records: Record<string, unknown>[];
  /** Current resolved schema, used to decide what counts as "grew". */
  resolvedSchema?: ResolvedAdaptiveSchema | null;
  registry?: MergeFieldDefinition[];
}

export interface GrowHydrateAdjustResult extends FieldGrowthReport {
  /** Records re-mapped through merge fields (canonical keys populated). */
  hydratedRecords: Record<string, unknown>[];
  /** Count of records that had at least one merge field applied. */
  hydratedRecordCount: number;
  /** Whether the schema cache was invalidated so the next resolve grows. */
  adjusted: boolean;
  /** Per-record provenance maps (source_system → source_field → canonical for each field). */
  provenance: Record<string, SemanticFieldValue>[];
}

/**
 * Connection-time loop:
 *   1. HYDRATE  — push every record through merge fields (canonical keys filled).
 *   2. DETECT   — did the field set grow beyond the resolved schema?
 *   3. ADJUST   — if it grew: observe the new fields into the registry and clear
 *                 the schema cache so the next resolve includes them.
 *
 * This is intentionally idempotent and side-effect-light: when nothing grew it
 * still returns the hydrated records but performs no writes or cache busting.
 */
export async function growHydrateAdjust(
  params: GrowHydrateAdjustParams
): Promise<GrowHydrateAdjustResult> {
  const {
    tenantId,
    entityType,
    sourceSystem,
    records,
    resolvedSchema,
    supabaseUrl,
    serviceRoleKey,
  } = params;
  const registry = params.registry ?? MERGE_FIELD_REGISTRY;

  // 1. HYDRATE every record through the merge layer.
  const hydratedRecords: Record<string, unknown>[] = [];
  const provenance: Record<string, SemanticFieldValue>[] = [];
  const observedFields = new Set<string>();
  const consumedRawKeys = new Set<string>();
  let hydratedRecordCount = 0;

  for (const record of records) {
    const {
      data,
      appliedMap,
      provenance: recordProvenance,
    } = applyMergeFields(entityType, sourceSystem, record, registry);
    hydratedRecords.push(data);
    provenance.push(recordProvenance);
    if (Object.keys(appliedMap).length > 0) hydratedRecordCount += 1;
    for (const key of Object.keys(data)) observedFields.add(key);
    // Raw keys absorbed into a canonical merge field are no longer "new" — their
    // information now lives in the canonical field, so they must not trigger growth.
    for (const rawKey of Object.keys(appliedMap)) consumedRawKeys.add(rawKey);
  }

  // 2. DETECT growth against the resolved schema, ignoring absorbed raw keys.
  const growth = detectFieldGrowth({
    entityType,
    resolvedSchema,
    observedFields: Array.from(observedFields).filter((f) => !consumedRawKeys.has(f)),
    registry,
  });

  // 3. ADJUST only when something actually grew.
  let adjusted = false;
  if (growth.grew) {
    const grownFields = [...growth.newCanonicalFields, ...growth.newRawFields];

    // Observe a representative sample so the registry records data types/samples.
    const sample =
      hydratedRecords.find((r) => grownFields.some((f) => r[f] !== undefined)) ??
      hydratedRecords[0] ??
      {};
    const observationData: Record<string, unknown> = {};
    for (const f of grownFields) observationData[f] = sample[f];

    if (Object.keys(observationData).length > 0) {
      await observeAdaptiveSchemaFields({
        tenantId,
        entityType,
        sourceSystem,
        data: observationData,
        supabaseUrl,
        serviceRoleKey,
      });
    }

    // Bust the cache so the next resolveTenantAdaptiveSchema() picks up grown fields.
    clearResolvedAdaptiveSchemaCache(tenantId);
    adjusted = true;
  }

  return {
    ...growth,
    hydratedRecords,
    hydratedRecordCount,
    adjusted,
    provenance,
  };
}

// ── Derived Field Chain: Raw → Derived → Metric → KPI → Goal ──────────────────

/**
 * Derived field definition.
 * Fields calculated from other fields, forming the bridge between
 * raw operational data and business metrics.
 */
export interface DerivedFieldDefinition {
  /** Canonical name of the derived field */
  canonical: string;
  /** Entity type this belongs to */
  entityType: string;
  /** Semantic role */
  role: FieldRole;
  /** Fields this is derived from */
  derived_from: string[];
  /** Calculation function */
  calculate: (values: Record<string, unknown>) => unknown;
  /** Description of the derivation */
  description?: string;
}

/**
 * KPI (Key Performance Indicator) definition.
 * Business metrics that measure progress toward goals.
 */
export interface KPIDefinition {
  /** KPI identifier */
  id: string;
  /** KPI name */
  name: string;
  /** KPI description */
  description: string;
  /** Target value */
  target: number;
  /** Unit of measurement */
  unit: string;
  /** Fields that contribute to this KPI */
  contributing_fields: string[];
  /** Calculation formula */
  calculate: (values: Record<string, unknown>) => number;
  /** Time period */
  period: "daily" | "weekly" | "monthly" | "quarterly" | "yearly";
}

/**
 * Goal definition.
 * Business goals that KPIs contribute to achieving.
 */
export interface GoalDefinition {
  /** Goal identifier */
  id: string;
  /** Goal name */
  name: string;
  /** Goal description */
  description: string;
  /** KPIs that contribute to this goal */
  contributing_kpis: string[];
  /** Target achievement percentage */
  target_achievement: number;
  /** Timeframe */
  timeframe: string;
}

/**
 * Registry of derived fields.
 * These calculate business metrics from raw operational data.
 */
export const DERIVED_FIELD_REGISTRY: DerivedFieldDefinition[] = [
  // ── Sales derived fields ────────────────────────────────────────────────────
  {
    canonical: "win_rate",
    entityType: "opportunity",
    role: "score",
    derived_from: ["stage", "probability"],
    calculate: (values) => {
      const stage = values.stage;
      const probability = values.probability;
      if (stage === "closed_won") return 100;
      if (stage === "closed_lost") return 0;
      return probability || 0;
    },
    description: "Win rate calculated from stage and probability",
  },
  {
    canonical: "pipeline_velocity",
    entityType: "opportunity",
    role: "metric",
    derived_from: ["amount", "probability", "close_date"],
    calculate: (values) => {
      const amount = (values.amount as number) || 0;
      const probability = ((values.probability as number) || 0) / 100;
      const closeDate = values.close_date ? new Date(values.close_date as string) : null;
      const now = new Date();
      const daysUntilClose = closeDate
        ? Math.max(1, (closeDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
        : 30;
      return (amount * probability) / daysUntilClose;
    },
    description: "Daily pipeline velocity (weighted amount / days to close)",
  },
  {
    canonical: "deal_size",
    entityType: "opportunity",
    role: "metric",
    derived_from: ["amount"],
    calculate: (values) => {
      return values.amount || 0;
    },
    description: "Deal size (alias for amount)",
  },

  // ── Customer derived fields ─────────────────────────────────────────────────
  {
    canonical: "customer_health",
    entityType: "account",
    role: "score",
    derived_from: ["mrr", "payment_status", "support_tickets", "engagement"],
    calculate: (values) => {
      let score = 50; // Base
      if ((values.mrr as number) > 1000) score += 20;
      if (values.payment_status === "current") score += 15;
      if ((values.support_tickets as number) < 3) score += 10;
      if ((values.engagement as number) > 70) score += 5;
      return Math.min(100, score);
    },
    description: "Customer health score based on MRR, payments, support, and engagement",
  },
  {
    canonical: "lifetime_value",
    entityType: "account",
    role: "monetary",
    derived_from: ["mrr", "tenure_months"],
    calculate: (values) => {
      const mrr = (values.mrr as number) || 0;
      const tenureMonths = (values.tenure_months as number) || 12;
      return mrr * tenureMonths;
    },
    description: "Customer lifetime value (MRR × tenure)",
  },
  {
    canonical: "churn_probability",
    entityType: "account",
    role: "score",
    derived_from: ["customer_health", "payment_status", "support_tickets"],
    calculate: (values) => {
      const health = (values.customer_health as number) || 50;
      const paymentStatus = values.payment_status;
      const tickets = (values.support_tickets as number) || 0;

      let churnRisk = 100 - health;
      if (paymentStatus === "overdue") churnRisk += 20;
      if (tickets > 5) churnRisk += 10;
      return Math.min(100, Math.max(0, churnRisk));
    },
    description: "Churn probability based on health, payments, and support tickets",
  },

  // ── Financial derived fields ────────────────────────────────────────────────
  {
    canonical: "revenue_forecast",
    entityType: "opportunity",
    role: "monetary",
    derived_from: ["amount", "probability"],
    calculate: (values) => {
      const amount = (values.amount as number) || 0;
      const probability = ((values.probability as number) || 0) / 100;
      return amount * probability;
    },
    description: "Revenue forecast (amount × probability)",
  },
  {
    canonical: "monthly_recurring_revenue",
    entityType: "account",
    role: "monetary",
    derived_from: ["mrr"],
    calculate: (values) => {
      return values.mrr || 0;
    },
    description: "Monthly recurring revenue (alias for MRR)",
  },
  {
    canonical: "annual_recurring_revenue",
    entityType: "account",
    role: "monetary",
    derived_from: ["mrr"],
    calculate: (values) => {
      const mrr = (values.mrr as number) || 0;
      return mrr * 12;
    },
    description: "Annual recurring revenue (MRR × 12)",
  },
];

/**
 * Registry of KPIs.
 * Business metrics that measure progress toward organizational goals.
 */
export const KPI_REGISTRY: KPIDefinition[] = [
  // ── Revenue KPIs ────────────────────────────────────────────────────────────
  {
    id: "revenue",
    name: "Revenue",
    description: "Total revenue from all sources",
    target: 1000000,
    unit: "USD",
    contributing_fields: ["amount", "mrr", "arr", "revenue_forecast"],
    calculate: (values) => {
      const amount = (values.amount as number) || 0;
      const mrr = (values.mrr as number) || 0;
      const arr = (values.arr as number) || 0;
      const forecast = (values.revenue_forecast as number) || 0;
      return amount + mrr + arr + forecast;
    },
    period: "monthly",
  },
  {
    id: "pipeline_value",
    name: "Pipeline Value",
    description: "Total value of opportunities in pipeline",
    target: 5000000,
    unit: "USD",
    contributing_fields: ["amount", "probability"],
    calculate: (values) => {
      return (values.amount as number) || 0;
    },
    period: "monthly",
  },
  {
    id: "win_rate",
    name: "Win Rate",
    description: "Percentage of opportunities won",
    target: 30,
    unit: "percentage",
    contributing_fields: ["win_rate"],
    calculate: (values) => {
      return (values.win_rate as number) || 0;
    },
    period: "monthly",
  },

  // ── Customer KPIs ───────────────────────────────────────────────────────────
  {
    id: "customer_retention",
    name: "Customer Retention",
    description: "Percentage of customers retained",
    target: 95,
    unit: "percentage",
    contributing_fields: ["churn_rate", "renewal_rate"],
    calculate: (values) => {
      const renewalRate = (values.renewal_rate as number) || 0;
      return renewalRate * 100;
    },
    period: "monthly",
  },
  {
    id: "customer_satisfaction",
    name: "Customer Satisfaction",
    description: "Customer satisfaction score",
    target: 85,
    unit: "score",
    contributing_fields: ["nps", "csat", "customer_health"],
    calculate: (values) => {
      const nps = (values.nps as number) || 0;
      const csat = (values.csat as number) || 0;
      const health = (values.customer_health as number) || 0;
      return (nps + csat + health) / 3;
    },
    period: "monthly",
  },

  // ── Operational KPIs ────────────────────────────────────────────────────────
  {
    id: "ticket_resolution_time",
    name: "Ticket Resolution Time",
    description: "Average time to resolve support tickets",
    target: 24,
    unit: "hours",
    contributing_fields: ["resolution_time", "first_response_time"],
    calculate: (values) => {
      return (values.resolution_time as number) || 0;
    },
    period: "daily",
  },
  {
    id: "first_response_time",
    name: "First Response Time",
    description: "Average time to first response",
    target: 4,
    unit: "hours",
    contributing_fields: ["first_response_time"],
    calculate: (values) => {
      return (values.first_response_time as number) || 0;
    },
    period: "daily",
  },
];

/**
 * Registry of goals.
 * Business goals that KPIs contribute to achieving.
 */
export const GOAL_REGISTRY: GoalDefinition[] = [
  {
    id: "revenue_growth",
    name: "Revenue Growth",
    description: "Achieve 20% revenue growth YoY",
    contributing_kpis: ["revenue", "pipeline_value"],
    target_achievement: 120,
    timeframe: "2026",
  },
  {
    id: "customer_success",
    name: "Customer Success",
    description: "Maintain 95% customer retention rate",
    contributing_kpis: ["customer_retention", "customer_satisfaction"],
    target_achievement: 100,
    timeframe: "2026",
  },
  {
    id: "operational_excellence",
    name: "Operational Excellence",
    description: "Reduce average ticket resolution time to under 24 hours",
    contributing_kpis: ["ticket_resolution_time", "first_response_time"],
    target_achievement: 100,
    timeframe: "2026",
  },
];

/**
 * Calculate derived fields for an entity.
 */
export function calculateDerivedFields(
  entityType: string,
  data: Record<string, unknown>,
  registry: DerivedFieldDefinition[] = DERIVED_FIELD_REGISTRY
): Record<string, unknown> {
  const derivedFields = registry.filter((df) => df.entityType === entityType);
  const result: Record<string, unknown> = {};

  for (const df of derivedFields) {
    try {
      result[df.canonical] = df.calculate(data);
    } catch {
      // If calculation fails, skip this derived field
    }
  }

  return result;
}

/**
 * Calculate KPI contributions for an entity.
 */
export function calculateKPIContributions(
  data: Record<string, unknown>,
  registry: KPIDefinition[] = KPI_REGISTRY
): Array<{
  kpi_id: string;
  kpi_name: string;
  contribution_value: number;
  target: number;
  achievement_percentage: number;
}> {
  const contributions: Array<{
    kpi_id: string;
    kpi_name: string;
    contribution_value: number;
    target: number;
    achievement_percentage: number;
  }> = [];

  for (const kpi of registry) {
    try {
      const value = kpi.calculate(data);
      const achievementPercentage = kpi.target > 0 ? (value / kpi.target) * 100 : 0;

      contributions.push({
        kpi_id: kpi.id,
        kpi_name: kpi.name,
        contribution_value: value,
        target: kpi.target,
        achievement_percentage: achievementPercentage,
      });
    } catch {
      // If calculation fails, skip this KPI
    }
  }

  return contributions;
}
