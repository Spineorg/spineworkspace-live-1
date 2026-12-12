import {
  assessGrounding,
  type BusinessContextRef,
  type CurrentBusinessContext,
  type GroundingFreshness,
} from "@spineworkspace/spine-schema";

/**
 * Continuity Assembler (spine-hydration-lifecycle Phase 6).
 *
 * Promoted Memory (org_memory / personal_memory, written by the Memory Promotion
 * Engine in pipeline) is assembled into the Continuity scopes the Twin operates
 * from: org / team / role / personal. Cloudflare D1 only (spine-cache).
 *
 * Scope governance (R7.2 / R11.3): only APPROVED memory is surfaced for the
 * org/team/role scopes — staging memory is withheld until governed. Personal
 * scope is restricted to the requesting user. Tenant-isolated throughout.
 */

export type ContinuityScope = "org" | "team" | "role" | "personal";

export interface ContinuityQuery {
  tenantId: string;
  userId?: string;
  role?: string; // department/role used to filter role-scoped memory
  /** HTTP reads cannot infer authorization from the tenant-wide department. */
  allowTenantRoleFallback?: boolean;
  scopes?: ContinuityScope[];
  limit?: number;
  entityId?: string;
  accountId?: string;
  /** When set, org/team/role memory with `businessContextRef` is re-grounded and stale rows withheld (G50). */
  groundingContext?: CurrentBusinessContext;
}

export interface ContinuityMemory {
  id: string;
  topic: string;
  category: string;
  content: string;
  confidence: number | null;
  updatedAt: string;
  lineageRef: string | null;
}

async function hashOrgMemoryContent(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Approved memory with a stored hash is withheld when content drifted post-review (G37). */
async function filterApprovedOrgRows(
  rows: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> {
  const kept: Record<string, unknown>[] = [];
  for (const row of rows) {
    const boundHash = row.approved_content_hash as string | null | undefined;
    if (!boundHash) {
      kept.push(row);
      continue;
    }
    const current = await hashOrgMemoryContent(String(row.content ?? ""));
    if (current === boundHash) kept.push(row);
  }
  return kept;
}

/**
 * Memory-scope assembly for one continuity query (org/team/role/personal).
 *
 * F-007 repair (RCC-CTX-01 AC3): this is NOT the canonical ContinuityBundle —
 * that name is owned by `ActiveContextBundle` (`active-context.v1`,
 * @spineworkspace/context-contracts). This type feeds context assembly; it must
 * never be presented to cognition as the assembled bundle.
 */
export interface ContinuityMemoryScopes {
  tenantId: string;
  role: string | null;
  scopes: Record<ContinuityScope, ContinuityMemory[]>;
  counts: Record<ContinuityScope, number>;
  totalMemories: number;
  generatedAt: string;
  /** Resolved Twin identity context from tenant_spine_config.twin_context. */
  twinContext?: Record<string, unknown>;
  /** Governed tenant dimensions that qualify how work should be interpreted. */
  businessContext: Record<string, unknown>;
  /** Entity/account-scoped business context qualifying per-account interpretation (§11.1a). */
  entityBusinessContext?: Record<string, unknown>;
  /** Per-identity Twin activation thresholds (from twin_context). */
  activationThresholds?: { minMemories: number; minSignals: number; requireCreamy: boolean };
}

const DEFAULT_SCOPES: ContinuityScope[] = ["org", "team", "role", "personal"];

function safeParse<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function tenantBusinessContext(
  config: Record<string, unknown> | null,
  twinContext: Record<string, unknown>
): Record<string, unknown> {
  const parsedDomains = safeParse<unknown>(config?.domains, []);
  const domains = Array.isArray(parsedDomains)
    ? parsedDomains.filter((value): value is string => typeof value === "string" && Boolean(value))
    : [];
  const declared = recordValue(twinContext.businessContext || twinContext.business_context);
  const organizationType = nonEmptyString(config?.org_type);
  const industry = nonEmptyString(config?.industry);
  const companySize = nonEmptyString(config?.company_size);
  const userType = nonEmptyString(config?.user_type);
  const department = nonEmptyString(config?.department) || nonEmptyString(twinContext.department);

  return {
    ...(domains.length ? { domains } : {}),
    ...(organizationType ? { organization_type: organizationType } : {}),
    ...(industry ? { industry } : {}),
    ...(companySize ? { company_size: companySize } : {}),
    ...(userType ? { user_type: userType } : {}),
    ...(department ? { department } : {}),
    ...declared,
  };
}

export function parseGroundingContextInput(value: unknown): CurrentBusinessContext | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const objectiveId = nonEmptyString(record.objectiveId ?? record.objective_id);
  const goalId = nonEmptyString(record.goalId ?? record.goal_id);
  const contextSnapshotId = nonEmptyString(
    record.contextSnapshotId ?? record.context_snapshot_id
  );
  const contextVersion =
    typeof record.contextVersion === "number"
      ? record.contextVersion
      : typeof record.context_version === "number"
        ? record.context_version
        : undefined;
  const chainComplete =
    typeof record.chainComplete === "boolean"
      ? record.chainComplete
      : typeof record.chain_complete === "boolean"
        ? record.chain_complete
        : undefined;
  const freshness =
    typeof record.freshness === "string"
      ? (record.freshness as GroundingFreshness)
      : undefined;
  const rawKpiRefs = record.kpiRefs ?? record.kpi_refs;
  const kpiRefs = Array.isArray(rawKpiRefs)
    ? rawKpiRefs.filter((entry): entry is string => typeof entry === "string" && Boolean(entry))
    : undefined;

  if (!objectiveId && !goalId && !kpiRefs?.length && !contextSnapshotId) {
    return undefined;
  }

  return {
    ...(objectiveId ? { objectiveId } : {}),
    ...(goalId ? { goalId } : {}),
    ...(kpiRefs?.length ? { kpiRefs } : {}),
    ...(contextSnapshotId ? { contextSnapshotId } : {}),
    ...(contextVersion !== undefined ? { contextVersion } : {}),
    ...(chainComplete !== undefined ? { chainComplete } : {}),
    ...(freshness ? { freshness } : {}),
  };
}

function resolveGroundingContext(
  query: ContinuityQuery,
  twinContext: Record<string, unknown>,
  entityBusinessContext?: Record<string, unknown>
): CurrentBusinessContext | undefined {
  return (
    query.groundingContext ??
    parseGroundingContextInput(twinContext.groundingContext ?? twinContext.grounding_context) ??
    parseGroundingContextInput(
      twinContext.currentBusinessContext ?? twinContext.current_business_context
    ) ??
    parseGroundingContextInput(entityBusinessContext)
  );
}

function parseOrgMemoryBusinessContextRef(content: string): BusinessContextRef | undefined {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const ref = parsed.businessContextRef ?? parsed.business_context_ref;
    if (ref && typeof ref === "object" && !Array.isArray(ref)) {
      const formedAgainstAt = (ref as Record<string, unknown>).formedAgainstAt;
      if (typeof formedAgainstAt === "string" && formedAgainstAt) {
        return ref as BusinessContextRef;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export interface OrgMemoryGroundingPersistUpdate {
  memoryId: string;
  contentJson: string;
  lineageRef?: string | null;
}

export interface ContinuityAssemblerHooks {
  /** Private read capabilities may assess grounding without mutating it. */
  readOnly?: boolean;
  /** When Supermemory is configured, mirror stale grounding as historical/episodic metadata. */
  mirrorGroundingToSupermemory?: (
    updates: OrgMemoryGroundingPersistUpdate[],
    tenantId: string
  ) => Promise<void>;
}

function parseOrgMemoryContentRecord(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...(parsed as Record<string, unknown>) };
    }
  } catch {
    // Plain-text org memory has no JSON envelope.
  }
  return {};
}

function partitionGroundedOrgRows(
  rows: Record<string, unknown>[],
  current: CurrentBusinessContext | undefined
): { kept: Record<string, unknown>[]; persistUpdates: OrgMemoryGroundingPersistUpdate[] } {
  if (!current) return { kept: rows, persistUpdates: [] };

  const kept: Record<string, unknown>[] = [];
  const persistUpdates: OrgMemoryGroundingPersistUpdate[] = [];

  for (const row of rows) {
    const ref = parseOrgMemoryBusinessContextRef(String(row.content ?? ""));
    if (!ref) {
      kept.push(row);
      continue;
    }
    const assessment = assessGrounding(ref, current);
    if (!assessment.state.stale) {
      kept.push(row);
      continue;
    }
    const contentRecord = parseOrgMemoryContentRecord(String(row.content ?? ""));
    contentRecord.groundingState = assessment.state;
    persistUpdates.push({
      memoryId: String(row.id),
      contentJson: JSON.stringify(contentRecord),
      lineageRef: row.lineage_ref ? String(row.lineage_ref) : null,
    });
  }

  return { kept, persistUpdates };
}

/** Persist stale `groundingState` back to governed org_memory (G50). */
export async function persistOrgMemoryGroundingUpdates(
  db: D1Database,
  tenantId: string,
  updates: OrgMemoryGroundingPersistUpdate[]
): Promise<void> {
  if (updates.length === 0) return;
  const now = new Date().toISOString();
  const statements = updates.map((update) =>
    db
      .prepare(
        `UPDATE org_memory
            SET content = ?1, updated_at = ?2
          WHERE id = ?3 AND tenant_id = ?4`
      )
      .bind(update.contentJson, now, update.memoryId, tenantId)
  );
  await db.batch(statements);
}

function mapOrgRow(r: Record<string, unknown>): ContinuityMemory {
  return {
    id: String(r.id),
    topic: String(r.topic ?? ""),
    category: String(r.category ?? ""),
    content: String(r.content ?? ""),
    confidence: r.confidence === null || r.confidence === undefined ? null : Number(r.confidence),
    updatedAt: String(r.updated_at ?? r.created_at ?? ""),
    lineageRef: r.lineage_ref ? String(r.lineage_ref) : null,
  };
}

async function resolveEntityBusinessContext(
  db: D1Database,
  tenantId: string,
  entityId: string
): Promise<Record<string, unknown> | undefined> {
  try {
    const row = await db
      .prepare(
        `SELECT id, entity_type, name, metadata, updated_at
           FROM spine_entities
          WHERE tenant_id = ? AND (id = ? OR source_id = ?)
          LIMIT 1`
      )
      .bind(tenantId, entityId, entityId)
      .first<Record<string, unknown>>();

    if (!row) return undefined;

    const metadata = safeParse<Record<string, unknown>>(row.metadata, {});
    const entityBiz = recordValue(
      metadata.business_context || metadata.businessContext || metadata
    );

    const marketPosition = nonEmptyString(entityBiz.market_position || metadata.market_position);
    const cloudStrategy = nonEmptyString(entityBiz.cloud_strategy || metadata.cloud_strategy);
    const itComplexityScore = entityBiz.it_complexity_score ?? metadata.it_complexity_score ?? null;
    const legacySystemCount = entityBiz.legacy_system_count ?? metadata.legacy_system_count ?? null;
    const techMaturity = nonEmptyString(entityBiz.tech_maturity || metadata.tech_maturity);
    const businessModel = nonEmptyString(entityBiz.business_model || metadata.business_model);
    const growthStage = nonEmptyString(entityBiz.growth_stage || metadata.growth_stage);
    const tier = nonEmptyString(entityBiz.tier || metadata.tier);
    const objectiveId = nonEmptyString(
      entityBiz.objective_id ?? entityBiz.objectiveId ?? metadata.objective_id ?? metadata.objectiveId
    );
    const goalId = nonEmptyString(
      entityBiz.goal_id ?? entityBiz.goalId ?? metadata.goal_id ?? metadata.goalId
    );
    const contextSnapshotId = nonEmptyString(
      entityBiz.context_snapshot_id ??
        entityBiz.contextSnapshotId ??
        metadata.context_snapshot_id ??
        metadata.contextSnapshotId
    );

    return {
      entity_id: String(row.id),
      entity_name: String(row.name || ""),
      entity_type: String(row.entity_type || ""),
      ...(marketPosition ? { market_position: marketPosition } : {}),
      ...(cloudStrategy ? { cloud_strategy: cloudStrategy } : {}),
      ...(itComplexityScore !== null ? { it_complexity_score: itComplexityScore } : {}),
      ...(legacySystemCount !== null ? { legacy_system_count: legacySystemCount } : {}),
      ...(techMaturity ? { tech_maturity: techMaturity } : {}),
      ...(businessModel ? { business_model: businessModel } : {}),
      ...(growthStage ? { growth_stage: growthStage } : {}),
      ...(tier ? { tier } : {}),
      ...(objectiveId ? { objectiveId } : {}),
      ...(goalId ? { goalId } : {}),
      ...(contextSnapshotId ? { contextSnapshotId } : {}),
      ...entityBiz,
    };
  } catch (err) {
    console.warn("[continuity-assembler] Failed to resolve entity business context:", err);
    return undefined;
  }
}

/**
 * Assemble Continuity for a tenant/user/role from D1. Reads only governed
 * (approved) org/team/role memory + the user's personal memory.
 */
export async function assembleContinuity(
  db: D1Database,
  q: ContinuityQuery,
  hooks?: ContinuityAssemblerHooks
): Promise<ContinuityMemoryScopes> {
  const scopes = q.scopes && q.scopes.length ? q.scopes : DEFAULT_SCOPES;
  const limit = Math.min(q.limit ?? 50, 200);

  // Resolve Twin identity context from the schema (single D1 source). When the
  // caller doesn't pass a role, fall back to the tenant's department so the
  // role scope still populates (closes the Twin role-scope gap).
  let twinContext: Record<string, unknown> | undefined;
  let businessContext: Record<string, unknown> = {};
  let activationThresholds: ContinuityMemoryScopes["activationThresholds"];
  try {
    const cfg = await db
      .prepare(`SELECT * FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`)
      .bind(q.tenantId)
      .first<Record<string, unknown>>();
    twinContext = safeParse<Record<string, unknown>>(cfg?.twin_context ?? null, {});
    businessContext = tenantBusinessContext(cfg, twinContext);
    const at = (twinContext.activationThresholds || twinContext.activation_thresholds) as
      | ContinuityMemoryScopes["activationThresholds"]
      | undefined;
    if (at) activationThresholds = at;
  } catch {
    twinContext = {};
    businessContext = {};
  }

  const role =
    (q.role ? q.role.toUpperCase() : undefined) ||
    (q.allowTenantRoleFallback !== false && typeof twinContext?.department === "string"
      ? (twinContext.department as string).toUpperCase()
      : null);

  const targetEntityId = q.entityId || q.accountId;
  const entityBusinessContext = targetEntityId
    ? await resolveEntityBusinessContext(db, q.tenantId, targetEntityId)
    : undefined;
  const groundingContext = resolveGroundingContext(q, twinContext ?? {}, entityBusinessContext);

  const result: Record<ContinuityScope, ContinuityMemory[]> = {
    org: [],
    team: [],
    role: [],
    personal: [],
  };
  const groundingPersistUpdates: OrgMemoryGroundingPersistUpdate[] = [];

  if (scopes.includes("org")) {
    const rows = await db
      .prepare(
        `SELECT id, topic, category, content, confidence, updated_at, created_at, lineage_ref,
                approved_content_hash
           FROM org_memory
          WHERE tenant_id = ? AND governance_state = 'approved'
            AND (access_scope = 'org' OR access_scope IS NULL)
          ORDER BY confidence DESC, updated_at DESC
          LIMIT ?`
      )
      .bind(q.tenantId, limit)
      .all<Record<string, unknown>>();
    const approved = await filterApprovedOrgRows(rows.results || []);
    const { kept, persistUpdates } = partitionGroundedOrgRows(approved, groundingContext);
    groundingPersistUpdates.push(...persistUpdates);
    result.org = kept.map(mapOrgRow);
  }

  if (scopes.includes("team")) {
    const rows = await db
      .prepare(
        `SELECT id, topic, category, content, confidence, updated_at, created_at, lineage_ref,
                approved_content_hash
           FROM org_memory
          WHERE tenant_id = ? AND governance_state = 'approved' AND access_scope = 'team'
          ORDER BY confidence DESC, updated_at DESC
          LIMIT ?`
      )
      .bind(q.tenantId, limit)
      .all<Record<string, unknown>>();
    const approved = await filterApprovedOrgRows(rows.results || []);
    const { kept, persistUpdates } = partitionGroundedOrgRows(approved, groundingContext);
    groundingPersistUpdates.push(...persistUpdates);
    result.team = kept.map(mapOrgRow);
  }

  if (scopes.includes("role") && role) {
    // related_departments is a JSON array string; match the role token within it.
    const rows = await db
      .prepare(
        `SELECT id, topic, category, content, confidence, updated_at, created_at, lineage_ref,
                approved_content_hash
           FROM org_memory
          WHERE tenant_id = ? AND governance_state = 'approved'
            AND related_departments LIKE ?
          ORDER BY confidence DESC, updated_at DESC
          LIMIT ?`
      )
      .bind(q.tenantId, `%"${role}"%`, limit)
      .all<Record<string, unknown>>();
    const approved = await filterApprovedOrgRows(rows.results || []);
    const { kept, persistUpdates } = partitionGroundedOrgRows(approved, groundingContext);
    groundingPersistUpdates.push(...persistUpdates);
    result.role = kept.map(mapOrgRow);
  }

  if (scopes.includes("personal") && q.userId) {
    const rows = await db
      .prepare(
        `SELECT id, COALESCE(title, topic) as topic, category, content, NULL as confidence, updated_at, created_at, NULL as lineage_ref
           FROM personal_memory
          WHERE tenant_id = ? AND user_id = ?
          ORDER BY updated_at DESC
          LIMIT ?`
      )
      .bind(q.tenantId, q.userId, limit)
      .all<Record<string, unknown>>();
    result.personal = (rows.results || []).map(mapOrgRow);
  }

  if (!hooks?.readOnly) await persistOrgMemoryGroundingUpdates(db, q.tenantId, groundingPersistUpdates);
  if (!hooks?.readOnly && hooks?.mirrorGroundingToSupermemory && groundingPersistUpdates.length > 0) {
    await hooks.mirrorGroundingToSupermemory(groundingPersistUpdates, q.tenantId);
  }

  const counts: Record<ContinuityScope, number> = {
    org: result.org.length,
    team: result.team.length,
    role: result.role.length,
    personal: result.personal.length,
  };
  const totalMemories = counts.org + counts.team + counts.role + counts.personal;

  return {
    tenantId: q.tenantId,
    role,
    scopes: result,
    counts,
    totalMemories,
    generatedAt: new Date().toISOString(),
    twinContext,
    businessContext,
    ...(entityBusinessContext ? { entityBusinessContext } : {}),
    activationThresholds,
  };
}
