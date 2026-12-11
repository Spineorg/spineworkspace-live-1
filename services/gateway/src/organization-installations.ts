/**
 * Organization installations: workspace-owned provider installations brokered
 * by Vercel Connect (app subjects), and the service surface the Vercel
 * `connect` runtime uses to extract their data into Pipeline.
 *
 * Authority rules:
 * - Only an owner/admin binds, disables, enables or requests a sync.
 * - An installation reference never comes from the browser. Today it comes from
 *   operator configuration, and only the operator's own tenant may bind it.
 *   Customer organizations need the Vercel installation flow (not yet enabled).
 * - One installation feeds at most one workspace across every tenant.
 * - Every authority change increments the version; in-flight runs holding an
 *   older version or a lost lease are refused.
 * - Records enter Pipeline through its scoped admission path with installation
 *   provenance and a deterministic envelope, so re-reading an unchanged source
 *   record replays its original canonical receipt instead of adding a version.
 */
import {
  CONNECT_INTAKE_MAX_RECORDS,
  CONNECT_SERVICE_PATH,
  ORGANIZATION_INSTALLATION_PATH,
  ORGANIZATION_INSTALLATION_PROVIDERS,
  type ConnectJob,
  type OrganizationInstallation,
  type OrganizationInstallationProviderKey,
  type OrganizationInstallationRunStatus,
  type OrganizationInstallationSource,
} from "@spineworkspace/contracts";
import type { PipelineQueueMessage } from "@spineworkspace/types";

export interface OrganizationInstallationAuthority {
  readonly actorType: "human";
  readonly actorId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly role: string;
}

export interface OrganizationInstallationConfig {
  readonly operatorTenantId: string | null;
  readonly providers: Partial<Record<OrganizationInstallationProviderKey, {
    readonly connectorUid: string;
    readonly operatorInstallationId: string;
  }>>;
}

export interface OrganizationInstallationEnv {
  CONNECT_OPERATOR_TENANT_ID?: string;
  CONNECT_GITHUB_CONNECTOR_UID?: string;
  CONNECT_GITHUB_OPERATOR_INSTALLATION_ID?: string;
  CONNECT_SYNC_INTERVAL_MINUTES?: string;
}

type Row = {
  id: string;
  tenant_id: string;
  workspace_id: string;
  provider_key: OrganizationInstallationProviderKey;
  connector_uid: string;
  installation_id: string;
  source: OrganizationInstallationSource;
  bound_by_actor_id: string;
  updated_by_actor_id: string;
  account_login: string | null;
  enabled: number;
  version: number;
  sync_requested_at: string | null;
  lease_id: string | null;
  lease_until: string | null;
  last_run_status: OrganizationInstallationRunStatus;
  last_run_error: string | null;
  last_run_at: string | null;
  last_completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type Database = Pick<D1Database, "prepare">;
type Clock = { now?: () => number };

const ID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const ITEM_ROUTE = new RegExp(`^${ORGANIZATION_INSTALLATION_PATH}/(${ID})/(disable|enable|sync)/?$`);
const SERVICE_ROUTE = new RegExp(`^${CONNECT_SERVICE_PATH}/jobs/(?:(claim)|(${ID})/(intake|complete))/?$`);
const LEASE_MS = 4 * 60 * 1000;
const FAILED_RETRY_MS = 30 * 60 * 1000;
const DEFAULT_SYNC_INTERVAL_MINUTES = 360;
const MAX_MESSAGE_BYTES = 120 * 1024;
const MAX_BATCH_BYTES = 240 * 1024;
const ADMIN_ROLES = new Set(["owner", "admin"]);
const CONNECTOR_UID = /^(?:scl_[A-Za-z0-9]{8,64}|[a-z0-9-]{1,64}\/[A-Za-z0-9._-]{1,100})$/;
const INSTALLATION_ID = /^[0-9]{1,20}$/;
const ERROR_CODE = /^[a-z0-9_]{1,80}$/;
const ACCOUNT_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,98}[A-Za-z0-9])?$/;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}
const error = (code: string, status: number) => json({ error: code }, status);
const iso = (ms: number) => new Date(ms).toISOString();
const isProvider = (value: unknown): value is OrganizationInstallationProviderKey =>
  typeof value === "string" && Object.hasOwn(ORGANIZATION_INSTALLATION_PROVIDERS, value);

export function organizationInstallationConfig(env: OrganizationInstallationEnv): OrganizationInstallationConfig {
  const operatorTenantId = env.CONNECT_OPERATOR_TENANT_ID?.trim() || null;
  const connectorUid = env.CONNECT_GITHUB_CONNECTOR_UID?.trim() ?? "";
  const operatorInstallationId = env.CONNECT_GITHUB_OPERATOR_INSTALLATION_ID?.trim() ?? "";
  return {
    operatorTenantId,
    providers: CONNECTOR_UID.test(connectorUid) && INSTALLATION_ID.test(operatorInstallationId)
      ? { github: { connectorUid, operatorInstallationId } } : {},
  };
}

export function syncIntervalMs(env: OrganizationInstallationEnv): number {
  const minutes = Number(env.CONNECT_SYNC_INTERVAL_MINUTES ?? DEFAULT_SYNC_INTERVAL_MINUTES);
  return (Number.isInteger(minutes) && minutes >= 15 && minutes <= 7 * 24 * 60 ? minutes : DEFAULT_SYNC_INTERVAL_MINUTES) * 60_000;
}

function toInstallation(row: Row): OrganizationInstallation {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    providerKey: row.provider_key,
    connectorUid: row.connector_uid,
    installationId: row.installation_id,
    source: row.source,
    boundByActorId: row.bound_by_actor_id,
    updatedByActorId: row.updated_by_actor_id,
    accountLogin: row.account_login,
    enabled: row.enabled === 1,
    version: row.version,
    syncRequestedAt: row.sync_requested_at,
    lastRun: { status: row.last_run_status, at: row.last_run_at, completedAt: row.last_completed_at, error: row.last_run_error },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export function isOrganizationInstallationPath(pathname: string): boolean {
  return pathname === ORGANIZATION_INSTALLATION_PATH || pathname === `${ORGANIZATION_INSTALLATION_PATH}/` ||
    pathname.startsWith(`${ORGANIZATION_INSTALLATION_PATH}/`);
}

export function isConnectServicePath(pathname: string): boolean {
  return pathname.startsWith(`${CONNECT_SERVICE_PATH}/`);
}

// ─── Human administration ───────────────────────────────────────────────────

export async function routeOrganizationInstallations(
  request: Request,
  db: Database | undefined,
  authority: OrganizationInstallationAuthority,
  config: OrganizationInstallationConfig,
  options: Clock = {}
): Promise<Response> {
  if (!db) return error("organization_installations_unavailable", 503);
  if (authority.actorType !== "human" || !authority.actorId || !authority.tenantId || !authority.workspaceId) {
    return error("human_session_required", 401);
  }
  const now = (options.now ?? Date.now)();
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const scope = [authority.tenantId, authority.workspaceId];
  const admin = ADMIN_ROLES.has(authority.role.toLowerCase());
  try {
    if (path === ORGANIZATION_INSTALLATION_PATH) {
      if (request.method === "GET") {
        const rows = await db.prepare(`SELECT * FROM organization_installations WHERE tenant_id = ? AND workspace_id = ?
          ORDER BY provider_key`).bind(...scope).all<Row>();
        return json({ installations: (rows.results ?? []).map(toInstallation) });
      }
      if (request.method !== "POST") return error("method_not_allowed", 405);
      if (!admin) return error("organization_installation_admin_required", 403);
      const body = await readJson(request);
      if (!body || Object.keys(body).length !== 1 || !isProvider(body.providerKey)) return error("invalid_request", 400);
      const provider = config.providers[body.providerKey];
      if (!provider || !config.operatorTenantId) return error("installation_unconfigured", 503);
      // Customer organizations must complete an installation flow they start;
      // the operator's own installation is never offered to another tenant.
      if (authority.tenantId !== config.operatorTenantId) return error("installation_flow_required", 403);
      const timestamp = iso(now);
      const created = await db.prepare(`INSERT INTO organization_installations
          (id, tenant_id, workspace_id, provider_key, connector_uid, installation_id, source,
           bound_by_actor_id, updated_by_actor_id, enabled, version, sync_requested_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'operator_installation', ?, ?, 1, 1, ?, ?, ?)
        ON CONFLICT DO NOTHING RETURNING *`)
        .bind(crypto.randomUUID(), ...scope, body.providerKey, provider.connectorUid, provider.operatorInstallationId,
          authority.actorId, authority.actorId, timestamp, timestamp, timestamp)
        .first<Row>();
      if (created) return json({ installation: toInstallation(created) }, 201);
      const existing = await db.prepare(`SELECT * FROM organization_installations
          WHERE tenant_id = ? AND workspace_id = ? AND provider_key = ?`).bind(...scope, body.providerKey).first<Row>();
      if (existing && existing.connector_uid === provider.connectorUid && existing.installation_id === provider.operatorInstallationId) {
        return json({ installation: toInstallation(existing) });
      }
      return error(existing ? "workspace_installation_conflict" : "installation_already_bound", 409);
    }

    const match = ITEM_ROUTE.exec(path);
    if (!match) return error("not_found", 404);
    if (request.method !== "POST") return error("method_not_allowed", 405);
    if (!admin) return error("organization_installation_admin_required", 403);
    const [, id, action] = match;
    const timestamp = iso(now);
    const statement = action === "disable"
      ? `UPDATE organization_installations SET enabled = 0, version = version + 1, lease_id = NULL, lease_until = NULL,
           sync_requested_at = NULL, updated_by_actor_id = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND enabled = 1 RETURNING *`
      : action === "enable"
        ? `UPDATE organization_installations SET enabled = 1, version = version + 1, sync_requested_at = ?2,
             updated_by_actor_id = ?1, updated_at = ?2
           WHERE id = ?3 AND tenant_id = ?4 AND workspace_id = ?5 AND enabled = 0 RETURNING *`
        : `UPDATE organization_installations SET sync_requested_at = ?2, updated_by_actor_id = ?1, updated_at = ?2
           WHERE id = ?3 AND tenant_id = ?4 AND workspace_id = ?5 AND enabled = 1 RETURNING *`;
    const changed = await db.prepare(statement).bind(authority.actorId, timestamp, id, ...scope).first<Row>();
    if (changed) return json({ installation: toInstallation(changed) }, action === "sync" ? 202 : 200);
    const current = await db.prepare(`SELECT * FROM organization_installations WHERE id = ? AND tenant_id = ? AND workspace_id = ?`)
      .bind(id, ...scope).first<Row>();
    if (!current) return error("not_found", 404);
    if (action === "sync") return error("installation_disabled", 409);
    // Repeating disable/enable is idempotent and does not bump the version.
    return json({ installation: toInstallation(current) });
  } catch {
    return error("organization_installations_unavailable", 503);
  }
}

// ─── Service surface for the Vercel `connect` runtime ────────────────────────

export interface ConnectServiceDeps {
  readonly db: Database | undefined;
  readonly queue: Pick<Queue, "sendBatch"> | undefined;
  readonly syncIntervalMs: number;
  readonly now?: () => number;
}

type CursorRow = { entity_type: string; cursor: string | null; done: number };

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Stable JSON with sorted keys, so equal content always hashes equally. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

type InstallationRecord = { entityType: string; sourceId: string; name: string; observedAt: string; data: Record<string, unknown> };
export type InstallationEnvelopeBinding = Pick<Row, "id" | "tenant_id" | "workspace_id" | "provider_key" | "installation_id">;

/**
 * The exact Pipeline envelope for one installation record. Deterministic:
 * identical source content yields the identical admitted event, which
 * canonical acceptance replays rather than versions. No wall-clock values.
 */
export async function installationEnvelope(binding: InstallationEnvelopeBinding, record: InstallationRecord): Promise<PipelineQueueMessage> {
  const contentHash = await digest(canonicalJson({ name: record.name, data: record.data }));
  return {
    message_version: 1,
    stage: "analyze",
    source: binding.provider_key,
    source_type: "connector_sync",
    tenant_id: binding.tenant_id,
    payload: {
      entity_type: record.entityType,
      name: record.name,
      source: binding.provider_key,
      source_id: record.sourceId,
      data: record.data,
      _entity_type: record.entityType,
      _source_id: record.sourceId,
      _tenant_id: binding.tenant_id,
    },
    metadata: {
      trace_id: `orginst-${await digest(JSON.stringify([binding.id, record.entityType, record.sourceId, contentHash]))}`,
      attempt: 0,
      received_at: record.observedAt,
      extracted_at: record.observedAt,
      workspace_id: binding.workspace_id,
      binding_id: binding.id,
      identity: {
        tenant_id: binding.tenant_id,
        provider: binding.provider_key,
        provider_account_id: binding.installation_id,
        entity_type: record.entityType,
        provider_record_id: record.sourceId,
        source_updated_at: record.observedAt,
        content_hash: contentHash,
      },
    },
  };
}

function validRecord(value: unknown, entityTypes: readonly string[]): value is InstallationRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  return keys === "data,entityType,name,observedAt,sourceId" &&
    typeof record.entityType === "string" && entityTypes.includes(record.entityType) &&
    typeof record.sourceId === "string" && /^[A-Za-z0-9:_./#-]{1,200}$/.test(record.sourceId) &&
    typeof record.name === "string" && record.name.length <= 500 &&
    typeof record.observedAt === "string" && Number.isFinite(Date.parse(record.observedAt)) &&
    new Date(Date.parse(record.observedAt)).toISOString() === record.observedAt &&
    Boolean(record.data) && typeof record.data === "object" && !Array.isArray(record.data);
}

async function claimJobs(db: Database, deps: ConnectServiceDeps, now: number, limit: number): Promise<ConnectJob[]> {
  const timestamp = iso(now);
  const candidates = await db.prepare(`SELECT * FROM organization_installations
      WHERE enabled = 1 AND (lease_until IS NULL OR lease_until <= ?1)
        AND (sync_requested_at IS NOT NULL
          OR last_run_status IN ('yielded', 'running')
          OR (last_run_status = 'failed' AND (last_run_at IS NULL OR last_run_at <= ?2))
          OR (last_run_status IN ('never_run', 'completed') AND (last_completed_at IS NULL OR last_completed_at <= ?3)))
      ORDER BY COALESCE(sync_requested_at, last_completed_at, created_at) LIMIT ?4`)
    .bind(timestamp, iso(now - FAILED_RETRY_MS), iso(now - deps.syncIntervalMs), limit).all<Row>();
  const jobs: ConnectJob[] = [];
  for (const candidate of candidates.results ?? []) {
    const leaseId = crypto.randomUUID();
    const leaseUntil = iso(now + LEASE_MS);
    const claimed = await db.prepare(`UPDATE organization_installations
        SET lease_id = ?, lease_until = ?, last_run_status = 'running', last_run_at = ?, sync_requested_at = NULL
        WHERE id = ? AND version = ? AND enabled = 1 AND (lease_until IS NULL OR lease_until <= ?) RETURNING *`)
      .bind(leaseId, leaseUntil, timestamp, candidate.id, candidate.version, timestamp).first<Row>();
    if (!claimed) continue;
    const cursors = await db.prepare(`SELECT entity_type, cursor, done FROM organization_installation_cursors
        WHERE installation_ref = ?`).bind(claimed.id).all<CursorRow>();
    const byType = new Map((cursors.results ?? []).map((row) => [row.entity_type, row]));
    const pending = ORGANIZATION_INSTALLATION_PROVIDERS[claimed.provider_key].entityTypes
      .filter((entityType) => byType.get(entityType)?.done !== 1)
      .map((entityType) => ({ entityType, cursor: byType.get(entityType)?.cursor ?? null }));
    jobs.push({
      installationRef: claimed.id, tenantId: claimed.tenant_id, workspaceId: claimed.workspace_id,
      providerKey: claimed.provider_key, connectorUid: claimed.connector_uid, installationId: claimed.installation_id,
      version: claimed.version, leaseId, leaseUntil, pending,
    });
  }
  return jobs;
}

async function leasedRow(db: Database, id: string, leaseId: unknown, version: unknown, now: number): Promise<Row | Response> {
  if (typeof leaseId !== "string" || !new RegExp(`^${ID}$`).test(leaseId) || !Number.isSafeInteger(version)) {
    return error("invalid_request", 400);
  }
  const row = await db.prepare(`SELECT * FROM organization_installations WHERE id = ?`).bind(id).first<Row>();
  if (!row) return error("not_found", 404);
  if (row.enabled !== 1) return error("installation_disabled", 409);
  if (row.version !== version) return error("binding_version_changed", 409);
  if (row.lease_id !== leaseId || !row.lease_until || Date.parse(row.lease_until) <= now) return error("lease_lost", 409);
  return row;
}

async function intake(db: Database, deps: ConnectServiceDeps, id: string, body: Record<string, unknown>, now: number): Promise<Response> {
  const row = await leasedRow(db, id, body.leaseId, body.version, now);
  if (row instanceof Response) return row;
  const entityTypes = ORGANIZATION_INSTALLATION_PROVIDERS[row.provider_key].entityTypes as readonly string[];
  const allowedKeys = new Set(["leaseId", "version", "entityType", "cursor", "nextCursor", "accountLogin", "records"]);
  const cursorValid = (value: unknown) => value === null || (typeof value === "string" && value.length > 0 && value.length <= 512);
  if (Object.keys(body).some((key) => !allowedKeys.has(key)) || typeof body.entityType !== "string" ||
      !entityTypes.includes(body.entityType) || !cursorValid(body.cursor) || !cursorValid(body.nextCursor) ||
      (body.nextCursor !== null && body.nextCursor === body.cursor) ||
      (body.accountLogin !== undefined && (typeof body.accountLogin !== "string" || !ACCOUNT_LOGIN.test(body.accountLogin))) ||
      !Array.isArray(body.records) || body.records.length > CONNECT_INTAKE_MAX_RECORDS ||
      !body.records.every((record) => validRecord(record, entityTypes) && record.entityType === body.entityType)) {
    return error("invalid_request", 400);
  }
  if (body.accountLogin !== undefined && row.account_login !== null &&
      row.account_login.toLowerCase() !== body.accountLogin.toLowerCase()) {
    return error("installation_account_changed", 409);
  }
  const stored = await db.prepare(`SELECT entity_type, cursor, done FROM organization_installation_cursors
      WHERE installation_ref = ? AND entity_type = ?`).bind(id, body.entityType).first<CursorRow>();
  if (stored?.done === 1) return error("entity_already_complete", 409);
  if ((stored?.cursor ?? null) !== body.cursor) return error("cursor_conflict", 409);

  const records = body.records as InstallationRecord[];
  const messages: Array<{ body: PipelineQueueMessage }> = [];
  let batchBytes = 0;
  for (const record of records) {
    const message = await installationEnvelope(row, record);
    const size = new TextEncoder().encode(JSON.stringify(message)).length;
    if (size > MAX_MESSAGE_BYTES) return error("record_too_large", 413);
    batchBytes += size;
    messages.push({ body: message });
  }
  if (batchBytes > MAX_BATCH_BYTES) return error("batch_too_large", 413);
  if (messages.length) {
    if (!deps.queue) return error("pipeline_intake_unavailable", 503);
    try {
      await deps.queue.sendBatch(messages);
    } catch {
      return error("pipeline_intake_unavailable", 503);
    }
  }
  // The position advances only after delivery. A lost update re-reads the same
  // page, whose deterministic envelopes replay instead of duplicating.
  const timestamp = iso(now);
  const advanced = await db.prepare(`INSERT INTO organization_installation_cursors
        (installation_ref, entity_type, cursor, done, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (installation_ref, entity_type) DO UPDATE SET cursor = excluded.cursor, done = excluded.done,
        updated_at = excluded.updated_at
      WHERE organization_installation_cursors.done = 0 AND organization_installation_cursors.cursor IS ?6`)
    .bind(id, body.entityType, body.nextCursor, body.nextCursor === null ? 1 : 0, timestamp, body.cursor).run();
  if (!advanced.success || advanced.meta.changes !== 1) return error("cursor_conflict", 409);
  const leaseUntil = iso(now + LEASE_MS);
  const renewed = await db.prepare(`UPDATE organization_installations SET lease_until = ?,
        account_login = COALESCE(account_login, ?)
      WHERE id = ? AND lease_id = ? AND version = ? AND enabled = 1`)
    .bind(leaseUntil, body.accountLogin ?? null, id, body.leaseId, body.version).run();
  if (!renewed.success || renewed.meta.changes !== 1) return error("lease_lost", 409);
  return json({ accepted: messages.length, leaseUntil });
}

async function complete(db: Database, id: string, body: Record<string, unknown>, now: number): Promise<Response> {
  const row = await leasedRow(db, id, body.leaseId, body.version, now);
  if (row instanceof Response) return row;
  const outcome = body.outcome;
  const allowedKeys = new Set(["leaseId", "version", "outcome", "errorCode"]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key)) ||
      (outcome !== "completed" && outcome !== "yielded" && outcome !== "failed") ||
      (outcome === "failed" ? typeof body.errorCode !== "string" || !ERROR_CODE.test(body.errorCode) : body.errorCode !== undefined)) {
    return error("invalid_request", 400);
  }
  const timestamp = iso(now);
  if (outcome === "completed") {
    const done = await db.prepare(`SELECT entity_type FROM organization_installation_cursors
        WHERE installation_ref = ? AND done = 1`).bind(id).all<{ entity_type: string }>();
    const finished = new Set((done.results ?? []).map((item) => item.entity_type));
    if (!ORGANIZATION_INSTALLATION_PROVIDERS[row.provider_key].entityTypes.every((type) => finished.has(type))) {
      return error("run_incomplete", 409);
    }
  }
  const released = await db.prepare(`UPDATE organization_installations SET lease_id = NULL, lease_until = NULL,
        last_run_status = ?, last_run_error = ?, last_completed_at = CASE WHEN ? = 'completed' THEN ? ELSE last_completed_at END
      WHERE id = ? AND lease_id = ? AND version = ? RETURNING id`)
    .bind(outcome, outcome === "failed" ? body.errorCode : null, outcome, timestamp, id, body.leaseId, body.version).first<{ id: string }>();
  if (!released) return error("lease_lost", 409);
  if (outcome === "completed") {
    // A completed sweep starts fresh next time.
    await db.prepare(`DELETE FROM organization_installation_cursors WHERE installation_ref = ?`).bind(id).run();
  }
  return json({ status: outcome });
}

/** Caller must already have verified the Vercel service identity. */
export async function routeConnectService(request: Request, deps: ConnectServiceDeps): Promise<Response> {
  if (!deps.db) return error("organization_installations_unavailable", 503);
  const match = SERVICE_ROUTE.exec(new URL(request.url).pathname);
  if (!match) return error("not_found", 404);
  if (request.method !== "POST") return error("method_not_allowed", 405);
  const now = (deps.now ?? Date.now)();
  const body = await readJson(request);
  if (!body) return error("invalid_request", 400);
  try {
    if (match[1] === "claim") {
      const limit = body.limit === undefined ? 1 : body.limit;
      if (Object.keys(body).some((key) => key !== "limit") || !Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 5) {
        return error("invalid_request", 400);
      }
      return json({ jobs: await claimJobs(deps.db, deps, now, limit as number) });
    }
    return match[3] === "intake"
      ? await intake(deps.db, deps, match[2], body, now)
      : await complete(deps.db, match[2], body, now);
  } catch {
    return error("organization_installations_unavailable", 503);
  }
}
