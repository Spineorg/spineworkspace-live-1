/**
 * SpineWorkspace bounded Active Context Worker.
 *
 * This Worker is callable only through Gateway. Domain assembly runs through
 * typed ports; this file supplies the D1 adapter for the existing tenant-linked
 * view schema. The browser never receives a database, cache, vector, or
 * provider access surface.
 */

import { DurableObject } from "cloudflare:workers";

import type {
  CanonicalSpineContext,
  ContextScope,
  EffectiveCapability,
  EvidenceBoundOutput,
  EvidenceItem,
  FreshnessSource,
  JsonValue,
  KnowledgeContext,
  MemoryItem,
  MemoryScopes,
  PolicySnapshot,
  WorkRootContext,
} from "@spineworkspace/context-contracts";
import {
  digestContextRequestBody,
  EFFECTIVE_CONFIG_AUTHORITY_HEADER,
  EFFECTIVE_CONFIG_SHA_HEADER,
  resolveConfigPin,
  verifyContextGatewayAssertion,
  type ContextGatewayAssertionClaim,
} from "@spineworkspace/context-contracts";
import {
  approvedOrgMemoryToMemoryItems,
  fetchApprovedOrgMemoryFromPipeline,
} from "./pipeline-approved-memory.js";
import { loadFabricCommunications } from "./fabric-communications.js";
import type {
  Entity360FormationAssessment,
  Entity360FormationInput,
  Entity360Projection,
  EntityContext,
  EntityContextEvidence,
  EntityContextProvenance,
  EntityContextUncertainty,
  ExternalIdentity,
  KnownEntityRelationship,
  LiveEntity,
  ResolvedRelatedEntity,
  UnresolvedEntityLink,
} from "@spineworkspace/types";

import {
  RANKING_BUDGET,
  classifyRankingOrigin,
  type ChainRelatedEntity,
  type RankingSignalInput,
  type RankingSignalOrigin,
  type RankingSignalSeverity,
} from "@spineworkspace/projection-engine";

import {
  ContextFetchError,
  createContextFetchService,
  deriveBusinessContext,
  resolveReadSnapshotObjectiveChain,
  type ContextFetchPorts,
  type ContextPlan,
  type ContextReadSnapshot,
  type LastFormedEntity360Snapshot,
} from "./context-plan.js";
import {
  alignmentToCurrentContext,
  parseGroundingFromContent,
  parseGroundingFromEntry,
  persistHotMemoryGroundingUpdates,
  persistMemoryGroundingUpdates,
  reassessMemoryGrounding,
  type MemoryGroundingSource,
} from "./memory-grounding.js";
import {
  parseAuthorizedContextFetchRequest,
  type AuthorizedContextFetchRequest,
  type TrustedContextIdentity,
} from "./request-validator.js";
import { hasCompleteStoredProvenanceFreshness } from "./entity360-gate.js";
import {
  loadContextAssemblyDashboard,
  recordContextAssemblyTrace,
} from "./context-assembly-trace.js";
import {
  applyContextInvalidation,
  isTargetSupersededByInvalidation,
} from "./context-invalidation.js";
import { resolveActiveTenant } from "./resolve-active-tenant.js";
import type { ContextAssemblyTrace } from "@spineworkspace/context-contracts";
import { loadGoalsCanvasSlice } from "./goals-context-loader.js";

export { resolveActiveTenant } from "./resolve-active-tenant.js";

export { ContextFetchError, createContextFetchService } from "./context-plan.js";
export { applyContextInvalidation } from "./context-invalidation.js";
export {
  loadContextAssemblyDashboard,
  recordContextAssemblyTrace,
} from "./context-assembly-trace.js";
export type { ContextFetchPorts, ContextPlan, ContextReadSnapshot } from "./context-plan.js";
export type { AuthorizedContextFetchRequest, TrustedContextIdentity } from "./request-validator.js";

export interface Env {
  DB: D1Database;
  /** Spine service. Canonical reads go to Neon through it, tenant-scoped. */
  SPINE?: Fetcher;
  /** Pipeline CACHE_DB: governed org_memory (approved/staging promotion queue). */
  PIPELINE?: Fetcher;
  MEMORY?: DurableObjectNamespace<ContextMemoryDO>;
  VECTORIZE?: VectorizeIndex;
  /** Context-only HMAC key; requests fail closed without it. */
  CONTEXT_FETCH_ASSERTION_SECRET?: string | { get(): Promise<string> };
  /** Observational EffectiveConfig pin. Null SHA when unset — never invented. */
  EFFECTIVE_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_AUTHORITY?: string;
}

interface EntityRow {
  entity_spine_id: string;
  tenant_id: string;
  canonical_type: string;
  canonical_key: string;
  display_label: string;
  lifecycle_state: string | null;
  attributes_json: string;
  source_summary_json: string;
  updated_at: string;
}

interface RelatedRow extends EntityRow {
  relationship_type: string;
  relationship_data_json: string;
  relationship_provenance_json: string;
  traversal_depth: number;
}

interface ViewRow {
  view_id: string;
  view_version: number;
  accepted_anchor_types_json: string;
  data_contract_json: string;
  projection_query_json: string;
  fetch_plan_json: string;
  field_projection_json: string;
  action_projection_json: string;
  freshness_policy_json: string;
}

interface ViewConfiguration {
  row: ViewRow;
  acceptedAnchorTypes: string[];
  dataContract: Record<string, JsonValue>;
  projectionQuery: Record<string, JsonValue>;
  fetchPlan: Record<string, JsonValue>;
  fieldProjection: Record<string, JsonValue>;
  actionProjection: Record<string, JsonValue>;
  freshnessPolicy: Record<string, JsonValue>;
}

interface SourceLinkRow {
  source_link_id: string;
  entity_spine_id: string | null;
  source_ref: string;
  source_layer: string;
  preview_text: string | null;
  relevance_confidence: number | null;
  source_timestamp_ref: string | null;
  created_at: string;
}

interface ExternalIdentityRow {
  entity_spine_id: string;
  provider: string;
  external_id: string;
  observed_at: string;
}

interface RelationshipDisclosure {
  targetEntityId: string;
  relationshipType: string;
  relationshipGroup?: string;
  relationshipClass?: string;
}

interface CompiledViewAccess {
  principalId: string;
  workspaceId?: string;
  roles: string[];
  permissions: string[];
  acceptedAnchorTypes: string[];
  allowedFields: string[];
  allowedEntitySections: string[];
  recordPolicyMode: "workspace" | "workspace_and_principal";
  principalField?: string;
  workspaceField: string;
  principalRestrictedRoles: string[];
  relationshipTypes: string[];
  maximumRelationshipNodes: number;
}

const PERMISSION_BY_SCOPE: Partial<Record<ContextScope, string>> = {
  knowledge: "knowledge:read",
  memory: "memory:read",
  evidence: "evidence:read",
  ai_output: "evidence:read",
  capabilities: "capability:read",
};

async function recordTraceBestEffort(env: Env, trace: ContextAssemblyTrace): Promise<void> {
  try {
    await recordContextAssemblyTrace(env.DB, trace);
  } catch (error) {
    // Observability must not fail assembly — but a trace that cannot be
    // stored must be visible (a silent FK mismatch kept context:traces empty).
    console.warn(
      JSON.stringify({
        level: "warn",
        code: "context_trace_record_failed",
        tenantId: trace.tenantId,
        fetchRunId: trace.fetchRunId,
        detail: error instanceof Error ? error.message : String(error),
      })
    );
  }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value as T;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function objectValue(value: unknown): Record<string, JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function numberValue(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function freshnessStatus(
  observedAt: string,
  now: Date,
  policy: Record<string, JsonValue>
): FreshnessSource["status"] {
  const ageMs = Math.max(0, now.getTime() - Date.parse(observedAt));
  const liveMs = numberValue(policy.liveWithinMinutes, 15) * 60_000;
  const recentMs = numberValue(policy.recentWithinHours, 24) * 3_600_000;
  const historicalMs = numberValue(policy.historicalAfterDays, 30) * 86_400_000;
  if (ageMs <= liveMs) return "live";
  if (ageMs <= recentMs) return "recent";
  if (ageMs >= historicalMs) return "historical";
  return "stale";
}

function freshnessScore(status: FreshnessSource["status"]): number {
  if (status === "live") return 1;
  if (status === "recent") return 0.75;
  if (status === "stale") return 0.25;
  return 0.1;
}

async function loadView(
  db: D1Database,
  tenantId: string,
  viewId: string
): Promise<ViewConfiguration> {
  const row = await db
    .prepare(
      `SELECT view_id, view_version, fetch_plan_json, field_projection_json,
              action_projection_json, freshness_policy_json,
              accepted_anchor_types_json, data_contract_json, projection_query_json
         FROM tenant_view_registry
        WHERE tenant_id = ?1 AND view_id = ?2 AND status = 'active'
        ORDER BY view_version DESC LIMIT 1`
    )
    .bind(tenantId, viewId)
    .first<ViewRow>();
  if (!row) throw new ContextFetchError("PROJECTION_NOT_FOUND", 404);
  return {
    row,
    acceptedAnchorTypes: parseJson(row.accepted_anchor_types_json, []),
    dataContract: parseJson(row.data_contract_json, {}),
    projectionQuery: parseJson(row.projection_query_json, {}),
    fetchPlan: parseJson(row.fetch_plan_json, {}),
    fieldProjection: parseJson(row.field_projection_json, {}),
    actionProjection: parseJson(row.action_projection_json, {}),
    freshnessPolicy: parseJson(row.freshness_policy_json, {}),
  };
}

function safeJsonField(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(value) ? value : undefined;
}

function nestedObject(value: Record<string, JsonValue>, key: string): Record<string, JsonValue> {
  return objectValue(value[key]);
}

function compileViewAccess(
  view: ViewConfiguration,
  identity: TrustedContextIdentity
): CompiledViewAccess {
  const access = nestedObject(view.dataContract, "access");
  const allowedRoles = stringArray(view.dataContract.allowedRoles ?? access.roles);
  const requiredPermissions = stringArray(
    view.dataContract.requiredPermissions ?? access.permissions
  );
  if (!allowedRoles.length || !identity.roles.some((role) => allowedRoles.includes(role))) {
    throw new ContextFetchError("PROJECTION_FORBIDDEN", 403);
  }
  if (requiredPermissions.some((permission) => !identity.permissions.includes(permission))) {
    throw new ContextFetchError("PROJECTION_FORBIDDEN", 403);
  }

  const rowPolicy = nestedObject(view.projectionQuery, "rowPolicy");
  const recordPolicyMode = rowPolicy.mode;
  const workspaceField = safeJsonField(rowPolicy.workspaceField);
  const principalField = safeJsonField(rowPolicy.principalField);
  const principalRestrictedRoles = stringArray(rowPolicy.principalRestrictedRoles);
  if (
    (recordPolicyMode !== "workspace" && recordPolicyMode !== "workspace_and_principal") ||
    !workspaceField ||
    !identity.workspaceId ||
    (recordPolicyMode === "workspace_and_principal" &&
      (!principalField || !principalRestrictedRoles.length)) ||
    !view.acceptedAnchorTypes.length
  ) {
    throw new ContextFetchError("PROJECTION_POLICY_INVALID", 403);
  }
  const relationPlan = nestedObject(view.fetchPlan, "relations");
  return {
    principalId: identity.principalId,
    ...(identity.workspaceId ? { workspaceId: identity.workspaceId } : {}),
    roles: [...identity.roles],
    permissions: [...identity.permissions],
    acceptedAnchorTypes: [...view.acceptedAnchorTypes],
    allowedFields: stringArray(view.fieldProjection.allowed),
    allowedEntitySections: stringArray(view.fieldProjection.sections).filter((section) =>
      [
        "externalIdentities",
        "provenance",
        "evidence",
        "knownRelationships",
        "unresolvedLinks",
        "uncertainties",
      ].includes(section)
    ),
    recordPolicyMode,
    ...(principalField ? { principalField } : {}),
    workspaceField,
    principalRestrictedRoles,
    relationshipTypes: stringArray(relationPlan.types),
    maximumRelationshipNodes: Math.max(
      1,
      Math.min(100, numberValue(relationPlan.maximumNodes, 25))
    ),
  };
}

function jsonPath(field: string): string {
  return `$.${field.split(".").join(".")}`;
}

function assertPlanAuthority(plan: ContextPlan, access: CompiledViewAccess): void {
  if (
    plan.principalId !== access.principalId ||
    plan.workspaceId !== access.workspaceId ||
    JSON.stringify(plan.roles) !== JSON.stringify(access.roles)
  ) {
    throw new ContextFetchError("CONTEXT_AUTHORITY_MISMATCH", 403);
  }
}

async function loadEntity(
  db: D1Database,
  plan: ContextPlan,
  access: CompiledViewAccess
): Promise<EntityRow> {
  assertPlanAuthority(plan, access);
  if (!access.acceptedAnchorTypes.length) {
    throw new ContextFetchError("ENTITY_NOT_ACCESSIBLE", 404);
  }
  const predicates = ["tenant_id = ?", "entity_spine_id = ?", "deleted_at IS NULL"];
  const bindings: unknown[] = [plan.tenantId, plan.selectedEntityId];
  predicates.push(`canonical_type IN (${access.acceptedAnchorTypes.map(() => "?").join(",")})`);
  bindings.push(...access.acceptedAnchorTypes);
  if (!access.workspaceId) throw new ContextFetchError("ENTITY_NOT_ACCESSIBLE", 404);
  predicates.push(`json_extract(attributes_json, ?) = ?`);
  bindings.push(jsonPath(access.workspaceField), access.workspaceId);
  if (
    access.recordPolicyMode === "workspace_and_principal" &&
    access.principalField &&
    access.roles.some((role) => access.principalRestrictedRoles.includes(role))
  ) {
    predicates.push(`json_extract(attributes_json, ?) = ?`);
    bindings.push(jsonPath(access.principalField), access.principalId);
  }
  const row = await db
    .prepare(
      `SELECT entity_spine_id, tenant_id, canonical_type, canonical_key,
              display_label, lifecycle_state, attributes_json,
              source_summary_json, updated_at
         FROM entity_spine
        WHERE ${predicates.join(" AND ")}`
    )
    .bind(...bindings)
    .first<EntityRow>();
  if (!row) throw new ContextFetchError("ENTITY_NOT_ACCESSIBLE", 404);
  if (plan.selectedEntityType && row.canonical_type !== plan.selectedEntityType) {
    throw new ContextFetchError("ENTITY_TYPE_MISMATCH", 409);
  }
  return row;
}

interface WorkItemRow {
  work_item_id: string;
  tenant_id: string;
  entity_spine_id: string;
  workspace_id: string;
  department_key: string;
  object_type: string;
  account_id: string | null;
  title: string;
  status: string;
  priority: string;
  owner_user_id: string | null;
  assignee_user_id: string | null;
  due_at: string | null;
  updated_at: string;
}

async function loadWorkRoot(
  db: D1Database,
  plan: ContextPlan
): Promise<{ workRoot: WorkRootContext | null; uncertainties: EntityContextUncertainty[] }> {
  const workId = plan.assemblyIntent.workId?.trim();
  if (!workId) return { workRoot: null, uncertainties: [] };

  const row = await db
    .prepare(
      `SELECT work_item_id, tenant_id, entity_spine_id, workspace_id, department_key,
              object_type, account_id, title, status, priority, owner_user_id,
              assignee_user_id, due_at, updated_at
         FROM work_items
        WHERE tenant_id = ? AND work_item_id = ?`
    )
    .bind(plan.tenantId, workId)
    .first<WorkItemRow>();

  if (!row) {
    return {
      workRoot: null,
      uncertainties: [
        {
          code: "work_root_unresolved",
          summary: `Work ${workId} was requested but is not available in this tenant.`,
          sourceRefs: [`work:${workId}`],
        },
      ],
    };
  }

  if (plan.workspaceId && row.workspace_id && row.workspace_id !== plan.workspaceId) {
    return {
      workRoot: null,
      uncertainties: [
        {
          code: "work_root_unresolved",
          summary: `Work ${workId} was requested but is not available in this workspace.`,
          sourceRefs: [`work:${workId}`],
        },
      ],
    };
  }

  const entityIds = [row.entity_spine_id];
  if (row.account_id && row.account_id !== row.entity_spine_id) {
    entityIds.push(row.account_id);
  }

  const workRoot: WorkRootContext = {
    workId: row.work_item_id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    linkedEntityId: row.entity_spine_id,
    updatedAt: row.updated_at,
    neighborhood: {
      entityIds,
      ...(row.account_id ? { accountId: row.account_id } : {}),
    },
    source: "spine_work_item",
    ...(row.due_at ? { dueAt: row.due_at } : {}),
    ...(row.account_id ? { accountId: row.account_id } : {}),
    ...(row.department_key ? { departmentKey: row.department_key } : {}),
    ...(row.object_type ? { objectType: row.object_type } : {}),
    ...(row.owner_user_id ? { ownerUserId: row.owner_user_id } : {}),
    ...(row.assignee_user_id ? { assigneeUserId: row.assignee_user_id } : {}),
  };

  const uncertainties: EntityContextUncertainty[] = [];
  if (row.entity_spine_id !== plan.selectedEntityId) {
    uncertainties.push({
      code: "work_root_anchor_mismatch",
      summary:
        "Work is the graph root; the selected entity is a neighborhood member, not a replacement Work.",
      sourceRefs: [`work:${workId}`, `entity:${plan.selectedEntityId}`],
    });
  }

  return { workRoot, uncertainties };
}

interface SignalRow {
  signal_id: string;
  subject_spine_id: string;
  signal_type: string;
  severity: string;
  origin_json: string;
  expires_at: string | null;
}

function parseRankingSeverity(value: string): RankingSignalSeverity | undefined {
  if (
    value === "critical" ||
    value === "high" ||
    value === "medium" ||
    value === "low" ||
    value === "info"
  ) {
    return value;
  }
  return undefined;
}

function parseRankingOrigin(originJson: string): RankingSignalOrigin {
  const origin = parseJson<Record<string, unknown>>(originJson, {});
  return classifyRankingOrigin(origin.generated_by);
}

async function loadSignals(
  db: D1Database,
  tenantId: string,
  subjectIds: string[],
  now: Date
): Promise<RankingSignalInput[]> {
  const uniqueIds = [...new Set(subjectIds.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (!uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const rows = await db
    .prepare(
      `SELECT signal_id, subject_spine_id, signal_type, severity, origin_json, expires_at
         FROM signals
        WHERE tenant_id = ?
          AND status = 'open'
          AND subject_spine_id IN (${placeholders})
        ORDER BY signal_id
        LIMIT ?`
    )
    .bind(tenantId, ...uniqueIds, RANKING_BUDGET.maxSignals)
    .all<SignalRow>();

  return rows.results
    .map((row) => {
      const severity = parseRankingSeverity(row.severity);
      if (!severity) return null;
      const expiresAt = row.expires_at ? Date.parse(row.expires_at) : Number.NaN;
      const stale = Number.isFinite(expiresAt) && expiresAt < now.getTime();
      const signal: RankingSignalInput = {
        signalId: row.signal_id,
        type: row.signal_type,
        severity,
        origin: parseRankingOrigin(row.origin_json),
        evidenceRefs: [`signal:${row.signal_id}`, `entity:${row.subject_spine_id}`],
        ...(stale ? { stale: true } : {}),
      };
      return signal;
    })
    .filter((signal): signal is RankingSignalInput => signal !== null);
}

function getPath(value: Record<string, JsonValue>, path: string[]): JsonValue | undefined {
  let cursor: JsonValue = value;
  for (const segment of path) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) return undefined;
    cursor = cursor[segment];
  }
  return cursor;
}

function setPath(target: Record<string, JsonValue>, path: string[], value: JsonValue): void {
  let cursor = target;
  for (const segment of path.slice(0, -1)) {
    const next = cursor[segment];
    if (!next || typeof next !== "object" || Array.isArray(next)) cursor[segment] = {};
    cursor = cursor[segment] as Record<string, JsonValue>;
  }
  cursor[path[path.length - 1]] = structuredClone(value);
}

function projectFields(
  source: Record<string, JsonValue>,
  allowedFields: string[]
): Record<string, JsonValue> {
  const result: Record<string, JsonValue> = {};
  for (const allowed of allowedFields) {
    const path = allowed.split(".").filter(Boolean);
    if (!path.length) continue;
    const value = getPath(source, path);
    if (value !== undefined) setPath(result, path, value);
  }
  return result;
}

async function loadRelated(
  db: D1Database,
  plan: ContextPlan,
  access: CompiledViewAccess
): Promise<RelatedRow[]> {
  if (!plan.scopes.includes("relationships") || plan.relationshipDepth === 0) return [];
  if (!access.relationshipTypes.length) return [];
  const typeCount = access.relationshipTypes.length;
  const typePlaceholders = access.relationshipTypes.map((_, index) => `?${3 + index}`).join(",");
  const depthIdx = 3 + typeCount;
  const recursiveLimitIdx = depthIdx + 1;
  const esTenantIdx = recursiveLimitIdx + 1;
  const rowPredicates: string[] = [];
  const rowBindings: unknown[] = [];
  let rowBindIdx = esTenantIdx + 1;
  if (access.workspaceField) {
    if (!access.workspaceId) return [];
    rowPredicates.push(`json_extract(es.attributes_json, ?${rowBindIdx}) = ?${rowBindIdx + 1}`);
    rowBindings.push(jsonPath(access.workspaceField), access.workspaceId);
    rowBindIdx += 2;
  }
  if (
    access.principalField &&
    access.roles.some((role) => access.principalRestrictedRoles.includes(role))
  ) {
    rowPredicates.push(`json_extract(es.attributes_json, ?${rowBindIdx}) = ?${rowBindIdx + 1}`);
    rowBindings.push(jsonPath(access.principalField), access.principalId);
    rowBindIdx += 2;
  }
  const finalLimitIdx = rowBindIdx;
  const result = await db
    .prepare(
      `WITH RECURSIVE reachable(entity_id, traversal_depth, path,
             relationship_type, relationship_data_json, relationship_provenance_json) AS (
         SELECT ?1, 0, ',' || ?1 || ',', '', '{}', '{}'
         UNION ALL
         SELECT CASE WHEN r.source_spine_id = reachable.entity_id
                     THEN r.target_spine_id ELSE r.source_spine_id END,
                reachable.traversal_depth + 1,
                reachable.path || CASE WHEN r.source_spine_id = reachable.entity_id
                                       THEN r.target_spine_id ELSE r.source_spine_id END || ',',
                r.relationship_type, r.relationship_data_json, r.provenance_json
           FROM reachable
           JOIN spine_relationships r
             ON r.tenant_id = ?2 AND r.valid_to IS NULL
            AND r.relationship_type IN (${typePlaceholders})
            AND (r.source_spine_id = reachable.entity_id OR r.target_spine_id = reachable.entity_id)
          WHERE reachable.traversal_depth < ?${depthIdx}
            AND instr(reachable.path, ',' || CASE WHEN r.source_spine_id = reachable.entity_id
                                                 THEN r.target_spine_id ELSE r.source_spine_id END || ',') = 0
          LIMIT ?${recursiveLimitIdx}
       )
       SELECT es.entity_spine_id, es.tenant_id, es.canonical_type, es.canonical_key,
              es.display_label, es.lifecycle_state, es.attributes_json,
              es.source_summary_json, es.updated_at,
              reachable.relationship_type, reachable.relationship_data_json,
              reachable.relationship_provenance_json, MIN(reachable.traversal_depth) AS traversal_depth
         FROM reachable
         JOIN entity_spine es ON es.entity_spine_id = reachable.entity_id AND es.tenant_id = ?${esTenantIdx}
        WHERE reachable.traversal_depth > 0 AND es.deleted_at IS NULL
          ${rowPredicates.length ? `AND ${rowPredicates.join(" AND ")}` : ""}
        GROUP BY es.entity_spine_id
        ORDER BY traversal_depth, es.entity_spine_id
        LIMIT ?${finalLimitIdx}`
    )
    .bind(
      plan.selectedEntityId,
      plan.tenantId,
      ...access.relationshipTypes,
      plan.relationshipDepth,
      access.maximumRelationshipNodes + 1,
      plan.tenantId,
      ...rowBindings,
      access.maximumRelationshipNodes
    )
    .all<RelatedRow>();
  return result.results;
}

async function loadExternalIdentities(
  db: D1Database,
  tenantId: string,
  entityIds: string[]
): Promise<Map<string, ExternalIdentityRow[]>> {
  const output = new Map<string, ExternalIdentityRow[]>();
  if (!entityIds.length) return output;
  const placeholders = entityIds.map(() => "?").join(",");
  const rows = await db
    .prepare(
      `SELECT entity_spine_id, provider, external_id, observed_at
         FROM external_identities
        WHERE tenant_id = ? AND active = 1 AND entity_spine_id IN (${placeholders})
        ORDER BY source_priority, observed_at DESC`
    )
    .bind(tenantId, ...entityIds)
    .all<ExternalIdentityRow>();
  for (const row of rows.results) {
    output.set(row.entity_spine_id, [...(output.get(row.entity_spine_id) ?? []), row]);
  }
  return output;
}

async function loadSourceLinks(
  db: D1Database,
  tenantId: string,
  entityIds: string[]
): Promise<Map<string, SourceLinkRow[]>> {
  const output = new Map<string, SourceLinkRow[]>();
  if (!entityIds.length) return output;
  const placeholders = entityIds.map(() => "?").join(",");
  const rows = await db
    .prepare(
      `SELECT source_link_id, entity_spine_id, source_ref, source_layer,
              preview_text, relevance_confidence, source_timestamp_ref, created_at
         FROM source_links
        WHERE tenant_id = ? AND entity_spine_id IN (${placeholders})
          AND (expires_at IS NULL OR expires_at > datetime('now'))
        ORDER BY is_primary DESC, relevance_confidence DESC, created_at DESC
        LIMIT 100`
    )
    .bind(tenantId, ...entityIds)
    .all<SourceLinkRow>();
  for (const row of rows.results) {
    if (!row.entity_spine_id) continue;
    output.set(row.entity_spine_id, [...(output.get(row.entity_spine_id) ?? []), row]);
  }
  return output;
}

function sourceObservation(
  link: SourceLinkRow,
  now: Date,
  policy: Record<string, JsonValue>
): {
  observedAt: string;
  status: FreshnessSource["status"];
  uncertainty?: EntityContextUncertainty;
} {
  if (link.source_timestamp_ref && Number.isFinite(Date.parse(link.source_timestamp_ref))) {
    return {
      observedAt: link.source_timestamp_ref,
      status: freshnessStatus(link.source_timestamp_ref, now, policy),
    };
  }
  return {
    observedAt: link.created_at,
    status: "historical",
    uncertainty: {
      code: "evidence_timestamp_unknown",
      summary: `Evidence ${link.source_link_id} has no valid source observation timestamp`,
      sourceRefs: [link.source_ref],
    },
  };
}

async function loadUnresolved(
  db: D1Database,
  tenantId: string,
  entityId: string
): Promise<{ links: UnresolvedEntityLink[]; uncertainties: EntityContextUncertainty[] }> {
  const links = await db
    .prepare(
      `SELECT source_ref, reason FROM entity_context_unresolved_links
        WHERE tenant_id = ?1 AND anchor_spine_id = ?2 AND status = 'open'
        ORDER BY created_at LIMIT 100`
    )
    .bind(tenantId, entityId)
    .all<{ source_ref: string; reason: string }>();
  const uncertaintyRows = await db
    .prepare(
      `SELECT code, summary, source_refs_json FROM entity_context_uncertainties
        WHERE tenant_id = ?1 AND anchor_spine_id = ?2 AND status = 'open'
        ORDER BY created_at LIMIT 100`
    )
    .bind(tenantId, entityId)
    .all<{ code: string; summary: string; source_refs_json: string }>();
  return {
    links: links.results.map((row) => ({ sourceRef: row.source_ref, reason: row.reason })),
    uncertainties: uncertaintyRows.results.map((row) => ({
      code: row.code,
      summary: row.summary,
      sourceRefs: parseJson(row.source_refs_json, []),
    })),
  };
}

function relationshipDisclosure(row: RelatedRow): RelationshipDisclosure {
  const data = parseJson<Record<string, JsonValue>>(row.relationship_data_json, {});
  return {
    targetEntityId: row.entity_spine_id,
    relationshipType: row.relationship_type,
    ...(typeof data.relationshipGroup === "string"
      ? { relationshipGroup: data.relationshipGroup }
      : {}),
    ...(typeof data.relationshipClass === "string"
      ? { relationshipClass: data.relationshipClass }
      : {}),
  };
}

function buildLiveEntity(
  row: EntityRow,
  identities: ExternalIdentityRow[],
  sourceLinks: SourceLinkRow[],
  knownRelationships: KnownEntityRelationship[],
  unresolvedLinks: UnresolvedEntityLink[],
  uncertainties: EntityContextUncertainty[],
  now: Date,
  freshnessPolicy: Record<string, JsonValue>,
  access: CompiledViewAccess
): LiveEntity {
  const sectionAllowed = (section: string) => access.allowedEntitySections.includes(section);
  const externalIdentities: ExternalIdentity[] = sectionAllowed("externalIdentities")
    ? identities.map((identity) => ({
        source: identity.provider,
        externalId: identity.external_id,
      }))
    : [];
  const provenance: EntityContextProvenance[] = sectionAllowed("provenance")
    ? identities.length
      ? identities.map((identity) => ({
          sourceRef: `${identity.provider}:${identity.external_id}`,
          observedAt: identity.observed_at,
        }))
      : [{ sourceRef: `spine:${row.entity_spine_id}`, observedAt: row.updated_at }]
    : [];
  const evidence: EntityContextEvidence[] = sectionAllowed("evidence")
    ? sourceLinks.map((link) => ({
        sourceRef: link.source_link_id,
        observedAt: sourceObservation(link, now, freshnessPolicy).observedAt,
        ...(link.preview_text ? { summary: link.preview_text } : {}),
      }))
    : [];
  const status = freshnessStatus(row.updated_at, now, freshnessPolicy);
  return {
    canonicalId: row.entity_spine_id,
    canonicalType: row.canonical_type,
    lifecycleState: row.lifecycle_state ?? "unknown",
    externalIdentities,
    provenance,
    freshness: freshnessScore(status),
    evidence,
    knownRelationships: sectionAllowed("knownRelationships") ? knownRelationships : [],
    unresolvedLinks: sectionAllowed("unresolvedLinks") ? unresolvedLinks : [],
    uncertainties: sectionAllowed("uncertainties") ? uncertainties : [],
  };
}

function externalIdentityTimestampUncertainties(
  identities: ExternalIdentityRow[]
): EntityContextUncertainty[] {
  return identities.flatMap((identity) => {
    if (isValidTimestamp(identity.observed_at)) return [];
    const sourceRef = `${identity.provider}:${identity.external_id}`;
    return [
      {
        code: "external_identity_timestamp_unknown",
        summary: `External identity ${sourceRef} has no valid observation timestamp`,
        sourceRefs: [sourceRef],
      },
    ];
  });
}

interface LoadedMemory {
  memory: MemoryScopes;
  sources: Map<string, MemoryGroundingSource>;
}

function memoryItemGovernance(
  approvalId: string | null | undefined
): Pick<MemoryItem, "role" | "governanceState"> {
  if (approvalId) {
    return { role: "approved_memory", governanceState: "approved" };
  }
  return { role: "memory_candidate", governanceState: "staging" };
}

async function loadMemory(
  env: Env,
  plan: ContextPlan,
  access: CompiledViewAccess
): Promise<LoadedMemory> {
  const output: MemoryScopes = {
    session: [],
    user: [],
    work: [],
    entity: [],
    organization: [],
  };
  const sources = new Map<string, MemoryGroundingSource>();
  if (!plan.scopes.includes("memory")) return { memory: output, sources };
  if (env.MEMORY) {
    const addresses = [
      { scope: "session" as const, ownerId: plan.sessionId },
      { scope: "user" as const, ownerId: access.principalId },
      ...(access.workspaceId ? [{ scope: "work" as const, ownerId: access.workspaceId }] : []),
    ];
    const hotResponses = await Promise.all(
      addresses.map(async ({ scope, ownerId }) => {
        const durableId = env.MEMORY!.idFromName(`${plan.tenantId}:${scope}:${ownerId}`);
        const response = await env.MEMORY!.get(durableId).fetch("https://memory.internal/context", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tenant_id: plan.tenantId,
            scope,
            owner_id: ownerId,
            limit: 12,
          }),
        });
        return { scope, ownerId, response };
      })
    );
    for (const { scope, ownerId, response } of hotResponses) {
      if (!response.ok) continue;
      const hot = (await response.json()) as Record<string, unknown[]>;
      for (const value of hot[scope] ?? []) {
        if (!isRecord(value)) continue;
        const memoryId = value.memoryId ?? value.memory_id;
        const observedAt = value.observedAt ?? value.updated_at;
        if (typeof memoryId !== "string" || typeof observedAt !== "string") continue;
        output[scope].push({
          memoryId,
          summary: typeof value.summary === "string" ? value.summary : "",
          sourceRefs: stringArray(value.sourceRefs ?? value.source_refs),
          observedAt,
          ...(typeof value.confidence === "number" ? { confidence: value.confidence } : {}),
          authority: "derived",
          role: "memory_candidate",
          governanceState: "staging",
          writeAuthority: "context-request",
        });
        const parsedGrounding = parseGroundingFromEntry(value);
        if (parsedGrounding.businessContextRef) {
          sources.set(memoryId, {
            memoryId,
            businessContextRef: parsedGrounding.businessContextRef,
            contentRecord: parsedGrounding.contentRecord,
            origin: "do",
            doScope: scope,
            doOwnerId: ownerId,
          });
        }
      }
    }
  }
  const rows = await env.DB.prepare(
    `SELECT memory_id, memory_scope, summary, source_refs_json, updated_at, confidence, content_json, approval_id
         FROM memory_entries
        WHERE tenant_id = ?1 AND status = 'active'
          AND (expires_at IS NULL OR expires_at > datetime('now'))
          AND (
            (memory_scope = 'entity' AND subject_spine_id = ?2)
            OR (memory_scope = 'user' AND user_id = ?3)
            OR (memory_scope = 'work' AND workspace_id = ?4)
            OR memory_scope = 'org'
          )
        ORDER BY updated_at DESC LIMIT 100`
  )
    .bind(plan.tenantId, plan.selectedEntityId, access.principalId, access.workspaceId ?? null)
    .all<{
      memory_id: string;
      memory_scope: string;
      summary: string | null;
      source_refs_json: string;
      updated_at: string;
      confidence: number | null;
      content_json: string | null;
      approval_id: string | null;
    }>();
  const keyByScope: Record<string, keyof MemoryScopes> = {
    session: "session",
    user: "user",
    work: "work",
    entity: "entity",
    org: "organization",
  };
  for (const row of rows.results) {
    const key = keyByScope[row.memory_scope];
    if (!key) continue;
    const governance = memoryItemGovernance(row.approval_id);
    const item: MemoryItem = {
      memoryId: row.memory_id,
      summary: row.summary ?? "",
      sourceRefs: parseJson(row.source_refs_json, []),
      observedAt: row.updated_at,
      ...(row.confidence === null ? {} : { confidence: row.confidence }),
      authority: governance.role === "approved_memory" ? "canonical" : "derived",
      ...governance,
      writeAuthority: "context-request",
    };
    output[key].push(item);
    const parsedContent = parseGroundingFromContent(parseJson(row.content_json ?? "{}", {}));
    sources.set(row.memory_id, {
      memoryId: row.memory_id,
      businessContextRef: parsedContent.businessContextRef,
      contentRecord: parsedContent.contentRecord,
      origin: "d1",
    });
  }

  const approvedRows = await fetchApprovedOrgMemoryFromPipeline(env.PIPELINE, plan.tenantId, {
    entitySpineId: plan.selectedEntityId,
    limit: 80,
  });
  const approvedItems = approvedOrgMemoryToMemoryItems(approvedRows);
  const seenOrg = new Set(output.organization.map((m) => m.memoryId));
  for (const item of approvedItems) {
    if (seenOrg.has(item.memoryId)) continue;
    seenOrg.add(item.memoryId);
    output.organization.push(item);
  }

  return { memory: output, sources };
}

async function loadAiOutputs(db: D1Database, plan: ContextPlan): Promise<EvidenceBoundOutput[]> {
  if (!plan.scopes.includes("ai_output")) return [];
  const rows = await db
    .prepare(
      `SELECT output_id, content, evidence_ids_json, uncertainty_json
         FROM evidence_bound_ai_outputs
        WHERE tenant_id = ?1 AND entity_spine_id = ?2 AND status = 'active'
          AND (expires_at IS NULL OR expires_at > datetime('now'))
        ORDER BY created_at DESC LIMIT 20`
    )
    .bind(plan.tenantId, plan.selectedEntityId)
    .all<{
      output_id: string;
      content: string;
      evidence_ids_json: string;
      uncertainty_json: string;
    }>();
  return rows.results.map((row) => ({
    outputId: row.output_id,
    content: row.content,
    evidenceIds: parseJson(row.evidence_ids_json, []),
    uncertainty: parseJson(row.uncertainty_json, []),
  }));
}

function resolveCapabilities(
  actions: Record<string, JsonValue>,
  include: boolean,
  access: CompiledViewAccess
): EffectiveCapability[] {
  if (!include) return [];
  return Object.entries(actions)
    .filter(([, value]) => value !== false && value !== null)
    .map(([action, value]) => {
      if (typeof value === "string") {
        return {
          capabilityId: value,
          allowed: false,
          reason: "policy_not_evaluated",
          requiresApproval: true,
        };
      }
      const policy = objectValue(value);
      const allowedRoles = stringArray(policy.allowedRoles);
      const requiredPermissions = stringArray(policy.requiredPermissions);
      const evaluated =
        policy.enabled === true && allowedRoles.length > 0 && requiredPermissions.length > 0;
      const allowed =
        evaluated &&
        access.roles.some((role) => allowedRoles.includes(role)) &&
        requiredPermissions.every((permission) => access.permissions.includes(permission));
      return {
        capabilityId: typeof policy.capabilityId === "string" ? policy.capabilityId : action,
        allowed,
        reason: evaluated
          ? allowed
            ? "effective_policy_allowed"
            : "effective_policy_denied"
          : "policy_not_evaluated",
        requiresApproval: policy.requiresApproval !== false,
      };
    });
}

interface FormedSnapshotRow {
  projection_json: string;
  formation_json: string;
  freshness_json: string;
  formed_at: string;
  expires_at: string;
}

function parseJsonStrict(value: string): unknown | undefined {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isValidTimestamp(value: unknown): value is string {
  return isNonemptyString(value) && Number.isFinite(Date.parse(value));
}

function isFiniteUnitNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isStrictStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonemptyString);
}

function isExternalIdentity(value: unknown): value is ExternalIdentity {
  return isRecord(value) && isNonemptyString(value.source) && isNonemptyString(value.externalId);
}

function isProvenance(value: unknown): value is EntityContextProvenance {
  return isRecord(value) && isNonemptyString(value.sourceRef) && isValidTimestamp(value.observedAt);
}

function isEvidence(value: unknown): value is EntityContextEvidence {
  return (
    isRecord(value) &&
    isNonemptyString(value.sourceRef) &&
    isValidTimestamp(value.observedAt) &&
    (value.summary === undefined || typeof value.summary === "string")
  );
}

function isUnresolvedLink(value: unknown): value is UnresolvedEntityLink {
  return isRecord(value) && isNonemptyString(value.sourceRef) && isNonemptyString(value.reason);
}

function isUncertainty(value: unknown): value is EntityContextUncertainty {
  return (
    isRecord(value) &&
    isNonemptyString(value.code) &&
    isNonemptyString(value.summary) &&
    (value.sourceRefs === undefined || isStrictStringArray(value.sourceRefs))
  );
}

function isKnownRelationship(value: unknown): value is KnownEntityRelationship {
  return (
    isRecord(value) &&
    isNonemptyString(value.targetEntityId) &&
    isNonemptyString(value.relationshipType) &&
    (value.relationshipGroup === undefined || isNonemptyString(value.relationshipGroup)) &&
    (value.relationshipClass === undefined || isNonemptyString(value.relationshipClass))
  );
}

function isLiveEntity(value: unknown): value is LiveEntity {
  return (
    isRecord(value) &&
    isNonemptyString(value.canonicalId) &&
    isNonemptyString(value.canonicalType) &&
    isNonemptyString(value.lifecycleState) &&
    Array.isArray(value.externalIdentities) &&
    value.externalIdentities.every(isExternalIdentity) &&
    Array.isArray(value.provenance) &&
    value.provenance.every(isProvenance) &&
    isFiniteUnitNumber(value.freshness) &&
    Array.isArray(value.evidence) &&
    value.evidence.every(isEvidence) &&
    Array.isArray(value.knownRelationships) &&
    value.knownRelationships.every(isKnownRelationship) &&
    Array.isArray(value.unresolvedLinks) &&
    value.unresolvedLinks.every(isUnresolvedLink) &&
    Array.isArray(value.uncertainties) &&
    value.uncertainties.every(isUncertainty)
  );
}

function isResolvedRelatedEntity(value: unknown): value is ResolvedRelatedEntity {
  if (!isLiveEntity(value)) return false;
  const relationship = (value as unknown as Record<string, unknown>).relationship;
  return (
    isRecord(relationship) &&
    isNonemptyString(relationship.relationshipType) &&
    (relationship.relationshipGroup === undefined ||
      isNonemptyString(relationship.relationshipGroup)) &&
    isNonemptyString(relationship.relationshipClass)
  );
}

function isEntityContext(value: unknown): value is EntityContext {
  return (
    isRecord(value) &&
    isLiveEntity(value.anchor) &&
    Array.isArray(value.resolvedRelatedEntities) &&
    value.resolvedRelatedEntities.every(isResolvedRelatedEntity) &&
    isFiniteUnitNumber(value.coverage) &&
    isFiniteUnitNumber(value.freshness) &&
    isFiniteUnitNumber(value.confidence) &&
    Array.isArray(value.evidence) &&
    value.evidence.every(isEvidence) &&
    Array.isArray(value.provenance) &&
    value.provenance.every(isProvenance) &&
    Array.isArray(value.knownRelationships) &&
    value.knownRelationships.every(isKnownRelationship) &&
    Array.isArray(value.unresolvedLinks) &&
    value.unresolvedLinks.every(isUnresolvedLink) &&
    Array.isArray(value.uncertainties) &&
    value.uncertainties.every(isUncertainty)
  );
}

function isFormationAssessment(value: unknown): value is Entity360FormationAssessment {
  return (
    isRecord(value) &&
    ["not_formed", "forming", "partial", "formed", "degraded"].includes(String(value.state)) &&
    isNonemptyString(value.anchorEntityId) &&
    isNonnegativeInteger(value.resolvedRelatedEntityCount) &&
    isStrictStringArray(value.requiredRelationshipGroups) &&
    isStrictStringArray(value.satisfiedRelationshipGroups) &&
    isStrictStringArray(value.missingRelationshipGroups) &&
    isStrictStringArray(value.requiredRelationshipClasses) &&
    isStrictStringArray(value.satisfiedRelationshipClasses) &&
    isStrictStringArray(value.missingRelationshipClasses) &&
    Array.isArray(value.unresolvedLinks) &&
    value.unresolvedLinks.every(isUnresolvedLink) &&
    Array.isArray(value.uncertainties) &&
    value.uncertainties.every(isUncertainty) &&
    isFiniteUnitNumber(value.coverage) &&
    isFiniteUnitNumber(value.freshness) &&
    isFiniteUnitNumber(value.confidence) &&
    isNonnegativeInteger(value.evidenceCount) &&
    isValidTimestamp(value.evaluatedAt) &&
    isNonemptyString(value.policyVersion)
  );
}

function isEntity360Projection(value: unknown): value is Entity360Projection {
  return (
    isRecord(value) &&
    isEntityContext(value.entityContext) &&
    isFormationAssessment(value.formation)
  );
}

function validFreshnessSummary(
  value: unknown
): Omit<import("@spineworkspace/context-contracts").FreshnessSummary, "degradedEntity360"> | null {
  if (!isRecord(value) || !Array.isArray(value.sources)) return null;
  const validStatuses = new Set(["live", "recent", "stale", "historical", "mixed", "unknown"]);
  if (typeof value.status !== "string" || !validStatuses.has(value.status)) return null;
  if (
    !value.sources.every(
      (source) =>
        isRecord(source) &&
        isNonemptyString(source.sourceRef) &&
        isValidTimestamp(source.observedAt) &&
        typeof source.status === "string" &&
        validStatuses.has(source.status) &&
        !["mixed", "unknown"].includes(source.status)
    )
  ) {
    return null;
  }
  return value as Omit<
    import("@spineworkspace/context-contracts").FreshnessSummary,
    "degradedEntity360"
  >;
}

function validateFormedSnapshot(
  row: FormedSnapshotRow,
  plan: ContextPlan,
  now: Date
): LastFormedEntity360Snapshot | null {
  if (
    !isValidTimestamp(row.formed_at) ||
    !isValidTimestamp(row.expires_at) ||
    Date.parse(row.formed_at) > now.getTime() ||
    Date.parse(row.expires_at) <= now.getTime() ||
    Date.parse(row.expires_at) <= Date.parse(row.formed_at)
  ) {
    return null;
  }
  const projection = parseJsonStrict(row.projection_json);
  const storedFormation = parseJsonStrict(row.formation_json);
  const storedFreshness = validFreshnessSummary(parseJsonStrict(row.freshness_json));
  if (!isEntity360Projection(projection) || !isFormationAssessment(storedFormation)) return null;
  const anchor = projection.entityContext.anchor;
  if (
    anchor.canonicalId !== plan.selectedEntityId ||
    projection.formation.state !== "formed" ||
    projection.formation.anchorEntityId !== plan.selectedEntityId ||
    storedFormation.state !== "formed" ||
    storedFormation.anchorEntityId !== plan.selectedEntityId ||
    projection.formation.evaluatedAt !== row.formed_at ||
    storedFormation.evaluatedAt !== row.formed_at ||
    !storedFreshness
  ) {
    return null;
  }
  const snapshot: LastFormedEntity360Snapshot = {
    projection,
    formedAt: row.formed_at,
    expiresAt: row.expires_at,
    freshness: storedFreshness,
  };
  return hasCompleteStoredProvenanceFreshness(snapshot) ? snapshot : null;
}

async function loadValidLastFormedSnapshot(
  db: D1Database,
  plan: ContextPlan,
  now: Date
): Promise<LastFormedEntity360Snapshot | null> {
  const rows = await db
    .prepare(
      `SELECT projection_json, formation_json, freshness_json, formed_at, expires_at
         FROM entity360_projection_snapshots
        WHERE tenant_id = ?1 AND anchor_spine_id = ?2 AND expires_at > ?3
        ORDER BY formed_at DESC LIMIT 20`
    )
    .bind(plan.tenantId, plan.selectedEntityId, now.toISOString())
    .all<FormedSnapshotRow>();
  for (const row of rows.results) {
    const snapshot = validateFormedSnapshot(row, plan, now);
    if (snapshot) return snapshot;
  }
  return null;
}

interface CanonicalSpineResult {
  canonicalSpine: CanonicalSpineContext | null;
  uncertainty: EntityContextUncertainty | null;
}

/**
 * Canonical truth anchor: Neon v_entity360 through the Spine service binding.
 * The response tenant is checked against the caller tenant; a mismatch is
 * rejected. D1 stays the operational assembly — it is never presented as the
 * canonical record. When SPINE is unbound (unit tests), returns nulls so
 * existing uncertainty assertions stay empty. When bound but unreachable,
 * returns an honest uncertainty instead of pretending D1 is canonical.
 */
async function loadCanonicalSpine(env: Env, plan: ContextPlan): Promise<CanonicalSpineResult> {
  if (!env.SPINE) return { canonicalSpine: null, uncertainty: null };
  const sourceRef = `neon:v_entity360:${plan.selectedEntityId}`;
  const unavailable = (summary: string): CanonicalSpineResult => ({
    canonicalSpine: null,
    uncertainty: { code: "canonical_spine_unavailable", summary, sourceRefs: [sourceRef] },
  });
  try {
    const response = await env.SPINE.fetch(
      `https://spine.internal/api/v1/spine/operational/entity360/${encodeURIComponent(
        plan.selectedEntityId
      )}`,
      { headers: { "x-tenant-id": plan.tenantId, "x-user-id": plan.principalId } }
    );
    if (!response.ok) {
      return unavailable(
        `Canonical Spine query returned ${response.status} for this tenant; ` +
          `D1 assembly is operational context, not canonical truth`
      );
    }
    const body = (await response.json()) as { tenant_id?: unknown; data?: unknown };
    if (typeof body.tenant_id === "string" && body.tenant_id !== plan.tenantId) {
      return {
        canonicalSpine: null,
        uncertainty: {
          code: "canonical_spine_tenant_mismatch",
          summary:
            "Canonical Spine response tenant did not match the caller tenant; response rejected",
          sourceRefs: [sourceRef],
        },
      };
    }
    if (!isRecord(body.data)) {
      return unavailable("Canonical Spine returned no entity record for this tenant");
    }
    return {
      canonicalSpine: {
        plane: "neon",
        role: "canonical_fact",
        tenantId: plan.tenantId,
        entityId: plan.selectedEntityId,
        record: body.data as Record<string, JsonValue>,
        queriedAt: new Date().toISOString(),
      },
      uncertainty: null,
    };
  } catch (error) {
    return unavailable(
      `Canonical Spine query failed: ${error instanceof Error ? error.message : "unknown error"}`
    );
  }
}

export function createD1ContextFetchPorts(
  env: Env,
  pin = resolveConfigPin(env.EFFECTIVE_CONFIG_SHA, env.EFFECTIVE_CONFIG_AUTHORITY)
): ContextFetchPorts {
  let view: ViewConfiguration | null = null;
  let access: CompiledViewAccess | null = null;

  return {
    async authorize(identity, request): Promise<PolicySnapshot> {
      if (!identity.permissions.includes("context:read")) {
        throw new ContextFetchError("CONTEXT_FORBIDDEN", 403);
      }
      const tenant = await resolveActiveTenant(env.DB, identity.tenantId);
      if (!tenant) throw new ContextFetchError("TENANT_NOT_FOUND", 404);
      if (tenant.status !== "active") throw new ContextFetchError("TENANT_UNAVAILABLE", 403);

      view = await loadView(
        env.DB,
        tenant.registryTenantId,
        request.projection.viewId ?? request.projection.projectionId
      );
      access = compileViewAccess(view, identity);
      const relationPlan = objectValue(view.fetchPlan.relations);
      const configuredDepth = Math.max(0, Math.min(4, numberValue(relationPlan.depth, 1)));
      const allowedScopes = request.requestedScopes.filter((scope) => {
        const permission = PERMISSION_BY_SCOPE[scope];
        return permission
          ? identity.permissions.includes(permission)
          : identity.permissions.includes("context:read");
      });
      return {
        policyId: `view:${view.row.view_id}:${view.row.view_version}`,
        version: String(view.row.view_version),
        evaluatedAt: new Date().toISOString(),
        maximumRelationshipDepth: configuredDepth,
        redactedFields: stringArray(view.fieldProjection.sensitive),
        allowDegradedEntity360: identity.permissions.includes("entity360:degraded:read"),
        allowedScopes,
      };
    },

    async read(plan): Promise<ContextReadSnapshot> {
      view ??= await loadView(env.DB, plan.tenantId, plan.viewId ?? plan.projectionId);
      if (!access) throw new ContextFetchError("CONTEXT_NOT_AUTHORIZED", 403);
      const compiledAccess = access;
      const now = new Date();
      const selected = await loadEntity(env.DB, plan, compiledAccess);
      const relatedRows = await loadRelated(env.DB, plan, compiledAccess);
      const entityIds = [
        selected.entity_spine_id,
        ...relatedRows.map((row) => row.entity_spine_id),
      ];
      const [
        externalByEntity,
        sourceLinksByEntity,
        unresolved,
        loadedMemory,
        aiOutputs,
        canonicalResult,
        workRootResult,
        rankingSignals,
        goalsContext,
      ] = await Promise.all([
        loadExternalIdentities(env.DB, plan.tenantId, entityIds),
        loadSourceLinks(env.DB, plan.tenantId, entityIds),
        loadUnresolved(env.DB, plan.tenantId, selected.entity_spine_id),
        loadMemory(env, plan, compiledAccess),
        loadAiOutputs(env.DB, plan),
        loadCanonicalSpine(env, plan),
        loadWorkRoot(env.DB, plan),
        loadSignals(env.DB, plan.tenantId, entityIds, now),
        loadGoalsCanvasSlice(env, plan),
      ]);
      let memory = loadedMemory.memory;
      const memoryGroundingSources = loadedMemory.sources;

      const relationshipDisclosures = relatedRows.map(relationshipDisclosure);
      const provenanceUncertaintiesByEntity = new Map(
        entityIds.map((entityId) => [
          entityId,
          compiledAccess.allowedEntitySections.includes("provenance")
            ? externalIdentityTimestampUncertainties(externalByEntity.get(entityId) ?? [])
            : [],
        ])
      );
      const provenanceUncertainties = [...provenanceUncertaintiesByEntity.values()].flat();
      const anchorEntity = buildLiveEntity(
        selected,
        externalByEntity.get(selected.entity_spine_id) ?? [],
        sourceLinksByEntity.get(selected.entity_spine_id) ?? [],
        relationshipDisclosures,
        unresolved.links,
        [
          ...unresolved.uncertainties,
          ...(provenanceUncertaintiesByEntity.get(selected.entity_spine_id) ?? []),
        ],
        now,
        view.freshnessPolicy,
        compiledAccess
      );
      const relatedEntities: ResolvedRelatedEntity[] = relatedRows.map((row) => {
        const disclosure = relationshipDisclosure(row);
        const relationshipData = parseJson<Record<string, JsonValue>>(
          row.relationship_data_json,
          {}
        );
        const missingClass = typeof relationshipData.relationshipClass !== "string";
        return {
          ...buildLiveEntity(
            row,
            externalByEntity.get(row.entity_spine_id) ?? [],
            sourceLinksByEntity.get(row.entity_spine_id) ?? [],
            [],
            [],
            [
              ...(missingClass
                ? [
                    {
                      code: "relationship_class_unresolved",
                      summary: `Relationship ${row.relationship_type} has no classified relationship class`,
                      sourceRefs: [row.entity_spine_id],
                    },
                  ]
                : []),
              ...(provenanceUncertaintiesByEntity.get(row.entity_spine_id) ?? []),
            ],
            now,
            view!.freshnessPolicy,
            compiledAccess
          ),
          relationship: {
            relationshipType: disclosure.relationshipType,
            ...(disclosure.relationshipGroup
              ? { relationshipGroup: disclosure.relationshipGroup }
              : {}),
            relationshipClass: disclosure.relationshipClass ?? "unclassified",
          },
        };
      });
      const allLinks = [...sourceLinksByEntity.values()].flat();
      const evidenceTimestampUncertainties = allLinks.flatMap((link) => {
        const observation = sourceObservation(link, now, view!.freshnessPolicy);
        return observation.uncertainty ? [observation.uncertainty] : [];
      });
      const evidenceItems: EvidenceItem[] = plan.scopes.includes("evidence")
        ? allLinks.map((link) => {
            const observation = sourceObservation(link, now, view!.freshnessPolicy);
            return {
              evidenceId: link.source_link_id,
              sourceRef: link.source_ref,
              observedAt: observation.observedAt,
              freshness: observation.status,
              authority: link.source_layer === "spine" ? "canonical" : "derived",
              ...(link.preview_text ? { summary: link.preview_text } : {}),
              redacted: false,
              role: "evidence_artifact",
            };
          })
        : [];
      if (plan.scopes.includes("evidence")) {
        evidenceItems.push(
          ...(await loadFabricCommunications(env.SPINE, plan.tenantId, now.toISOString()))
        );
      }
      const knowledgeLinks = allLinks.filter((link) => link.source_layer === "knowledge");
      const knowledge: KnowledgeContext = plan.scopes.includes("knowledge")
        ? {
            items: knowledgeLinks.map((link) => ({
              knowledgeId: link.source_link_id,
              summary: link.preview_text ?? "",
              sourceRefs: [link.source_ref],
              ...(link.relevance_confidence === null
                ? {}
                : { confidence: link.relevance_confidence }),
              authority: "derived",
              role: "context_item",
            })),
            completeness: knowledgeLinks.length ? "partial" : "none",
            missingSources: knowledgeLinks.length ? [] : ["knowledge"],
          }
        : { items: [], completeness: "none", missingSources: [] };
      const resolvedCount = relatedEntities.length;
      const unresolvedCount = unresolved.links.length;
      const coverage =
        resolvedCount + unresolvedCount === 0
          ? 0
          : resolvedCount / (resolvedCount + unresolvedCount);
      const entityFreshness = [anchorEntity, ...relatedEntities].map((entity) => entity.freshness);
      const confidenceValues = allLinks
        .map((link) => link.relevance_confidence)
        .filter((value): value is number => value !== null && Number.isFinite(value));
      const entity360Policy = objectValue(view.fetchPlan.entity360);
      const prior = await loadValidLastFormedSnapshot(env.DB, plan, now);
      const allowUnresolvedDetails =
        compiledAccess.allowedEntitySections.includes("unresolvedLinks");
      const allowUncertaintyDetails =
        compiledAccess.allowedEntitySections.includes("uncertainties");
      const disclosedUncertainties = allowUncertaintyDetails
        ? [
            ...unresolved.uncertainties,
            ...evidenceTimestampUncertainties,
            ...provenanceUncertainties,
          ]
        : [];
      const entityInput: Entity360FormationInput = {
        anchor: anchorEntity,
        resolvedRelatedEntities: relatedEntities,
        unresolvedLinks: allowUnresolvedDetails ? unresolved.links : [],
        uncertainties: disclosedUncertainties,
        coverage,
        freshness: entityFreshness.length ? Math.min(...entityFreshness) : 0,
        confidence: confidenceValues.length
          ? confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length
          : 0,
        previouslyFormed: Boolean(prior),
        evaluatedAt: now.toISOString(),
        policy: {
          version:
            typeof entity360Policy.version === "string"
              ? entity360Policy.version
              : `view-${view.row.view_version}`,
          minimumResolvedRelatedEntities: numberValue(
            entity360Policy.minimumResolvedRelatedEntities,
            2
          ),
          requiredRelationshipGroups: stringArray(entity360Policy.requiredRelationshipGroups),
          requiredRelationshipClasses: stringArray(entity360Policy.requiredRelationshipClasses),
          minimumEvidenceCount: numberValue(entity360Policy.minimumEvidenceCount, 1),
          minimumCoverage: numberValue(entity360Policy.minimumCoverage, 0),
          minimumFreshness: numberValue(entity360Policy.minimumFreshness, 0),
          minimumConfidence: numberValue(entity360Policy.minimumConfidence, 0),
        },
      };
      const spineFreshnessSources: FreshnessSource[] = [selected, ...relatedRows].map((row) => ({
        sourceRef: `spine:${row.entity_spine_id}`,
        observedAt: row.updated_at,
        status: freshnessStatus(row.updated_at, now, view!.freshnessPolicy),
      }));
      const provenanceFreshnessSources: FreshnessSource[] = [anchorEntity, ...relatedEntities]
        .flatMap((entity) => entity.provenance)
        .filter((provenance) => isValidTimestamp(provenance.observedAt))
        .map((provenance) => ({
          sourceRef: provenance.sourceRef,
          observedAt: provenance.observedAt,
          status: freshnessStatus(provenance.observedAt, now, view!.freshnessPolicy),
        }));
      const evidenceFreshnessSources: FreshnessSource[] = plan.scopes.includes("evidence")
        ? allLinks.map((link) => {
            const observation = sourceObservation(link, now, view!.freshnessPolicy);
            return {
              sourceRef: `evidence:${link.source_link_id}`,
              observedAt: observation.observedAt,
              status: observation.status,
            };
          })
        : [];
      const knowledgeFreshnessSources: FreshnessSource[] = plan.scopes.includes("knowledge")
        ? knowledgeLinks.map((link) => {
            const observation = sourceObservation(link, now, view!.freshnessPolicy);
            return {
              sourceRef: `knowledge:${link.source_link_id}`,
              observedAt: observation.observedAt,
              status: observation.status,
            };
          })
        : [];
      const memoryFreshnessSources: FreshnessSource[] = plan.scopes.includes("memory")
        ? Object.values(memory)
            .flat()
            .map((item) => ({
              sourceRef: `memory:${item.memoryId}`,
              observedAt: item.observedAt,
              status: freshnessStatus(item.observedAt, now, view!.freshnessPolicy),
            }))
        : [];
      const canonicalFreshnessSources: FreshnessSource[] = canonicalResult.canonicalSpine
        ? [
            {
              sourceRef: `neon:v_entity360:${plan.selectedEntityId}`,
              observedAt: canonicalResult.canonicalSpine.queriedAt,
              status: freshnessStatus(
                canonicalResult.canonicalSpine.queriedAt,
                now,
                view!.freshnessPolicy
              ),
            },
          ]
        : [];
      const workFreshnessSources: FreshnessSource[] = workRootResult.workRoot
        ? [
            {
              sourceRef: `work:${workRootResult.workRoot.workId}`,
              observedAt: workRootResult.workRoot.updatedAt,
              status: freshnessStatus(
                workRootResult.workRoot.updatedAt,
                now,
                view!.freshnessPolicy
              ),
            },
          ]
        : [];
      const freshnessSources = [
        ...spineFreshnessSources,
        ...provenanceFreshnessSources,
        ...evidenceFreshnessSources,
        ...knowledgeFreshnessSources,
        ...memoryFreshnessSources,
        ...canonicalFreshnessSources,
        ...workFreshnessSources,
      ].filter(
        (source, index, sources) =>
          sources.findIndex(
            (candidate) =>
              candidate.sourceRef === source.sourceRef && candidate.observedAt === source.observedAt
          ) === index
      );

      const selectionFields: Record<string, JsonValue> = {
        entityId: selected.entity_spine_id,
        canonicalType: selected.canonical_type,
        displayLabel: selected.display_label,
        lifecycleState: selected.lifecycle_state,
        attributes: parseJson(selected.attributes_json, {}),
        sourceSummary: parseJson(selected.source_summary_json, {}),
        updatedAt: selected.updated_at,
      };

      const projectedSelectionFields = projectFields(selectionFields, compiledAccess.allowedFields);
      const chainRelatedEntities: ChainRelatedEntity[] = relatedRows.map((row) => ({
        canonicalId: row.entity_spine_id,
        canonicalType: row.canonical_type,
        label: row.display_label,
        relationshipType: row.relationship_type,
      }));
      const objectiveChain = resolveReadSnapshotObjectiveChain(
        projectedSelectionFields,
        chainRelatedEntities,
        now
      );
      const businessContext = deriveBusinessContext(projectedSelectionFields, objectiveChain);
      const currentGrounding = alignmentToCurrentContext(
        businessContext,
        typeof projectedSelectionFields.updatedAt === "string"
          ? projectedSelectionFields.updatedAt
          : undefined
      );
      const groundingReassess = reassessMemoryGrounding(
        memory,
        memoryGroundingSources,
        currentGrounding,
        now.toISOString()
      );
      memory = groundingReassess.memory;
      if (groundingReassess.persistUpdates.length > 0) {
        await persistMemoryGroundingUpdates(
          env.DB,
          plan.tenantId,
          groundingReassess.persistUpdates
        );
        await persistHotMemoryGroundingUpdates(
          env.MEMORY,
          plan.tenantId,
          groundingReassess.persistUpdates
        );
      }

      return {
        selectionFields: projectedSelectionFields,
        entityInput,
        knowledge,
        memory,
        evidence: { items: evidenceItems, aiOutputs },
        capabilities: resolveCapabilities(
          view.actionProjection,
          plan.scopes.includes("capabilities"),
          compiledAccess
        ),
        freshnessSources,
        uncertainties: [
          ...disclosedUncertainties,
          ...groundingReassess.uncertainties,
          ...(canonicalResult.uncertainty ? [canonicalResult.uncertainty] : []),
          ...workRootResult.uncertainties,
        ],
        objectiveChain,
        workRoot: workRootResult.workRoot,
        signals: rankingSignals,
        ...(canonicalResult.canonicalSpine
          ? { canonicalSpine: canonicalResult.canonicalSpine }
          : {}),
        goalsContext,
      };
    },

    async readLastFormedEntity360(plan): Promise<LastFormedEntity360Snapshot | null> {
      return loadValidLastFormedSnapshot(env.DB, plan, new Date());
    },

    async persist(bundle): Promise<void> {
      // CTX-03 generation guard: an assembly that read its sources before a
      // matching invalidation event must not resurrect a stale snapshot.
      const superseded = await isTargetSupersededByInvalidation(
        env.DB,
        {
          tenantId: bundle.tenantId,
          workspaceId: bundle.principal.workspaceId ?? null,
          principalId: bundle.principal.principalId,
          entityId: bundle.selection.entityId,
          workId: bundle.assemblyIntent.workId,
          configSha: bundle.receipt.configSha,
        },
        bundle.receipt.assembledAt
      );
      if (superseded) return;

      const createdAt = new Date().toISOString();
      const statements: D1PreparedStatement[] = [
        env.DB.prepare(
          `INSERT INTO view_context_snapshots (
           context_id, tenant_id, workspace_id, principal_id, source_view_id,
           target_view_id, selected_spine_id, context_bundle_json, policy_snapshot_json,
           freshness_summary_json, return_state_json, created_at, expires_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
        ).bind(
          bundle.contextId,
          bundle.tenantId,
          bundle.principal.workspaceId ?? null,
          bundle.principal.principalId,
          bundle.projection.viewId ?? bundle.projection.projectionId,
          bundle.selection.entityId,
          JSON.stringify(bundle),
          JSON.stringify(bundle.policy),
          JSON.stringify(bundle.freshness),
          JSON.stringify(bundle.returnState),
          createdAt,
          bundle.expiresAt
        ),
      ];
      if (bundle.entity360 && bundle.formation.state === "formed") {
        statements.push(
          env.DB.prepare(
            `INSERT INTO entity360_projection_snapshots (
             projection_snapshot_id, tenant_id, anchor_spine_id, projection_json,
             formation_json, freshness_json, formed_at, expires_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
          ).bind(
            crypto.randomUUID(),
            bundle.tenantId,
            bundle.selection.entityId,
            JSON.stringify(bundle.entity360),
            JSON.stringify(bundle.formation),
            JSON.stringify(bundle.freshness),
            bundle.formation.evaluatedAt,
            bundle.expiresAt
          )
        );
      }
      await env.DB.batch(statements);
    },

    now: () => new Date(),
    newContextId: () => crypto.randomUUID(),
    expiresAt: (now) => new Date(now.getTime() + 15 * 60_000).toISOString(),
    readConfigPin: () => pin,
  };
}

interface TrustedAssertionResult {
  identity?: TrustedContextIdentity;
  error?: string;
  status?: number;
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  const length = Math.max(leftBytes.length, rightBytes.length);
  let difference = leftBytes.length ^ rightBytes.length;
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

function claimMatchesRequest(
  claim: ContextGatewayAssertionClaim,
  request: Request,
  tenantId: string,
  bodyDigest: string,
  now: number
): boolean {
  const path = new URL(request.url).pathname;
  return (
    claim.method === request.method &&
    claim.path === path &&
    claim.tenantId === tenantId &&
    constantTimeEqual(claim.bodyDigest, bodyDigest) &&
    claim.issuedAt <= now + 5 &&
    claim.expiresAt > now &&
    claim.expiresAt > claim.issuedAt &&
    claim.expiresAt - claim.issuedAt <= 60
  );
}

async function consumeAssertionNonce(
  db: D1Database,
  claim: ContextGatewayAssertionClaim,
  now: number
): Promise<"accepted" | "replayed" | "unavailable"> {
  try {
    await db.batch([
      db
        .prepare("DELETE FROM context_gateway_assertion_nonces WHERE expires_at <= ?1")
        .bind(new Date(now * 1000).toISOString()),
      db
        .prepare(
          `INSERT INTO context_gateway_assertion_nonces
             (nonce, tenant_id, principal_id, expires_at, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5)`
        )
        .bind(
          claim.nonce,
          claim.tenantId,
          claim.principalId,
          new Date(claim.expiresAt * 1000).toISOString(),
          new Date(now * 1000).toISOString()
        ),
    ]);
    return "accepted";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return /unique|primary key|constraint/i.test(message) ? "replayed" : "unavailable";
  }
}

async function trustedIdentity(
  request: Request,
  tenantId: string,
  assertionSecret: string,
  body: string,
  db: D1Database
): Promise<TrustedAssertionResult> {
  if (request.headers.get("x-iw-gateway-context") !== "active-context.v1") {
    return { error: "GATEWAY_AUTH_REQUIRED", status: 401 };
  }
  const assertion = request.headers.get("x-iw-context-assertion");
  if (!assertion) return { error: "GATEWAY_AUTH_REQUIRED", status: 401 };
  const claim = await verifyContextGatewayAssertion(assertionSecret, assertion);
  const now = Math.floor(Date.now() / 1000);
  const bodyDigest = await digestContextRequestBody(body);
  if (!claim || !claimMatchesRequest(claim, request, tenantId, bodyDigest, now)) {
    return { error: "GATEWAY_ASSERTION_INVALID", status: 401 };
  }
  const nonce = await consumeAssertionNonce(db, claim, now);
  if (nonce === "replayed") return { error: "GATEWAY_ASSERTION_REPLAYED", status: 401 };
  if (nonce === "unavailable") return { error: "GATEWAY_AUTH_UNAVAILABLE", status: 503 };
  return {
    identity: {
      tenantId: claim.tenantId,
      principalId: claim.principalId,
      sessionId: claim.sessionId,
      ...(claim.workspaceId ? { workspaceId: claim.workspaceId } : {}),
      roles: [...claim.roles],
      permissions: [...claim.permissions],
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const match = url.pathname.match(
      /^\/v1\/tenants\/([^/]+)\/(context:fetch|context:invalidate|context:traces)$/
    );
    if (!match || request.method !== "POST") return json({ error: "NOT_FOUND" }, 404);

    const tenantId = decodeURIComponent(match[1]);
    const route = match[2];
    const assertionSecret =
      typeof env.CONTEXT_FETCH_ASSERTION_SECRET === "object"
        ? await env.CONTEXT_FETCH_ASSERTION_SECRET.get()
        : env.CONTEXT_FETCH_ASSERTION_SECRET;
    if (!assertionSecret) return json({ error: "GATEWAY_AUTH_UNAVAILABLE" }, 503);
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return json({ error: "INVALID_REQUEST" }, 400);
    }
    const trusted = await trustedIdentity(request, tenantId, assertionSecret, rawBody, env.DB);
    if (!trusted.identity) {
      // Unsigned / untrusted hops must not write into the URL tenant's
      // context_fetch_runs — workers.dev remains reachable.
      return json({ error: trusted.error }, trusted.status ?? 401);
    }

    if (route === "context:traces") {
      if (!trusted.identity.permissions.includes("platform:read")) {
        return json({ error: "PLATFORM_READ_REQUIRED" }, 403);
      }
      if (rawBody.trim()) {
        try {
          const payload = JSON.parse(rawBody) as unknown;
          const record =
            payload && typeof payload === "object" && !Array.isArray(payload)
              ? (payload as Record<string, unknown>)
              : null;
          if (record && typeof record.tenantId === "string" && record.tenantId !== tenantId) {
            return json({ error: "TENANT_MISMATCH" }, 403);
          }
        } catch {
          return json({ error: "INVALID_REQUEST" }, 400);
        }
      }
      return json(await loadContextAssemblyDashboard(env.DB, tenantId), 200, {
        "cache-control": "private, no-store",
      });
    }

    if (route === "context:invalidate") {
      let payload: unknown;
      try {
        payload = JSON.parse(rawBody) as unknown;
      } catch {
        return json({ error: "INVALID_REQUEST" }, 400);
      }
      const record =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? (payload as Record<string, unknown>)
          : null;
      if (record && typeof record.tenantId === "string" && record.tenantId !== tenantId) {
        return json({ error: "TENANT_MISMATCH" }, 403);
      }
      const result = await applyContextInvalidation(
        env.DB,
        record ? { ...record, tenantId } : { tenantId },
        new Date()
      );
      if ("error" in result) return json({ error: result.error }, result.status);
      return json(result, 200, { "cache-control": "private, no-store" });
    }

    const identity = trusted.identity;
    let body: AuthorizedContextFetchRequest;
    const correlationId = request.headers.get("x-correlation-id") ?? crypto.randomUUID();
    const startedAt = Date.now();
    try {
      body = parseAuthorizedContextFetchRequest(JSON.parse(rawBody) as unknown, {
        rejectIdentityFields: true,
      });
    } catch (error) {
      const contextError = error as { code?: string; message?: string; status?: number };
      await recordTraceBestEffort(env, {
        fetchRunId: crypto.randomUUID(),
        tenantId,
        principalId: identity.principalId,
        status: "failed",
        latencyMs: Math.max(0, Date.now() - startedAt),
        exclusions: [],
        configSha: null,
        configAuthority: "unknown",
        missReason: contextError.code ?? "INVALID_REQUEST",
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
      });
      return json(
        { error: contextError.code ?? "INVALID_REQUEST", message: contextError.message },
        contextError.status ?? 400
      );
    }

    try {
      const pin = resolveConfigPin(
        request.headers.get(EFFECTIVE_CONFIG_SHA_HEADER) ?? env.EFFECTIVE_CONFIG_SHA,
        request.headers.get(EFFECTIVE_CONFIG_AUTHORITY_HEADER) ?? env.EFFECTIVE_CONFIG_AUTHORITY
      );
      const bundle = await createContextFetchService(createD1ContextFetchPorts(env, pin)).fetch(
        identity,
        body
      );
      await recordTraceBestEffort(env, {
        fetchRunId: crypto.randomUUID(),
        tenantId,
        principalId: identity.principalId,
        contextId: bundle.contextId,
        status: "assembled",
        latencyMs: Math.max(0, Date.now() - startedAt),
        exclusions: bundle.uncertainty.items.map((item) => item.code),
        configSha: bundle.receipt.configSha,
        configAuthority: bundle.receipt.configAuthority,
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
      });
      return json(bundle, 200, {
        "cache-control": "private, no-store",
        "x-iw-context-id": bundle.contextId,
      });
    } catch (error) {
      const contextError =
        error instanceof ContextFetchError
          ? error
          : new ContextFetchError(
              "CONTEXT_FETCH_FAILED",
              500,
              error instanceof Error ? error.message : String(error)
            );
      await recordTraceBestEffort(env, {
        fetchRunId: crypto.randomUUID(),
        tenantId,
        principalId: identity.principalId,
        status: contextError.status === 403 ? "denied" : "failed",
        latencyMs: Math.max(0, Date.now() - startedAt),
        exclusions: [],
        configSha: null,
        configAuthority: "unknown",
        missReason: contextError.code,
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
      });
      if (contextError.status >= 500) {
        console.error("[context-fetch] request failed", {
          correlationId,
          code: contextError.code,
          cause: contextError.message,
        });
        return json({ error: "CONTEXT_FETCH_FAILED", correlationId }, 500, {
          "x-correlation-id": correlationId,
        });
      }
      return json({ error: contextError.code, message: contextError.message }, contextError.status);
    }
  },
};

/** Retained Durable Object class for deployed binding compatibility. */
export class ContextMemoryDO extends DurableObject<Env> {
  private async withClaimedScopeOwner<T>(
    owner: {
      version: "context-memory-owner.v1";
      tenantId: string;
      scope: "session" | "user" | "work";
      ownerId: string;
    },
    operation: (transaction: DurableObjectTransaction) => Promise<T>
  ): Promise<{ allowed: boolean; value?: T }> {
    return this.ctx.storage.transaction(async (transaction) => {
      const existing = await transaction.get<typeof owner>("__context_memory_owner_v1");
      if (!existing) {
        await transaction.put("__context_memory_owner_v1", owner);
      } else if (
        existing.version !== owner.version ||
        existing.tenantId !== owner.tenantId ||
        existing.scope !== owner.scope ||
        existing.ownerId !== owner.ownerId
      ) {
        return { allowed: false };
      }
      return { allowed: true, value: await operation(transaction) };
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return json({ error: "NOT_FOUND" }, 404);
    }
    const pathname = new URL(request.url).pathname;
    if (pathname.endsWith("/grounding")) {
      return this.handleGroundingPost(request);
    }
    if (!pathname.endsWith("/context")) {
      return json({ error: "NOT_FOUND" }, 404);
    }
    let body: { tenant_id?: unknown; scope?: unknown; owner_id?: unknown; limit?: number };
    try {
      body = await request.json();
    } catch {
      return json({ error: "INVALID_REQUEST" }, 400);
    }
    if (
      typeof body.tenant_id !== "string" ||
      !body.tenant_id ||
      !["session", "user", "work"].includes(String(body.scope)) ||
      typeof body.owner_id !== "string" ||
      !body.owner_id
    ) {
      return json({ error: "INVALID_REQUEST" }, 400);
    }
    const scope = body.scope as "session" | "user" | "work";
    const owner = {
      version: "context-memory-owner.v1" as const,
      tenantId: body.tenant_id,
      scope,
      ownerId: body.owner_id,
    };
    const ownership = await this.withClaimedScopeOwner(owner, async () => undefined);
    if (!ownership.allowed) return json({ error: "MEMORY_SCOPE_FORBIDDEN" }, 403);

    const limit = Math.max(1, Math.min(50, body.limit ?? 12));
    const output: Record<string, Array<Record<string, JsonValue>>> = {
      session: [],
      user: [],
      work: [],
      entity: [],
      org: [],
    };
    const entries =
      (await this.ctx.storage.get<Array<Record<string, JsonValue>>>(`${scope}:entries`)) ?? [];
    output[scope] = entries.slice(0, limit);
    return json(output);
  }

  private async handleGroundingPost(request: Request): Promise<Response> {
    let body: {
      tenant_id?: unknown;
      scope?: unknown;
      owner_id?: unknown;
      memory_id?: unknown;
      content_record?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return json({ error: "INVALID_REQUEST" }, 400);
    }
    if (
      typeof body.tenant_id !== "string" ||
      !body.tenant_id ||
      !["session", "user", "work"].includes(String(body.scope)) ||
      typeof body.owner_id !== "string" ||
      !body.owner_id ||
      typeof body.memory_id !== "string" ||
      !body.memory_id ||
      !isRecord(body.content_record)
    ) {
      return json({ error: "INVALID_REQUEST" }, 400);
    }
    const scope = body.scope as "session" | "user" | "work";
    const owner = {
      version: "context-memory-owner.v1" as const,
      tenantId: body.tenant_id,
      scope,
      ownerId: body.owner_id,
    };
    const memoryId = body.memory_id;
    const contentRecord = body.content_record as Record<string, JsonValue>;
    const ownership = await this.withClaimedScopeOwner(owner, async (transaction) => {
      const key = `${scope}:entries`;
      const entries = (await transaction.get<Array<Record<string, JsonValue>>>(key)) ?? [];
      const index = entries.findIndex(
        (entry) => String(entry.memoryId ?? entry.memory_id) === memoryId
      );
      if (index < 0) return false;
      const nextEntry: Record<string, JsonValue> = {
        ...entries[index],
        content_json: JSON.stringify(contentRecord),
      };
      if (contentRecord.groundingState !== undefined) {
        nextEntry.groundingState = contentRecord.groundingState as JsonValue;
      }
      if (contentRecord.businessContextRef !== undefined) {
        nextEntry.businessContextRef = contentRecord.businessContextRef as JsonValue;
      }
      entries[index] = nextEntry;
      await transaction.put(key, entries);
      return true;
    });
    if (!ownership.allowed) return json({ error: "MEMORY_SCOPE_FORBIDDEN" }, 403);
    if (!ownership.value) return json({ error: "MEMORY_NOT_FOUND" }, 404);
    return json({ ok: true });
  }

  async contextPut(
    owner: {
      tenantId: string;
      scope: "session" | "user" | "work";
      ownerId: string;
    },
    entry: Record<string, JsonValue>
  ): Promise<void> {
    if (!owner.tenantId || !owner.ownerId || !["session", "user", "work"].includes(owner.scope)) {
      throw new Error("MEMORY_SCOPE_FORBIDDEN");
    }
    const ownership = await this.withClaimedScopeOwner(
      { version: "context-memory-owner.v1", ...owner },
      async (transaction) => {
        const key = `${owner.scope}:entries`;
        const entries = (await transaction.get<Array<Record<string, JsonValue>>>(key)) ?? [];
        entries.unshift(entry);
        entries.splice(200);
        await transaction.put(key, entries);
      }
    );
    if (!ownership.allowed) throw new Error("MEMORY_SCOPE_FORBIDDEN");
  }
}
