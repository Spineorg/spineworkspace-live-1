/**
 * D1-backed authority stores.
 *
 * Storage authority: D1 holds bounded operational state — authority records,
 * idempotency and replay guards. It is never shared business context, and
 * nothing here answers a canonical read. Canonical outcomes reach Neon only
 * through Pipeline promotion.
 *
 * A structural D1 interface is used rather than the ambient Cloudflare global
 * so this package stays free of platform-specific type dependencies.
 */

import type { ApprovalReplayStore } from "./approval";
import type { AuthorityStore, IdempotencyStore } from "./authorization";
import type { ExecutionPlan } from "./execution-plan";
import type { GovernanceDecision } from "./governance";
import type { ReconciliationResult } from "./reconciliation";
import type { Connection, ConnectionStatus } from "./contracts";
import { RISK_CLASSES, REVERSIBILITIES } from "./contracts";
import type { ConnectionLookup } from "./registry";
import type { ResolutionBoundary, ResolutionBoundaryLookup } from "./resolver";
import type {
  ConnectionSourceClassifier,
  SpineCacheLookup,
  SpineCacheReadDescriptor,
} from "./source-providers";
import type { PolicySource } from "./fabric";
import type { PolicySnapshot } from "./governance";
import { policySnapshot } from "./governance";
import { deepFreeze } from "./execution-plan";

export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean; meta?: { changes?: number; rows_written?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

export interface D1Like {
  prepare(query: string): D1StatementLike;
}

export class D1AuthorityStore implements AuthorityStore {
  constructor(private readonly db: D1Like) {}

  async putExecutionPlan(plan: ExecutionPlan): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO execution_plans
           (id, tenant_id, workspace_id, actor_id, capability_id, tool_capability_id,
            connection_id, idempotency_key, correlation_id, risk_class, reversibility,
            plan_hash, plan_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`
      )
      .bind(
        plan.id,
        plan.tenantId,
        plan.workspaceId,
        plan.actorId,
        plan.capabilityId,
        plan.toolCapabilityId,
        plan.connectionId,
        plan.idempotencyKey,
        plan.correlationId,
        plan.riskClass,
        plan.reversibility,
        plan.planHash,
        JSON.stringify(plan),
        plan.createdAt
      )
      .run();
  }

  async getExecutionPlan(tenantId: string, planId: string): Promise<ExecutionPlan | null> {
    const row = await this.db
      .prepare(`SELECT plan_json FROM execution_plans WHERE tenant_id = ? AND id = ?`)
      .bind(tenantId, planId)
      .first<{ plan_json: string }>();
    if (!row?.plan_json) return null;
    return deepFreeze(JSON.parse(row.plan_json) as ExecutionPlan);
  }

  async putGovernanceDecision(decision: GovernanceDecision): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO governance_decisions
           (id, tenant_id, workspace_id, actor_id, execution_plan_id, plan_hash, decision,
            reason_codes, policy_snapshot_id, decision_json, issued_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`
      )
      .bind(
        decision.id,
        decision.tenantId,
        decision.workspaceId,
        decision.actorId,
        decision.executionPlanId,
        decision.planHash,
        decision.decision,
        JSON.stringify(decision.reasonCodes),
        decision.policySnapshotId,
        JSON.stringify(decision),
        decision.issuedAt,
        decision.expiresAt ?? null
      )
      .run();
  }

  async getGovernanceDecision(
    tenantId: string,
    decisionId: string
  ): Promise<GovernanceDecision | null> {
    const row = await this.db
      .prepare(`SELECT decision_json FROM governance_decisions WHERE tenant_id = ? AND id = ?`)
      .bind(tenantId, decisionId)
      .first<{ decision_json: string }>();
    if (!row?.decision_json) return null;
    return deepFreeze(JSON.parse(row.decision_json) as GovernanceDecision);
  }

  async putReconciliation(result: ReconciliationResult): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO execution_reconciliations
           (id, tenant_id, workspace_id, execution_id, execution_plan_id, state,
            result_json, reconciled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`
      )
      .bind(
        result.id,
        result.tenantId,
        result.workspaceId,
        result.executionId,
        result.executionPlanId,
        result.state,
        JSON.stringify(result),
        result.reconciledAt
      )
      .run();
  }
}

/**
 * Single-use approval tokens. `consume` relies on the primary key: a second
 * insert of the same jti raises a constraint error, which is the replay.
 */
export class D1ApprovalReplayStore implements ApprovalReplayStore {
  constructor(private readonly db: D1Like) {}

  async consume(jti: string, expiresAtEpochMs: number): Promise<boolean> {
    try {
      const result = await this.db
        .prepare(
          `INSERT INTO approval_token_uses (jti, expires_at_ms, used_at)
           VALUES (?, ?, ?)
           ON CONFLICT(jti) DO NOTHING`
        )
        .bind(jti, expiresAtEpochMs, new Date().toISOString())
        .run();
      const changes = result.meta?.changes ?? result.meta?.rows_written;
      if (typeof changes === "number") return changes > 0;
      // Driver did not report row counts: verify by read-back rather than assume.
      const row = await this.db
        .prepare(`SELECT used_at FROM approval_token_uses WHERE jti = ?`)
        .bind(jti)
        .first<{ used_at: string }>();
      return row !== null;
    } catch {
      return false;
    }
  }
}

export class D1IdempotencyStore implements IdempotencyStore {
  constructor(private readonly db: D1Like) {}

  async claim(tenantId: string, idempotencyKey: string, executionId: string): Promise<boolean> {
    await this.db
      .prepare(
        `INSERT INTO execution_idempotency (tenant_id, idempotency_key, execution_id, claimed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(tenant_id, idempotency_key) DO NOTHING`
      )
      .bind(tenantId, idempotencyKey, executionId, new Date().toISOString())
      .run();

    const owner = await this.lookup(tenantId, idempotencyKey);
    return owner === executionId;
  }

  async lookup(tenantId: string, idempotencyKey: string): Promise<string | null> {
    const row = await this.db
      .prepare(
        `SELECT execution_id FROM execution_idempotency
          WHERE tenant_id = ? AND idempotency_key = ?`
      )
      .bind(tenantId, idempotencyKey)
      .first<{ execution_id: string }>();
    return row?.execution_id ?? null;
  }
}

const CONNECTION_STATUSES: readonly ConnectionStatus[] = [
  "healthy",
  "degraded",
  "expired",
  "revoked",
  "unavailable",
];

interface ConnectionRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  connector_id: string;
  connection_type: string;
  provider: string;
  granted_scopes: string;
  status: string;
  owner_actor_id: string | null;
  last_checked_at: string | null;
}

/**
 * Tenant-owned connections. Credentials never appear here — resolution needs
 * only the binding state, and the connector service keeps the secrets.
 */
export class D1ConnectionLookup implements ConnectionLookup {
  /**
   * Per-instance prefetch cache keyed by tenant|workspace. Lookups are
   * constructed per request (govern's fabricFor), so this collapses the
   * per-capability connection queries into one D1 read per request —
   * D1 queries count toward the Workers subrequest limit.
   */
  private readonly scopeCache = new Map<string, Promise<readonly Connection[]>>();

  constructor(private readonly db: D1Like) {}

  async listConnections(query: {
    tenantId: string;
    workspaceId: string;
    connectionType?: string;
    provider?: string;
  }): Promise<readonly Connection[]> {
    const all = await this.prefetchScope(query.tenantId, query.workspaceId);
    return all.filter(
      (connection) =>
        (!query.connectionType || connection.connectionType === query.connectionType) &&
        (!query.provider || connection.provider === query.provider)
    );
  }

  private prefetchScope(
    tenantId: string,
    workspaceId: string
  ): Promise<readonly Connection[]> {
    const key = `${tenantId} ${workspaceId}`;
    let cached = this.scopeCache.get(key);
    if (!cached) {
      cached = this.db
        .prepare(
          `SELECT id, tenant_id, workspace_id, connector_id, connection_type, provider,
                  granted_scopes, status, owner_actor_id, last_checked_at
             FROM tenant_connections
            WHERE tenant_id = ? AND workspace_id = ?
            ORDER BY id`
        )
        .bind(tenantId, workspaceId)
        .all<ConnectionRow>()
        .then((rows) => (rows.results ?? []).map(toConnection));
      this.scopeCache.set(key, cached);
    }
    return cached;
  }
}

interface TenantIntegrationRow {
  provider_config_key: string;
  nango_connection_id: string | null;
  status: string;
  metadata: string | null;
  updated_at: string | null;
}

/**
 * One Access boundary facet backed by the shared connection-registry plane
 * (`tenant_integrations` on the edge database). Produces the same projection
 * semantics the one-access service emits: status is normalized evidence,
 * capabilityIds are unresolved on this plane (the activated runtime manifest
 * is resolved inside the Gateway, not here), and a failed read degrades to an
 * honest empty boundary — vetoes are never fabricated.
 */
export class D1ResolutionBoundaryLookup implements ResolutionBoundaryLookup {
  constructor(private readonly db: D1Like) {}

  async boundaryFor(query: { tenantId: string }): Promise<ResolutionBoundary> {
    let rows: TenantIntegrationRow[];
    let plane: "connection_registry" | "unavailable" = "connection_registry";
    try {
      const result = await this.db
        .prepare(
          `SELECT provider_config_key, nango_connection_id, status, metadata, updated_at
             FROM tenant_integrations
            WHERE tenant_id = ?`
        )
        .bind(query.tenantId)
        .all<TenantIntegrationRow>();
      rows = result.results ?? [];
    } catch {
      rows = [];
      plane = "unavailable";
    }

    const projections = rows.map((row) => {
      let host: string | null = null;
      let scopes: string[] = [];
      let updatedAt: string | null = row.updated_at || null;
      try {
        const metadata: unknown = JSON.parse(row.metadata || "{}");
        if (metadata && typeof metadata === "object") {
          const m = metadata as Record<string, unknown>;
          host = typeof m.host === "string" ? m.host : null;
          scopes = Array.isArray(m.scopes)
            ? m.scopes.filter((s): s is string => typeof s === "string")
            : [];
          updatedAt = typeof m.updated_at === "string" ? m.updated_at : updatedAt;
        }
      } catch {
        // Malformed metadata narrows the row, never widens it.
      }
      return {
        providerConfigKey: (row.provider_config_key || "").trim().toLowerCase(),
        connectionReference: row.nango_connection_id || "",
        status: (row.status || "").trim().toLowerCase(),
        host,
        scopes,
        capabilityIds: [] as string[],
        updatedAt,
      };
    });

    const confirmedConnections = projections.filter((projection) =>
      ["active", "connected"].includes(projection.status)
    );

    return {
      confirmedConnections,
      connectorProjections: projections,
      hostCapabilities: [],
      managedCapabilities: [],
      spineCapabilities: [],
      activationState: { resolutionPlane: plane },
    };
  }
}

interface SpineReadCacheRow {
  capability_id: string;
  materialized_at: string;
  complete: number;
}

/**
 * Spine-cache read lookup backed by the `spine_read_cache` anchor on the
 * shared edge database (migration d1/021). The anchor is stamped by whichever
 * plane materializes the read; this lookup never fabricates freshness — an
 * absent row (or an absent table, pre-migration) answers null so the resolver
 * falls to the terminal rungs honestly.
 */
export class D1SpineCacheLookup implements SpineCacheLookup {
  /**
   * Per-instance prefetch cache keyed by tenant|workspace — one anchor scan
   * per request instead of one D1 query per capability (D1 reads count toward
   * the Workers subrequest limit).
   */
  private readonly scopeCache = new Map<
    string,
    Promise<ReadonlyMap<string, SpineReadCacheRow>>
  >();

  constructor(private readonly db: D1Like) {}

  async resolveRead(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
  }): Promise<SpineCacheReadDescriptor | null> {
    try {
      const anchors = await this.prefetchScope(query.tenantId, query.workspaceId);
      const row = anchors.get(query.capabilityId);
      if (!row?.materialized_at) return null;
      return {
        handlerRef: `spine:cache:${query.capabilityId}`,
        grantedScopes: Object.freeze(["spine:read"]),
        asOf: row.materialized_at,
        complete: row.complete === 1,
      };
    } catch {
      return null;
    }
  }

  private prefetchScope(
    tenantId: string,
    workspaceId: string
  ): Promise<ReadonlyMap<string, SpineReadCacheRow>> {
    const key = `${tenantId} ${workspaceId}`;
    let cached = this.scopeCache.get(key);
    if (!cached) {
      cached = this.db
        .prepare(
          `SELECT capability_id, materialized_at, complete
             FROM spine_read_cache
            WHERE tenant_id = ? AND workspace_id = ?`
        )
        .bind(tenantId, workspaceId)
        .all<SpineReadCacheRow>()
        .then(
          (rows) =>
            new Map(
              (rows.results ?? []).map((row) => [row.capability_id, row] as const)
            )
        );
      this.scopeCache.set(key, cached);
    }
    return cached;
  }
}

function toConnection(row: ConnectionRow): Connection {
  const status = CONNECTION_STATUSES.includes(row.status as ConnectionStatus)
    ? (row.status as ConnectionStatus)
    : "unavailable";

  let grantedScopes: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.granted_scopes || "[]");
    if (Array.isArray(parsed))
      grantedScopes = parsed.filter((s): s is string => typeof s === "string");
  } catch {
    // A malformed scope list grants nothing. It must never widen authority.
    grantedScopes = [];
  }

  return Object.freeze({
    id: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    connectorId: row.connector_id,
    connectionType: row.connection_type,
    provider: row.provider,
    grantedScopes: Object.freeze(grantedScopes),
    status,
    ownerActorId: row.owner_actor_id ?? undefined,
    lastCheckedAt: row.last_checked_at ?? undefined,
  });
}

export interface ConnectionSourceClassifierConfig {
  readonly managedConnectorIds?: readonly string[];
  readonly managedConnectionTypes?: readonly string[];
  readonly nativeConnectorIds?: readonly string[];
  readonly nativeConnectionTypes?: readonly string[];
}

/**
 * Build an explicit custody classifier for operational connections.
 *
 * The classifier is driven only by runtime configuration supplied by the
 * composing service. It never infers custody from provider names, so adding a
 * new managed provider does not change business contracts or this package.
 */
export function createConnectionSourceClassifier(
  config: ConnectionSourceClassifierConfig
): ConnectionSourceClassifier {
  const managedConnectorIds = new Set(config.managedConnectorIds ?? []);
  const managedConnectionTypes = new Set(config.managedConnectionTypes ?? []);
  const nativeConnectorIds = new Set(config.nativeConnectorIds ?? []);
  const nativeConnectionTypes = new Set(config.nativeConnectionTypes ?? []);

  for (const value of managedConnectorIds) {
    if (nativeConnectorIds.has(value)) {
      throw new Error(`Ambiguous connection source configuration for connector id '${value}'`);
    }
  }
  for (const value of managedConnectionTypes) {
    if (nativeConnectionTypes.has(value)) {
      throw new Error(`Ambiguous connection source configuration for connection type '${value}'`);
    }
  }

  return (connection) => {
    const managed =
      managedConnectorIds.has(connection.connectorId) ||
      managedConnectionTypes.has(connection.connectionType);
    const native =
      nativeConnectorIds.has(connection.connectorId) ||
      nativeConnectionTypes.has(connection.connectionType);

    if (managed && native) return null;
    if (managed) return "managed";
    if (native) return "iw-native";
    return null;
  };
}

/**
 * Per-tenant policy snapshots. Only absence selects the platform default.
 * Corrupt/custom-policy state is unavailable, never permission to weaken it.
 */
export class D1PolicySource implements PolicySource {
  constructor(private readonly db: D1Like) {}

  async snapshotFor(tenantId: string): Promise<PolicySnapshot> {
    const row = await this.db
      .prepare(
        `SELECT snapshot_json FROM governance_policy_snapshots
          WHERE tenant_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 1`
      )
      .bind(tenantId)
      .first<{ snapshot_json: string }>();

    if (!row) return policySnapshot(tenantId);
    let parsed: unknown;
    try {
      if (typeof row.snapshot_json !== "string" || !row.snapshot_json.trim()) throw new Error();
      parsed = JSON.parse(row.snapshot_json);
    } catch {
      throw new Error("Invalid persisted governance policy");
    }
    if (!validPersistedPolicy(parsed, tenantId)) {
      throw new Error("Invalid persisted governance policy");
    }
    return deepFreeze(policySnapshot(tenantId, parsed));
  }
}


/** Stored snapshots are complete authority records, not permissive overrides. */
function validPersistedPolicy(value: unknown, tenantId: string): value is PolicySnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const policy = value as Record<string, unknown>;
  const required = ["id", "tenantId", "version", "approvalRiskThreshold", "approvalReversibilities",
    "blockedCapabilityIds", "requiredPermissions", "approverRoles", "decisionTtlSeconds", "evidenceRequirements"];
  const allowed = new Set([...required, "delegatedCapabilityIds", "blockedRiskThreshold"]);
  if (required.some((key) => !Object.hasOwn(policy, key)) || Object.keys(policy).some((key) => !allowed.has(key))) return false;
  const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
  if (!text(policy.id) || !text(policy.version) || policy.tenantId !== tenantId) return false;
  if (!RISK_CLASSES.includes(policy.approvalRiskThreshold as never)) return false;
  if (policy.blockedRiskThreshold !== undefined && !RISK_CLASSES.includes(policy.blockedRiskThreshold as never)) return false;
  if (!Array.isArray(policy.approvalReversibilities) ||
      !policy.approvalReversibilities.every((item) => REVERSIBILITIES.includes(item))) return false;
  if (!["blockedCapabilityIds", "requiredPermissions", "approverRoles", "evidenceRequirements"].every((key) => strings(policy[key]))) return false;
  if (policy.delegatedCapabilityIds !== undefined && !strings(policy.delegatedCapabilityIds)) return false;
  return typeof policy.decisionTtlSeconds === "number" && Number.isSafeInteger(policy.decisionTtlSeconds) && policy.decisionTtlSeconds > 0;
}
