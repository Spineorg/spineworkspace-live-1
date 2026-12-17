/**
 * Connector Marketplace — connection lifecycle.
 *
 * Owns the durable connection fabric for both managed connectors and the
 * customer's own connectors: connect, authorize a consumer, record persistence
 * readback, and revoke.
 *
 * Authority boundaries (ADR-2026-09-15-01 invariant 7, ADR-2026-09-04-06):
 *   - This module writes governed REFERENCES to externally owned connections:
 *     provider key, authorization state, health, scope, evidence. It does not
 *     own external accounts, credentials, provider connections or source
 *     records, and stores no credential, token or reusable handle.
 *   - A connect request records a reference in `pending`. Only a service
 *     principal for the owning authority can confirm authorization, only the
 *     Capability Fabric can enable a route, and only the Spine writer can
 *     supply a persistence readback. The tenant browser can do none of these.
 *   - Discovery/listing is a context hint. Access is never assumed; capability
 *     resolution re-checks authorization, health, binding, policy and approval
 *     at use time.
 *   - This module never writes to the Spine. Data reaches the Spine only via
 *     Loader -> raw capture -> parse -> normalize -> resolve -> candidate ->
 *     validate -> governed writer.
 *   - It does NOT own the Projection Engine. State changes record a pending
 *     invalidation in the outbox; the Projection Engine consumes it.
 *
 * Every read and write is tenant-scoped from the Gateway-injected
 * `x-tenant-id` header. A connection belonging to another tenant is
 * indistinguishable from one that does not exist.
 */

import { Hono } from "hono";
import {
  ConnectConnectionSchema,
  AuthorityConfirmationSchema,
  CapabilityResolutionSchema,
  PersistenceReadbackSchema,
  RevokeConnectionSchema,
  AuthorizeConsumerSchema,
  countIngestibleScopes,
  deriveConnectionFacts,
  type AuthorityKind,
  type CredentialCustody,
  type AuthorizedConsumer,
  type CapabilityRoute,
  type ConnectorConnection,
  type ConnectorGrant,
  type ConnectionAuthorizationStatus,
  type ConnectionHealth,
  type ConnectionTransport,
  type ConnectorKind,
  type ConsumerKind,
  type ConsumerStatus,
  type ConnectionGrantStatus,
  type CapabilityRiskClass,
  type OwnerKind,
  type ProvenanceSource,
} from "@spineworkspace/connector-contracts";

// ---------------------------------------------------------------------------
// Bindings & row types
// ---------------------------------------------------------------------------

export interface ConnectionBindings {
  DB: D1Database;
  /**
   * JSON map of attestation role -> allowed service principal ids, resolved
   * from environment binding. Roles: "authorization", "capability-resolution",
   * "persistence-readback". Unset fails closed (503). The Gateway must strip
   * `x-service-principal` from external traffic.
   */
  AUTHORITY_PRINCIPALS?: string;
}

export type AttestationRole =
  | "authorization"
  | "capability-resolution"
  | "persistence-readback";

interface ConnectionRow {
  connection_id: string;
  tenant_id: string;
  workspace_id: string;
  provider: string;
  kind: string;
  display_name: string;
  transport: string;
  owner_actor_id: string;
  owner_kind: string;
  provenance_source: string;
  provenance_host_id: string | null;
  provenance_installation_id: string | null;
  provenance_evidence_ref: string | null;
  provenance_discovered_at: string;
  authorization_status: string;
  health: string;
  granted_scopes: string;
  requested_scopes: string;
  custody: string;
  authority_kind: string | null;
  authority_confirmed_at: string | null;
  authority_evidence_ref: string | null;
  capability_resolution_verified_at: string | null;
  capability_resolution_source: string | null;
  capability_version: string;
  persistence_verified_at: string | null;
  persistence_record_count: number | null;
  persistence_source: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface GrantRow {
  grant_id: string;
  connection_id: string;
  tenant_id: string;
  scopes: string;
  status: string;
  consent_payload: string;
  granted_by: string;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

interface ConsumerRow {
  consumer_id: string;
  connection_id: string;
  tenant_id: string;
  consumer_kind: string;
  consumer_ref: string;
  label: string;
  status: string;
  added_by: string;
  added_at: string;
  revoked_at: string | null;
}

interface RouteRow {
  route_id: string;
  connection_id: string;
  tenant_id: string;
  capability_id: string;
  operation: string;
  risk_class: string;
  requires_approval: number;
  enabled: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function now(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function requireTenant(request: Request): string {
  const tenantId = request.headers.get("x-tenant-id")?.trim();
  if (!tenantId) throw new Error("tenant_required");
  return tenantId;
}

function requireActor(request: Request): string {
  const actorId = request.headers.get("x-actor-id")?.trim();
  if (!actorId) throw new Error("actor_required");
  return actorId;
}

/**
 * Authority attestations are not tenant-user actions. The caller must present a
 * service principal that the environment binding allows for this role.
 */
function requireServicePrincipal(
  request: Request,
  env: ConnectionBindings,
  role: AttestationRole
): string {
  if (!env.AUTHORITY_PRINCIPALS) throw new Error("authority_not_configured");
  let allowed: Record<string, unknown>;
  try {
    allowed = JSON.parse(env.AUTHORITY_PRINCIPALS) as Record<string, unknown>;
  } catch {
    throw new Error("authority_not_configured");
  }
  const roleList = allowed[role];
  if (!Array.isArray(roleList) || roleList.length === 0) throw new Error("authority_not_configured");
  const principal = request.headers.get("x-service-principal")?.trim();
  if (!principal || !roleList.includes(principal)) throw new Error("service_principal_forbidden");
  return principal;
}

function traceId(request: Request): string | null {
  return request.headers.get("x-trace-id")?.trim() || null;
}

function parseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function errorResponse(error: unknown, scope: string) {
  if (error instanceof Error && error.message === "tenant_required") {
    return { status: 400 as const, body: { error: "tenant_required" } };
  }
  if (error instanceof Error && error.message === "actor_required") {
    return { status: 401 as const, body: { error: "actor_required" } };
  }
  if (error instanceof Error && error.message === "authority_not_configured") {
    return { status: 503 as const, body: { error: "authority_not_configured" } };
  }
  if (error instanceof Error && error.message === "service_principal_forbidden") {
    return { status: 403 as const, body: { error: "service_principal_forbidden" } };
  }
  console.error(`[marketplace-installation] ${scope} failed`, error);
  return { status: 500 as const, body: { error: "internal_error" } };
}

// ---------------------------------------------------------------------------
// Schema bootstrap
// ---------------------------------------------------------------------------

let connectionSchemaReady = false;

/**
 * D1 `exec()` splits its input on newlines, so multi-line DDL cannot be sent
 * as one string. Each statement is prepared and batched individually.
 */
const CONNECTION_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS connector_connections (
    connection_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    kind TEXT NOT NULL,
    display_name TEXT NOT NULL,
    transport TEXT NOT NULL,
    owner_actor_id TEXT NOT NULL,
    owner_kind TEXT NOT NULL,
    provenance_source TEXT NOT NULL,
    provenance_host_id TEXT,
    provenance_installation_id TEXT,
    provenance_evidence_ref TEXT,
    provenance_discovered_at TEXT NOT NULL,
    authorization_status TEXT NOT NULL DEFAULT 'pending',
    health TEXT NOT NULL DEFAULT 'unknown',
    granted_scopes TEXT NOT NULL DEFAULT '[]',
    requested_scopes TEXT NOT NULL DEFAULT '[]',
    custody TEXT NOT NULL DEFAULT 'unspecified',
    authority_kind TEXT,
    authority_confirmed_at TEXT,
    authority_evidence_ref TEXT,
    capability_resolution_verified_at TEXT,
    capability_resolution_source TEXT,
    capability_version TEXT NOT NULL DEFAULT '1',
    persistence_verified_at TEXT,
    persistence_record_count INTEGER,
    persistence_source TEXT,
    revoked_at TEXT,
    revoked_by TEXT,
    revoke_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (tenant_id, provider, display_name)
  )`,
  `CREATE INDEX IF NOT EXISTS connector_connections_tenant_idx
    ON connector_connections (tenant_id, authorization_status)`,
  `CREATE TABLE IF NOT EXISTS connector_grants (
    grant_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    consent_payload TEXT NOT NULL DEFAULT '{}',
    granted_by TEXT NOT NULL,
    granted_at TEXT NOT NULL,
    expires_at TEXT,
    revoked_at TEXT,
    revoked_by TEXT,
    revoke_reason TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS connector_grants_connection_idx
    ON connector_grants (tenant_id, connection_id, status)`,
  `CREATE TABLE IF NOT EXISTS connector_consumers (
    consumer_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    consumer_kind TEXT NOT NULL,
    consumer_ref TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    added_by TEXT NOT NULL,
    added_at TEXT NOT NULL,
    revoked_at TEXT,
    UNIQUE (connection_id, consumer_kind, consumer_ref)
  )`,
  `CREATE INDEX IF NOT EXISTS connector_consumers_connection_idx
    ON connector_consumers (tenant_id, connection_id, status)`,
  `CREATE TABLE IF NOT EXISTS connector_capability_routes (
    route_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    capability_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    risk_class TEXT NOT NULL,
    requires_approval INTEGER NOT NULL DEFAULT 1,
    enabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (connection_id, capability_id, operation)
  )`,
  `CREATE INDEX IF NOT EXISTS connector_capability_routes_connection_idx
    ON connector_capability_routes (tenant_id, connection_id, enabled)`,
  `CREATE TABLE IF NOT EXISTS connector_connection_events (
    event_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    trace_id TEXT,
    payload TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS connector_connection_events_connection_idx
    ON connector_connection_events (tenant_id, connection_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS connector_projection_invalidations (
    invalidation_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'connection',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    consumed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS connector_projection_invalidations_pending_idx
    ON connector_projection_invalidations (tenant_id, status, created_at)`,
];

/**
 * Additive upgrade for databases created before authority attestation existed.
 * Nothing is dropped: a legacy `credential_ref` column, if present, is left in
 * place and never read or written again.
 */
const CONNECTION_UPGRADE_STATEMENTS: string[] = [
  `ALTER TABLE connector_connections ADD COLUMN custody TEXT NOT NULL DEFAULT 'unspecified'`,
  `ALTER TABLE connector_connections ADD COLUMN authority_kind TEXT`,
  `ALTER TABLE connector_connections ADD COLUMN authority_confirmed_at TEXT`,
  `ALTER TABLE connector_connections ADD COLUMN authority_evidence_ref TEXT`,
  `ALTER TABLE connector_connections ADD COLUMN capability_resolution_verified_at TEXT`,
  `ALTER TABLE connector_connections ADD COLUMN capability_resolution_source TEXT`,
];

export async function ensureConnectionSchema(db: D1Database): Promise<void> {
  if (connectionSchemaReady) return;

  await db.batch(CONNECTION_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));

  for (const statement of CONNECTION_UPGRADE_STATEMENTS) {
    try {
      await db.prepare(statement).run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/duplicate column/i.test(message)) throw error;
    }
  }

  connectionSchemaReady = true;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function findConnectionRow(
  db: D1Database,
  tenantId: string,
  connectionId: string
): Promise<ConnectionRow | null> {
  const row = await db
    .prepare(`SELECT * FROM connector_connections WHERE connection_id = ? AND tenant_id = ?`)
    .bind(connectionId, tenantId)
    .first<ConnectionRow>();
  return row ?? null;
}

async function findConnectionByProvider(
  db: D1Database,
  tenantId: string,
  provider: string,
  displayName: string
): Promise<ConnectionRow | null> {
  const row = await db
    .prepare(
      `SELECT * FROM connector_connections
       WHERE tenant_id = ? AND provider = ? AND display_name = ?`
    )
    .bind(tenantId, provider, displayName)
    .first<ConnectionRow>();
  return row ?? null;
}

async function listGrantRows(
  db: D1Database,
  tenantId: string,
  connectionId: string
): Promise<GrantRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM connector_grants WHERE tenant_id = ? AND connection_id = ?
       ORDER BY granted_at ASC`
    )
    .bind(tenantId, connectionId)
    .all<GrantRow>();
  return result.results ?? [];
}

async function listConsumerRows(
  db: D1Database,
  tenantId: string,
  connectionId: string
): Promise<ConsumerRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM connector_consumers WHERE tenant_id = ? AND connection_id = ?
       ORDER BY added_at ASC`
    )
    .bind(tenantId, connectionId)
    .all<ConsumerRow>();
  return result.results ?? [];
}

async function listRouteRows(
  db: D1Database,
  tenantId: string,
  connectionId: string
): Promise<RouteRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM connector_capability_routes WHERE tenant_id = ? AND connection_id = ?
       ORDER BY capability_id ASC`
    )
    .bind(tenantId, connectionId)
    .all<RouteRow>();
  return result.results ?? [];
}

function toGrant(row: GrantRow): ConnectorGrant {
  return {
    grantId: row.grant_id,
    connectionId: row.connection_id,
    tenantId: row.tenant_id,
    scopes: parseJsonArray(row.scopes),
    status: row.status as ConnectionGrantStatus,
    consent: parseJsonObject(row.consent_payload),
    grantedBy: row.granted_by,
    grantedAt: row.granted_at,
    ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
    ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
    ...(row.revoked_by ? { revokedBy: row.revoked_by } : {}),
    ...(row.revoke_reason ? { revokeReason: row.revoke_reason } : {}),
  };
}

function toConsumer(row: ConsumerRow): AuthorizedConsumer {
  return {
    consumerId: row.consumer_id,
    connectionId: row.connection_id,
    kind: row.consumer_kind as ConsumerKind,
    ref: row.consumer_ref,
    label: row.label,
    status: row.status as ConsumerStatus,
    addedBy: row.added_by,
    addedAt: row.added_at,
    ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
  };
}

function toRoute(row: RouteRow): CapabilityRoute {
  return {
    routeId: row.route_id,
    connectionId: row.connection_id,
    capabilityId: row.capability_id,
    operation: row.operation,
    riskClass: row.risk_class as CapabilityRiskClass,
    requiresApproval: row.requires_approval === 1,
    enabled: row.enabled === 1,
  };
}

/**
 * Assemble the public connection view. Facts are derived from the durable
 * rows on every read — never cached, never stored as a single status.
 */
async function loadConnection(
  db: D1Database,
  tenantId: string,
  row: ConnectionRow
): Promise<ConnectorConnection> {
  const [grantRows, consumerRows, routeRows] = await Promise.all([
    listGrantRows(db, tenantId, row.connection_id),
    listConsumerRows(db, tenantId, row.connection_id),
    listRouteRows(db, tenantId, row.connection_id),
  ]);

  const grants = grantRows.map(toGrant);
  const consumers = consumerRows.map(toConsumer);
  const capabilityRoutes = routeRows.map(toRoute);

  // Only authority-confirmed, active grants count. Requested scopes never do.
  const effectiveScopes = grants.filter((g) => g.status === "active").flatMap((g) => g.scopes);

  const facts = deriveConnectionFacts({
    authorizationStatus: row.authorization_status as ConnectionAuthorizationStatus,
    health: row.health as ConnectionHealth,
    revokedAt: row.revoked_at,
    authorityConfirmedAt: row.authority_confirmed_at,
    grantedScopes: effectiveScopes,
    enabledCapabilityRouteCount: capabilityRoutes.filter((r) => r.enabled).length,
    declaredCapabilityRouteCount: capabilityRoutes.length,
    capabilityResolution: row.capability_resolution_verified_at
      ? {
          verifiedAt: row.capability_resolution_verified_at,
          source: row.capability_resolution_source ?? "capability-fabric.resolution",
        }
      : null,
    ingestibleScopeCount: countIngestibleScopes(effectiveScopes),
    persistenceReadback: row.persistence_verified_at
      ? {
          verifiedAt: row.persistence_verified_at,
          recordCount: row.persistence_record_count,
          source: row.persistence_source ?? "spine-store.readback",
        }
      : null,
  });

  return {
    connectionId: row.connection_id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    provider: row.provider,
    kind: row.kind as ConnectorKind,
    displayName: row.display_name,
    transport: row.transport as ConnectionTransport,
    owner: {
      actorId: row.owner_actor_id,
      kind: row.owner_kind as OwnerKind,
    },
    provenance: {
      source: row.provenance_source as ProvenanceSource,
      discoveredAt: row.provenance_discovered_at,
      ...(row.provenance_host_id ? { hostId: row.provenance_host_id } : {}),
      ...(row.provenance_installation_id
        ? { installationId: row.provenance_installation_id }
        : {}),
      ...(row.provenance_evidence_ref ? { evidenceRef: row.provenance_evidence_ref } : {}),
    },
    authorizationStatus: row.authorization_status as ConnectionAuthorizationStatus,
    health: row.health as ConnectionHealth,
    grantedScopes: effectiveScopes,
    requestedScopes: parseJsonArray(row.requested_scopes),
    custody: row.custody as CredentialCustody,
    authority: {
      kind: (row.authority_kind as AuthorityKind | null) ?? null,
      confirmedAt: row.authority_confirmed_at,
      ...(row.authority_evidence_ref ? { evidenceRef: row.authority_evidence_ref } : {}),
    },
    sourceAuthority: "external",
    capabilityVersion: row.capability_version,
    facts,
    grants,
    consumers,
    capabilityRoutes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
    ...(row.revoked_by ? { revokedBy: row.revoked_by } : {}),
    ...(row.revoke_reason ? { revokeReason: row.revoke_reason } : {}),
  };
}

async function recordEvent(
  db: D1Database,
  params: {
    connectionId: string;
    tenantId: string;
    eventType: string;
    actorId: string;
    traceId: string | null;
    payload: Record<string, unknown>;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO connector_connection_events
         (event_id, connection_id, tenant_id, event_type, actor_id, trace_id, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId("cev"),
      params.connectionId,
      params.tenantId,
      params.eventType,
      params.actorId,
      params.traceId,
      JSON.stringify(params.payload),
      now()
    )
    .run();
}

async function recordInvalidation(
  db: D1Database,
  params: {
    tenantId: string;
    workspaceId: string;
    connectionId: string;
    reason: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO connector_projection_invalidations
         (invalidation_id, tenant_id, workspace_id, connection_id, reason, scope, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'connection', 'pending', ?)`
    )
    .bind(
      newId("cinv"),
      params.tenantId,
      params.workspaceId,
      params.connectionId,
      params.reason,
      now()
    )
    .run();
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export const connectionsApp = new Hono<{ Bindings: ConnectionBindings }>();

// GET /api/v1/marketplace/connections — tenant-scoped list
connectionsApp.get("/api/v1/marketplace/connections", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const provider = c.req.query("provider");
    const includeRevoked = c.req.query("includeRevoked") === "true";

    const clauses = ["tenant_id = ?"];
    const binds: string[] = [tenantId];
    if (provider) {
      clauses.push("provider = ?");
      binds.push(provider);
    }
    if (!includeRevoked) {
      clauses.push("authorization_status <> 'revoked'");
    }

    const result = await c.env.DB.prepare(
      `SELECT * FROM connector_connections WHERE ${clauses.join(" AND ")}
       ORDER BY created_at DESC`
    )
      .bind(...binds)
      .all<ConnectionRow>();

    const rows = result.results ?? [];
    const data = await Promise.all(rows.map((row) => loadConnection(c.env.DB, tenantId, row)));

    return c.json({ data, total: data.length });
  } catch (error) {
    const { status, body } = errorResponse(error, "list connections");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections — request a connection reference
//
// Idempotent on (tenant, provider, displayName): a repeat request returns the
// existing reference instead of creating a second one.
//
// This records a PENDING reference. It does not assert granted scopes, does not
// enable a capability route, and does not authorize a consumer — a browser can
// attest none of those. The connection becomes `connected` only when the owning
// authority confirms it, `executable` only when the Capability Fabric resolves a
// route, and `persistent` only when the Spine writer reads back landed records.
connectionsApp.post("/api/v1/marketplace/connections", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireActor(c.req.raw);
    const trace = traceId(c.req.raw);

    const parsed = ConnectConnectionSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }
    const input = parsed.data;

    const existing = await findConnectionByProvider(
      c.env.DB,
      tenantId,
      input.provider,
      input.displayName
    );
    if (existing) {
      const connection = await loadConnection(c.env.DB, tenantId, existing);
      return c.json({ data: connection, idempotent: true }, 200);
    }

    const ts = now();
    const connectionId = newId("cnn");

    await c.env.DB.prepare(
      `INSERT INTO connector_connections
         (connection_id, tenant_id, workspace_id, provider, kind, display_name, transport,
          owner_actor_id, owner_kind, provenance_source, provenance_host_id,
          provenance_installation_id, provenance_evidence_ref, provenance_discovered_at,
          authorization_status, health, granted_scopes, requested_scopes, custody,
          capability_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unknown', '[]', ?, ?, ?, ?, ?)`
    )
      .bind(
        connectionId,
        tenantId,
        input.workspaceId,
        input.provider,
        input.kind,
        input.displayName,
        input.transport,
        actorId,
        "user",
        input.provenance.source,
        input.provenance.hostId ?? null,
        input.provenance.installationId ?? null,
        input.provenance.evidenceRef ?? null,
        ts,
        JSON.stringify(input.requestedScopes),
        input.custody,
        input.capabilityVersion,
        ts,
        ts
      )
      .run();

    // Declared capabilities are hints, recorded as DISABLED routes. Only the
    // Capability Fabric can enable one.
    for (const capability of input.declaredCapabilities) {
      await c.env.DB.prepare(
        `INSERT INTO connector_capability_routes
           (route_id, connection_id, tenant_id, capability_id, operation, risk_class,
            requires_approval, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT (connection_id, capability_id, operation) DO NOTHING`
      )
        .bind(
          newId("crt"),
          connectionId,
          tenantId,
          capability.capabilityId,
          capability.operation,
          capability.riskClass,
          capability.requiresApproval ? 1 : 0,
          ts,
          ts
        )
        .run();
    }

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.reference_requested",
      actorId,
      traceId: trace,
      payload: {
        provider: input.provider,
        kind: input.kind,
        transport: input.transport,
        custody: input.custody,
        requestedScopes: input.requestedScopes,
        consent: input.consent,
        declaredCapabilityCount: input.declaredCapabilities.length,
        provenance: input.provenance,
      },
    });

    await recordInvalidation(c.env.DB, {
      tenantId,
      workspaceId: input.workspaceId,
      connectionId,
      reason: "connection.reference_requested",
    });

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    const connection = await loadConnection(c.env.DB, tenantId, row!);
    return c.json({ data: connection, idempotent: false }, 201);
  } catch (error) {
    const { status, body } = errorResponse(error, "connect");
    return c.json(body, status);
  }
});

// GET /api/v1/marketplace/connections/:id — detail
connectionsApp.get("/api/v1/marketplace/connections/:id", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const connectionId = c.req.param("id");
    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);
    return c.json({ data: await loadConnection(c.env.DB, tenantId, row) });
  } catch (error) {
    const { status, body } = errorResponse(error, "get connection");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections/:id/authorization — authority confirmation
//
// Service principal only. The owning authority (host / Integration Manager /
// One Access) reports the authorization state it actually holds. Granted scopes
// can never exceed what was requested, so the marketplace cannot be used to
// widen a host's permission. No credential crosses this boundary.
connectionsApp.post("/api/v1/marketplace/connections/:id/authorization", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const principal = requireServicePrincipal(c.req.raw, c.env, "authorization");
    const connectionId = c.req.param("id");

    const parsed = AuthorityConfirmationSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }
    const input = parsed.data;

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);
    if (row.authorization_status === "revoked") {
      return c.json({ error: "connection_revoked" }, 409);
    }

    const requested = new Set(parseJsonArray(row.requested_scopes));
    const widened = input.grantedScopes.filter((scope) => !requested.has(scope));
    if (widened.length > 0) {
      return c.json({ error: "scope_exceeds_request", scopes: widened }, 422);
    }

    const ts = now();
    await c.env.DB.prepare(
      `UPDATE connector_connections
         SET authorization_status = ?, health = ?, granted_scopes = ?,
             authority_kind = ?, authority_confirmed_at = ?, authority_evidence_ref = ?,
             updated_at = ?
       WHERE connection_id = ? AND tenant_id = ?`
    )
      .bind(
        input.status,
        input.health,
        JSON.stringify(input.grantedScopes),
        input.authority,
        ts,
        input.evidenceRef,
        ts,
        connectionId,
        tenantId
      )
      .run();

    const grantStatus = input.status === "active" ? "active" : "expired";
    const existingGrant = await c.env.DB.prepare(
      `SELECT grant_id FROM connector_grants
        WHERE connection_id = ? AND tenant_id = ? AND status IN ('pending-approval', 'active')`
    )
      .bind(connectionId, tenantId)
      .first<{ grant_id: string }>();

    if (existingGrant) {
      await c.env.DB.prepare(
        `UPDATE connector_grants SET scopes = ?, status = ?, expires_at = ?
         WHERE grant_id = ? AND tenant_id = ?`
      )
        .bind(
          JSON.stringify(input.grantedScopes),
          grantStatus,
          input.expiresAt ?? null,
          existingGrant.grant_id,
          tenantId
        )
        .run();
    } else {
      // The grant records the consent the tenant gave when it requested the
      // reference, now backed by the authority's confirmation.
      const requestEvent = await c.env.DB.prepare(
        `SELECT payload FROM connector_connection_events
          WHERE connection_id = ? AND tenant_id = ? AND event_type = 'connection.reference_requested'
          ORDER BY created_at ASC LIMIT 1`
      )
        .bind(connectionId, tenantId)
        .first<{ payload: string }>();
      const consent = requestEvent ? parseJsonObject(requestEvent.payload).consent : {};
      await c.env.DB.prepare(
        `INSERT INTO connector_grants
           (grant_id, connection_id, tenant_id, scopes, status, consent_payload,
            granted_by, granted_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          newId("cgr"),
          connectionId,
          tenantId,
          JSON.stringify(input.grantedScopes),
          grantStatus,
          JSON.stringify(consent && typeof consent === "object" ? consent : {}),
          principal,
          ts,
          input.expiresAt ?? null
        )
        .run();
    }

    if (input.status !== "active") {
      await c.env.DB.prepare(
        `UPDATE connector_capability_routes SET enabled = 0, updated_at = ?
         WHERE connection_id = ? AND tenant_id = ?`
      )
        .bind(ts, connectionId, tenantId)
        .run();
    }

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.authorization.confirmed",
      actorId: principal,
      traceId: traceId(c.req.raw),
      payload: {
        authority: input.authority,
        status: input.status,
        health: input.health,
        grantedScopes: input.grantedScopes,
        evidenceRef: input.evidenceRef,
      },
    });
    await recordInvalidation(c.env.DB, {
      tenantId,
      workspaceId: row.workspace_id,
      connectionId,
      reason: `connection.authorization.${input.status}`,
    });

    const updated = await findConnectionRow(c.env.DB, tenantId, connectionId);
    return c.json({ data: await loadConnection(c.env.DB, tenantId, updated!) });
  } catch (error) {
    const { status, body } = errorResponse(error, "confirm authorization");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections/:id/capability-resolution — Capability Fabric
//
// Service principal only. Only the Capability Fabric may enable a route, and
// only against an authority-confirmed, active authorization. Even then,
// authorization, health, binding, policy and approval are re-checked at use.
connectionsApp.post("/api/v1/marketplace/connections/:id/capability-resolution", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const principal = requireServicePrincipal(c.req.raw, c.env, "capability-resolution");
    const connectionId = c.req.param("id");

    const parsed = CapabilityResolutionSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }
    const input = parsed.data;

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);
    if (row.authorization_status !== "active" || !row.authority_confirmed_at) {
      return c.json({ error: "authorization_not_confirmed" }, 409);
    }

    const ts = now();
    for (const route of input.routes) {
      await c.env.DB.prepare(
        `UPDATE connector_capability_routes SET enabled = ?, updated_at = ?
         WHERE connection_id = ? AND tenant_id = ? AND capability_id = ? AND operation = ?`
      )
        .bind(route.enabled ? 1 : 0, ts, connectionId, tenantId, route.capabilityId, route.operation)
        .run();
    }

    await c.env.DB.prepare(
      `UPDATE connector_connections
         SET capability_resolution_verified_at = ?, capability_resolution_source = ?,
             updated_at = ?
       WHERE connection_id = ? AND tenant_id = ?`
    )
      .bind(input.verifiedAt, input.source, ts, connectionId, tenantId)
      .run();

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.capability.resolved",
      actorId: principal,
      traceId: traceId(c.req.raw),
      payload: { source: input.source, routes: input.routes },
    });
    await recordInvalidation(c.env.DB, {
      tenantId,
      workspaceId: row.workspace_id,
      connectionId,
      reason: "connection.capability.resolved",
    });

    const updated = await findConnectionRow(c.env.DB, tenantId, connectionId);
    return c.json({ data: await loadConnection(c.env.DB, tenantId, updated!) });
  } catch (error) {
    const { status, body } = errorResponse(error, "capability resolution");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections/:id/revoke — real revocation
//
// Revocation is not a status flip on one row. It withdraws the authorization,
// revokes every grant, disables every capability route, revokes every
// authorized consumer, records the audit event, and queues a projection
// invalidation. After this returns, the connection is not connected and not
// executable.
connectionsApp.post("/api/v1/marketplace/connections/:id/revoke", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireActor(c.req.raw);
    const trace = traceId(c.req.raw);
    const connectionId = c.req.param("id");

    const parsed = RevokeConnectionSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);

    if (row.authorization_status === "revoked") {
      return c.json(
        { data: await loadConnection(c.env.DB, tenantId, row), idempotent: true },
        200
      );
    }

    const ts = now();
    const reason = parsed.data.reason;

    await c.env.DB.prepare(
      `UPDATE connector_connections
         SET authorization_status = 'revoked', health = 'suspended',
             revoked_at = ?, revoked_by = ?, revoke_reason = ?, updated_at = ?
       WHERE connection_id = ? AND tenant_id = ?`
    )
      .bind(ts, actorId, reason, ts, connectionId, tenantId)
      .run();

    await c.env.DB.prepare(
      `UPDATE connector_grants
         SET status = 'revoked', revoked_at = ?, revoked_by = ?, revoke_reason = ?
       WHERE connection_id = ? AND tenant_id = ? AND status <> 'revoked'`
    )
      .bind(ts, actorId, reason, connectionId, tenantId)
      .run();

    await c.env.DB.prepare(
      `UPDATE connector_capability_routes
         SET enabled = 0, updated_at = ?
       WHERE connection_id = ? AND tenant_id = ?`
    )
      .bind(ts, connectionId, tenantId)
      .run();

    await c.env.DB.prepare(
      `UPDATE connector_consumers
         SET status = 'revoked', revoked_at = ?
       WHERE connection_id = ? AND tenant_id = ? AND status <> 'revoked'`
    )
      .bind(ts, connectionId, tenantId)
      .run();

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.revoked",
      actorId,
      traceId: trace,
      payload: {
        reason,
        // The marketplace withdraws its own reference, grants, routes and
        // consumers. It does not own the provider account, so the upstream
        // authorization must be withdrawn by the owning authority.
        withdrawn: "marketplace-reference",
        upstreamRevocation: "not-performed-by-marketplace",
        custody: row.custody,
      },
    });

    await recordInvalidation(c.env.DB, {
      tenantId,
      workspaceId: row.workspace_id,
      connectionId,
      reason: "connection.revoked",
    });

    const updated = await findConnectionRow(c.env.DB, tenantId, connectionId);
    return c.json({ data: await loadConnection(c.env.DB, tenantId, updated!), idempotent: false });
  } catch (error) {
    const { status, body } = errorResponse(error, "revoke");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections/:id/consumers — authorize a consumer
connectionsApp.post("/api/v1/marketplace/connections/:id/consumers", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireActor(c.req.raw);
    const connectionId = c.req.param("id");

    const parsed = AuthorizeConsumerSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);
    if (row.authorization_status === "revoked") {
      return c.json({ error: "connection_revoked" }, 409);
    }

    const ts = now();
    await c.env.DB.prepare(
      `INSERT INTO connector_consumers
         (consumer_id, connection_id, tenant_id, consumer_kind, consumer_ref, label,
          status, added_by, added_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT (connection_id, consumer_kind, consumer_ref)
       DO UPDATE SET status = 'active', revoked_at = NULL, label = excluded.label`
    )
      .bind(
        newId("ccs"),
        connectionId,
        tenantId,
        parsed.data.kind,
        parsed.data.ref,
        parsed.data.label,
        actorId,
        ts
      )
      .run();

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.consumer.authorized",
      actorId,
      traceId: traceId(c.req.raw),
      payload: { kind: parsed.data.kind, ref: parsed.data.ref },
    });

    return c.json({ data: await loadConnection(c.env.DB, tenantId, row) }, 201);
  } catch (error) {
    const { status, body } = errorResponse(error, "authorize consumer");
    return c.json(body, status);
  }
});

// DELETE /api/v1/marketplace/connections/:id/consumers/:consumerId
connectionsApp.delete("/api/v1/marketplace/connections/:id/consumers/:consumerId", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireActor(c.req.raw);
    const connectionId = c.req.param("id");
    const consumerId = c.req.param("consumerId");

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);

    const ts = now();
    await c.env.DB.prepare(
      `UPDATE connector_consumers SET status = 'revoked', revoked_at = ?
       WHERE consumer_id = ? AND connection_id = ? AND tenant_id = ?`
    )
      .bind(ts, consumerId, connectionId, tenantId)
      .run();

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.consumer.revoked",
      actorId,
      traceId: traceId(c.req.raw),
      payload: { consumerId },
    });

    return c.json({ data: await loadConnection(c.env.DB, tenantId, row) });
  } catch (error) {
    const { status, body } = errorResponse(error, "revoke consumer");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/connections/:id/readback — persistence readback
//
// Service principal only: the governed Spine writer reports what it
// independently read back. The marketplace never infers persistence from a
// sync response and never writes to the Spine itself; without this call the
// `persistent` fact stays `unknown`. History survives revocation.
connectionsApp.post("/api/v1/marketplace/connections/:id/readback", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireServicePrincipal(c.req.raw, c.env, "persistence-readback");
    const connectionId = c.req.param("id");

    const parsed = PersistenceReadbackSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);

    await c.env.DB.prepare(
      `UPDATE connector_connections
         SET persistence_verified_at = ?, persistence_record_count = ?,
             persistence_source = ?, updated_at = ?
       WHERE connection_id = ? AND tenant_id = ?`
    )
      .bind(
        parsed.data.verifiedAt,
        parsed.data.recordCount,
        parsed.data.source,
        now(),
        connectionId,
        tenantId
      )
      .run();

    await recordEvent(c.env.DB, {
      connectionId,
      tenantId,
      eventType: "connection.persistence.verified",
      actorId,
      traceId: traceId(c.req.raw),
      payload: {
        recordCount: parsed.data.recordCount,
        source: parsed.data.source,
        verifiedAt: parsed.data.verifiedAt,
      },
    });

    const updated = await findConnectionRow(c.env.DB, tenantId, connectionId);
    return c.json({ data: await loadConnection(c.env.DB, tenantId, updated!) });
  } catch (error) {
    const { status, body } = errorResponse(error, "readback");
    return c.json(body, status);
  }
});

// GET /api/v1/marketplace/connections/:id/events — audit trail
connectionsApp.get("/api/v1/marketplace/connections/:id/events", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const connectionId = c.req.param("id");

    const row = await findConnectionRow(c.env.DB, tenantId, connectionId);
    if (!row) return c.json({ error: "connection_not_found" }, 404);

    const result = await c.env.DB.prepare(
      `SELECT event_id, event_type, actor_id, trace_id, payload, created_at
         FROM connector_connection_events
        WHERE tenant_id = ? AND connection_id = ?
        ORDER BY created_at ASC`
    )
      .bind(tenantId, connectionId)
      .all<{
        event_id: string;
        event_type: string;
        actor_id: string;
        trace_id: string | null;
        payload: string;
        created_at: string;
      }>();

    const data = (result.results ?? []).map((e) => ({
      eventId: e.event_id,
      eventType: e.event_type,
      actorId: e.actor_id,
      traceId: e.trace_id ?? undefined,
      payload: parseJsonObject(e.payload),
      createdAt: e.created_at,
    }));

    return c.json({ data, total: data.length });
  } catch (error) {
    const { status, body } = errorResponse(error, "list events");
    return c.json(body, status);
  }
});

// GET /api/v1/marketplace/projection-invalidations — outbox for the
// Projection Engine. The marketplace only records staleness; consumption and
// projection rebuild belong to the Projection Engine.
connectionsApp.get("/api/v1/marketplace/projection-invalidations", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const status = c.req.query("status") ?? "pending";

    const result = await c.env.DB.prepare(
      `SELECT invalidation_id, tenant_id, workspace_id, connection_id, reason, scope,
              status, created_at, consumed_at
         FROM connector_projection_invalidations
        WHERE tenant_id = ? AND status = ?
        ORDER BY created_at ASC
        LIMIT 200`
    )
      .bind(tenantId, status)
      .all<{
        invalidation_id: string;
        tenant_id: string;
        workspace_id: string;
        connection_id: string;
        reason: string;
        scope: string;
        status: string;
        created_at: string;
        consumed_at: string | null;
      }>();

    const data = (result.results ?? []).map((r) => ({
      invalidationId: r.invalidation_id,
      tenantId: r.tenant_id,
      workspaceId: r.workspace_id,
      connectionId: r.connection_id,
      reason: r.reason,
      scope: r.scope,
      status: r.status,
      createdAt: r.created_at,
      consumedAt: r.consumed_at ?? undefined,
    }));

    return c.json({ data, total: data.length });
  } catch (error) {
    const { status, body } = errorResponse(error, "list invalidations");
    return c.json(body, status);
  }
});

// POST /api/v1/marketplace/projection-invalidations/:id/consume
connectionsApp.post("/api/v1/marketplace/projection-invalidations/:id/consume", async (c) => {
  try {
    const tenantId = requireTenant(c.req.raw);
    const actorId = requireActor(c.req.raw);
    const invalidationId = c.req.param("id");
    const ts = now();

    await c.env.DB.prepare(
      `UPDATE connector_projection_invalidations
         SET status = 'consumed', consumed_at = ?
       WHERE invalidation_id = ? AND tenant_id = ?`
    )
      .bind(ts, invalidationId, tenantId)
      .run();

    return c.json({ data: { invalidationId, status: "consumed", consumedAt: ts, consumedBy: actorId } });
  } catch (error) {
    const { status, body } = errorResponse(error, "consume invalidation");
    return c.json(body, status);
  }
});
