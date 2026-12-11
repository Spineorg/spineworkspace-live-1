/**
 * Host / managed connector projection — shared write path.
 *
 * Single canonical implementation used by BOTH:
 *   - the gateway `POST /api/v1/integrations/host-report` route, and
 *   - the MCP `report_connected_connectors` tool (one-auth host sync).
 *
 * The model: a host (ChatGPT, Claude, Perplexity, Cursor, Devin, …) or a
 * managed provider layer (Pipedream/Composio/Zapier) OWNS the connection.
 * SpineWorkspace never receives credentials — reports carry identity, status,
 * and scope metadata only, projected into `tenant_integrations` with a
 * `managed:` sentinel connection ref so every authorized host discovers the
 * same tenant-global connector surface.
 *
 * A first-party (Nango-owned) row always wins: a host report can only merge
 * evidence into its metadata, never repoint or downgrade the real connection.
 *
 * Credentials are never accepted: any entry carrying a credential-shaped key
 * is rejected outright — projections contain identity, status, and scope only.
 */

// ─── Minimal structural surfaces (Cloudflare D1/Fetcher-compatible) ─────────

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): {
    run(): Promise<unknown>;
    first<T = unknown>(column?: string): Promise<T | null>;
    all<T = unknown>(): Promise<{ results: T[] }>;
  };
  run(): Promise<unknown>;
  first<T = unknown>(column?: string): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface FetcherLike {
  fetch(request: Request): Promise<Response>;
}

export interface HostProjectionEnv {
  DB?: D1DatabaseLike;
  /** Optional hydration trigger (connector-sync worker). Absent ⇒ the
   *  projection still lands; hydration follows the next discovery cycle. */
  CONNECTOR_SYNC?: FetcherLike;
}

export interface HostProjectionActor {
  tenantId: string;
  userId: string;
}

// ─── Validation ─────────────────────────────────────────────────────────────

export const HOST_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/;
export const PROVIDER_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** Opaque managed-layer reference (e.g. a Pipedream account id) — printable,
 *  bounded, no whitespace. `managed:` sentinels also match this shape. */
export const MANAGED_REF_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:._/=-]{0,255}$/;
export const CREDENTIAL_KEY_PATTERN =
  /token|secret|password|authorization|api[_-]?key|bearer|credential|private[_-]?key|session|cookie/i;

export function isManagedConnectionRef(ref: unknown): ref is string {
  return typeof ref === "string" && ref.startsWith("managed:");
}

export function containsCredentialShape(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object" || depth > 4) return false;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (CREDENTIAL_KEY_PATTERN.test(key)) return true;
    if (containsCredentialShape(child, depth + 1)) return true;
  }
  return false;
}

// ─── Normalization ──────────────────────────────────────────────────────────

export const HOST_CONNECTOR_STATUS: Record<string, string> = {
  connected: "active",
  active: "active",
  healthy: "active",
  enabled: "active",
  pending: "pending",
  pending_auth: "pending",
  authorization_required: "pending",
  degraded: "degraded",
  error: "degraded",
  expired: "expired",
  token_expired: "expired",
  revoked: "revoked",
  disabled: "revoked",
  disconnected: "revoked",
};

/** Registry status → tenant_connections CHECK-constrained status enum. */
export const CONNECTION_STATUS_MAP: Record<string, string> = {
  active: "healthy",
  pending: "unavailable",
  degraded: "degraded",
  expired: "expired",
  revoked: "revoked",
  unknown: "unavailable",
};

/**
 * Provider key → capability-fabric connection family. Durable tool
 * capabilities bind on (provider, connection_type); grouped providers share
 * their workspace family, everything else binds on its own key.
 */
const PROVIDER_CONNECTION_TYPE: Record<string, string> = {
  gmail: "google_workspace",
  "google-calendar": "google_workspace",
  "google-drive": "google_workspace",
  googledrive: "google_workspace",
  "google-workspace": "google_workspace",
  gcal: "google_workspace",
};

export function connectionTypeFor(provider: string): string {
  return PROVIDER_CONNECTION_TYPE[provider] || provider;
}

// ─── Types ──────────────────────────────────────────────────────────────────

export interface HostReportConnector {
  provider?: unknown;
  id?: unknown;
  status?: unknown;
  scopes?: unknown;
  account_label?: unknown;
  connected_at?: unknown;
  last_seen_at?: unknown;
  /** Opaque managed-layer reference (e.g. a Pipedream account id) — never a credential. */
  connection_ref?: unknown;
}

export interface HostReportBody {
  host?: unknown;
  origin?: unknown;
  connectors?: HostReportConnector[];
  mcp_servers?: { name?: unknown; url?: unknown }[];
  /** Continuity Resource Graph objects — docs/canonical/24. The full host
   *  estate reports through one shape: skills, plugins, context files,
   *  workflows, automations, agents, memory stores, chat stores, models. */
  objects?: HostReportObject[];
}

/**
 * One fabric object reported by a host. `object_key` is the canonical
 * identity — `<type>:<identity>` (e.g. `skill:aws-cdk`, `context:perplexity-mcp`,
 * `memory_store:claude-code:auto-memory`). The same key reported by multiple
 * hosts is ONE object with many bindings; distinct keys stay distinct pieces.
 */
export interface HostReportObject {
  object_type?: unknown;
  object_key?: unknown;
  name?: unknown;
  status?: unknown;
  metadata?: unknown;
}

/**
 * Observed model profile metadata reported by a connected host or inference provider.
 * Follows the Host-Derived Model Fabric contract: verbatim IDs, no invented catalogs.
 */
export interface HostReportModelProfileMetadata {
  model_id: string; // opaque verbatim string as returned by provider/host
  display_name?: string;
  provider_id?: string;
  driver_type?: "anthropic" | "google" | "openai" | "openai-compatible" | "custom";
  base_url?: string;
  context_window?: number;
  max_output_tokens?: number;
  capabilities?: string[];
  modalities?: string[];
  tier_class?: "frontier" | "balanced" | "fast" | "free";
  cost_basis?: {
    inputPerMillion?: number;
    outputPerMillion?: number;
    currency?: string;
  };
  attestation_level?: "self_reported" | "server_verified" | "curated";
  is_active_model?: boolean;
  enumeration_complete?: boolean;
  discovered_via?: "host_report" | "provider_catalog" | "curated" | "dynamic_discovery";
  [key: string]: unknown;
}

/**
 * Observed model provider metadata reported by a connected host or inference gateway.
 */
export interface HostReportModelProviderMetadata {
  provider_id: string;
  driver_type?: "anthropic" | "google" | "openai" | "openai-compatible" | "custom";
  base_url?: string;
  catalog_endpoint?: string;
  available_models?: string[];
  attestation_level?: "self_reported" | "server_verified" | "curated";
  [key: string]: unknown;
}

/** Object types recognized by the continuity graph. Others are still stored
 *  (persist broadly) but flagged via outcome for review. */
export const FABRIC_OBJECT_TYPES = new Set([
  "skill", "plugin", "context", "workflow", "automation", "agent",
  "command", "memory_store", "chat_store", "model_profile", "model_provider",
  "tool", "prompt", "artifact", "knowledge",
]);

export const OBJECT_KEY_PATTERN = /^[a-z][a-z0-9_]*:[a-z0-9][a-z0-9:._/@=-]{0,191}$/;

export interface HostObjectResult {
  object_key: string;
  outcome: HostProjectionOutcome;
  reason?: string;
}

export type HostProjectionOutcome = "inserted" | "updated" | "merged" | "rejected";

export interface HostProjectionResult {
  provider: string;
  outcome: HostProjectionOutcome;
  status?: string;
  connection_id?: string;
  /** Normalized account identity the binding resolved to (`~default~` when
   *  the host could not identify one). Two accounts of one provider remain
   *  two bindings; one account shared across hosts unifies. */
  account_key?: string;
  reason?: string;
}

/** Normalize a reported account label into a stable account key — lowercase,
 *  safe characters only, bounded. Returns undefined when no account identity
 *  was reported (binding then stays host-scoped: we cannot prove sameness). */
export function normalizeAccountKey(label: unknown): string | undefined {
  if (typeof label !== "string" || !label.trim()) return undefined;
  const key = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return key || undefined;
}

/**
 * Per-account binding record carried in `tenant_integrations.metadata.accounts`.
 * The provider row stays unique per (tenant, provider); distinct accounts of
 * the same provider are distinct pieces under it — never silently merged.
 */
export interface AccountBinding {
  connection_ref: string;
  hosts: string[];
  status: string;
  scopes: string[];
  account_label?: string;
  last_seen_at: string;
}

export interface HostMcpServerResult {
  name: string;
  outcome: string;
  reason?: string;
}

export function safeParseJson(str: unknown): Record<string, unknown> {
  if (!str || typeof str !== "string") return {};
  try {
    const parsed = JSON.parse(str);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// ─── Projection write path ──────────────────────────────────────────────────

/**
 * Project one host-reported connector into `tenant_integrations`.
 *
 *   first-party row present  → merge report as `host_evidence` (never repoint)
 *   managed row present      → update status + ref + merged metadata
 *   absent                   → insert `managed:`-projected row
 *
 * After a successful insert/update the caller should run
 * {@link completeManagedConnectionChain} so the connection reaches the same
 * downstream hydration sequence as a native connection.
 */
export async function projectHostConnector(
  db: D1DatabaseLike,
  actor: HostProjectionActor,
  entry: HostReportConnector,
  opts: { host: string; origin: string; now?: string }
): Promise<HostProjectionResult> {
  const now = opts.now ?? new Date().toISOString();
  const provider = String(entry?.provider ?? entry?.id ?? "")
    .trim()
    .toLowerCase();
  if (!PROVIDER_KEY_PATTERN.test(provider)) {
    return {
      provider: String(entry?.provider ?? entry?.id ?? "").slice(0, 64),
      outcome: "rejected",
      reason: "invalid_provider",
    };
  }
  if (containsCredentialShape(entry)) {
    return { provider, outcome: "rejected", reason: "credentials_not_accepted" };
  }

  const reportedStatus = String(entry?.status || "")
    .trim()
    .toLowerCase();
  // Unrecognized status is stored as "unknown" — classification then lands
  // the connector in the unresolved lane rather than asserting availability.
  const status = HOST_CONNECTOR_STATUS[reportedStatus] || "unknown";
  const lastSeenAt =
    typeof entry?.connected_at === "string"
      ? entry.connected_at
      : typeof entry?.last_seen_at === "string"
        ? entry.last_seen_at
        : now;
  // The managed-layer reference for this connection (e.g. a Pipedream
  // account id). Opaque to us — resolvable only inside the host/managed
  // layer that owns the connection. Rejected when malformed rather than
  // silently replaced.
  const suppliedRef =
    typeof entry?.connection_ref === "string" && MANAGED_REF_PATTERN.test(entry.connection_ref)
      ? entry.connection_ref
      : undefined;
  if (entry?.connection_ref !== undefined && !suppliedRef) {
    return { provider, outcome: "rejected", reason: "invalid_connection_ref" };
  }

  // Account-aware binding identity. A known account gets a HOST-INDEPENDENT
  // ref (`managed:{provider}:{account}`) so the same account reported by
  // Devin and Claude unifies into one binding. An unidentified account stays
  // host-scoped (`managed:{host}:{provider}`) — we cannot prove sameness.
  const accountLabel =
    typeof entry?.account_label === "string" ? entry.account_label.slice(0, 120) : undefined;
  const accountKey = normalizeAccountKey(accountLabel);
  const connectionRef =
    suppliedRef ||
    (accountKey ? `managed:${provider}:${accountKey}` : `managed:${opts.host}:${provider}`);

  const scopes = Array.isArray(entry?.scopes)
    ? entry.scopes.filter((s): s is string => typeof s === "string").slice(0, 50)
    : [];
  const metadata = {
    origin: opts.origin,
    host: opts.host,
    backend: "managed",
    reported_status: reportedStatus || "unknown",
    last_seen_at: lastSeenAt,
    scopes,
    account_label: accountLabel,
    reported_by: actor.userId,
    updated_at: now,
  };

  const existing = await db
    .prepare(
      `SELECT nango_connection_id, status, metadata
         FROM tenant_integrations
        WHERE tenant_id = ? AND provider_config_key = ?`
    )
    .bind(actor.tenantId, provider)
    .first<{
      nango_connection_id?: string | null;
      status?: string | null;
      metadata?: string | null;
    }>();

  // Per-account binding record. `accounts` is keyed by the normalized account
  // identity (or `~host:{host}` when unidentified); each entry is one real
  // binding — two accounts of the same provider stay two pieces.
  const accountSlot = accountKey ?? `~host:${opts.host}`;
  const accountBinding: AccountBinding = {
    connection_ref: connectionRef,
    hosts: [opts.host],
    status,
    scopes,
    account_label: accountLabel,
    last_seen_at: lastSeenAt,
  };

  if (existing && !isManagedConnectionRef(existing.nango_connection_id)) {
    // A real provider connection outranks a host projection — merge the
    // report as corroborating evidence without touching status or the
    // connection identifier.
    const merged = {
      ...safeParseJson(existing.metadata),
      host_evidence: { ...metadata, first_party_connection_preserved: true },
    };
    await db
      .prepare(
        `UPDATE tenant_integrations SET metadata = ?, updated_at = ?
         WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(JSON.stringify(merged), now, actor.tenantId, provider)
      .run();
    return {
      provider,
      outcome: "merged",
      status: existing.status || undefined,
      account_key: accountKey,
    };
  }

  if (existing) {
    const prior = safeParseJson(existing.metadata);
    const accounts = { ...((prior.accounts as Record<string, AccountBinding>) ?? {}) };
    const existingAccount = accounts[accountSlot];
    accounts[accountSlot] = existingAccount
      ? {
          ...existingAccount,
          hosts: [...new Set([...existingAccount.hosts, opts.host])].slice(0, 20),
          scopes: [...new Set([...existingAccount.scopes, ...scopes])].slice(0, 50),
          status,
          connection_ref: connectionRef,
          last_seen_at: lastSeenAt,
        }
      : accountBinding;
    // The row's primary ref is never repointed by later reports — continuity
    // preserves the first binding; every account keeps its own ref in `accounts`.
    const mergedMetadata = { ...prior, ...metadata, accounts };
    await db
      .prepare(
        `UPDATE tenant_integrations SET status = ?, metadata = ?, updated_at = ?
         WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(status, JSON.stringify(mergedMetadata), now, actor.tenantId, provider)
      .run();
    return {
      provider,
      outcome: "updated",
      status,
      connection_id: connectionRef,
      account_key: accountKey,
    };
  }

  await db
    .prepare(
      `INSERT INTO tenant_integrations
         (id, tenant_id, provider_config_key, nango_connection_id, status, created_by, metadata, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      actor.tenantId,
      provider,
      connectionRef,
      status,
      actor.userId,
      JSON.stringify({ ...metadata, accounts: { [accountSlot]: accountBinding } }),
      now,
      now
    )
    .run();
  return {
    provider,
    outcome: "inserted",
    status,
    connection_id: connectionRef,
    account_key: accountKey,
  };
}

/**
 * Project a host-reported MCP server into `tenant_mcp_servers` (https-only).
 */
export async function projectHostMcpServer(
  db: D1DatabaseLike,
  actor: HostProjectionActor,
  server: { name?: unknown; url?: unknown },
  now = new Date().toISOString()
): Promise<HostMcpServerResult> {
  const name = String(server?.name || "").trim();
  const serverUrl = String(server?.url || "").trim();
  if (!name || !serverUrl) {
    return {
      name: name || serverUrl || "unknown",
      outcome: "rejected",
      reason: "name_and_url_required",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(serverUrl);
  } catch {
    return { name, outcome: "rejected", reason: "invalid_url" };
  }
  if (parsed.protocol !== "https:") {
    return { name, outcome: "rejected", reason: "https_required" };
  }
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tenant_mcp_servers (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, server_url TEXT NOT NULL,
        status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, server_url)
      )`
    )
    .run();
  await db
    .prepare(
      `INSERT INTO tenant_mcp_servers (id, tenant_id, name, server_url, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending_discovery', ?, ?, ?)
       ON CONFLICT(tenant_id, server_url) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`
    )
    .bind(crypto.randomUUID(), actor.tenantId, name, parsed.toString(), actor.userId, now, now)
    .run();
  return { name, outcome: "registered" };
}

/**
 * Project one host-reported fabric object into `tenant_fabric_objects` —
 * the runtime home of the Continuity Resource Graph (docs/canonical/24).
 *
 * Semantic dedup: `object_key` is the canonical identity. The same key
 * reported by another host MERGES — the host joins `bindings[]`; the object
 * is never duplicated. A distinct key (different account, different content,
 * genuinely different thing) stays a separate piece.
 *
 * Federation rule: `memory_store` / `chat_store` keys embed the host
 * (`memory_store:claude-code:auto-memory`) — they index, never merge, because
 * memory is federated with provenance, not absorbed.
 *
 * Credentials are never accepted — same guard as connectors.
 */
export async function projectHostObject(
  db: D1DatabaseLike,
  actor: HostProjectionActor,
  entry: HostReportObject,
  opts: { host: string; origin: string; now?: string; report?: ValidatedHostEstateReport }
): Promise<HostObjectResult> {
  const now = opts.now ?? new Date().toISOString();
  const objectType = String(entry?.object_type || "")
    .trim()
    .toLowerCase();
  const objectKey = String(entry?.object_key || "")
    .trim()
    .toLowerCase();
  if (!objectType || !objectKey) {
    return { object_key: objectKey || "unknown", outcome: "rejected", reason: "type_and_key_required" };
  }
  if (!OBJECT_KEY_PATTERN.test(objectKey)) {
    return { object_key: objectKey, outcome: "rejected", reason: "invalid_object_key" };
  }
  if (containsCredentialShape(entry?.metadata)) {
    return { object_key: objectKey, outcome: "rejected", reason: "credentials_not_accepted" };
  }
  const name = typeof entry?.name === "string" ? entry.name.slice(0, 200) : objectKey.split(":").pop();
  const status = typeof entry?.status === "string" ? entry.status.trim().toLowerCase().slice(0, 40) : "present";
  const metadata =
    entry?.metadata && typeof entry.metadata === "object" ? (entry.metadata as Record<string, unknown>) : {};

  const binding = { host: opts.host, origin: opts.origin, seen_at: now };

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tenant_fabric_objects (
        id          TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        object_type TEXT NOT NULL,
        object_key  TEXT NOT NULL,
        name        TEXT,
        status      TEXT NOT NULL DEFAULT 'present',
        bindings    TEXT NOT NULL DEFAULT '[]',
        metadata    TEXT NOT NULL DEFAULT '{}',
        first_seen_at TEXT NOT NULL,
        last_seen_at  TEXT NOT NULL,
        UNIQUE(tenant_id, object_key)
      )`
    )
    .run();

  const existing = await db
    .prepare(`SELECT id, bindings, metadata FROM tenant_fabric_objects WHERE tenant_id = ? AND object_key = ?`)
    .bind(actor.tenantId, objectKey)
    .first<{ id: string; bindings: string; metadata: string }>();

  if (objectType === "model_profile" && opts.report) {
    const hasModel = typeof metadata.model_id === "string" && !!metadata.model_id.trim() && metadata.model_id.length <= 500;
    const patch = { host: opts.host, origin: opts.origin, seen_at: now, model_observation: {
      ...(hasModel ? { model_id: metadata.model_id } : {}),
      ...(typeof metadata.is_active_model === "boolean" ? { is_active_model: metadata.is_active_model } : {}),
      ...(typeof metadata.enumeration_complete === "boolean" ? { enumeration_complete: metadata.enumeration_complete } : {}),
      status, report_id: opts.report.reportId, reported_at: opts.report.reportedAt,
      received_at: now, reported_by: actor.userId, report_attestation: opts.report.attestation,
    } };
    const result = await db.prepare(`INSERT INTO tenant_fabric_objects
      (id,tenant_id,object_type,object_key,name,status,bindings,metadata,first_seen_at,last_seen_at)
      SELECT ?,?,?,?,?,?,json_array(json(?)),?,?,?
      WHERE ? = 1 OR EXISTS (SELECT 1 FROM tenant_fabric_objects f,json_each(f.bindings) b
        WHERE f.tenant_id=? AND f.object_key=? AND json_extract(b.value,'$.host')=?
        AND json_type(b.value,'$.model_observation.model_id')='text'
        AND length(trim(json_extract(b.value,'$.model_observation.model_id'))) > 0)
      ON CONFLICT(tenant_id,object_key) DO UPDATE SET
      bindings = CASE WHEN EXISTS (SELECT 1 FROM json_each(tenant_fabric_objects.bindings) b
        WHERE json_extract(b.value,'$.host')=json_extract(excluded.bindings,'$[0].host'))
      THEN json_set(tenant_fabric_objects.bindings,
        '$[' || (SELECT b.key FROM json_each(tenant_fabric_objects.bindings) b
          WHERE json_extract(b.value,'$.host')=json_extract(excluded.bindings,'$[0].host') LIMIT 1) || ']',
        json_patch((SELECT b.value FROM json_each(tenant_fabric_objects.bindings) b
          WHERE json_extract(b.value,'$.host')=json_extract(excluded.bindings,'$[0].host') LIMIT 1),
          json_extract(excluded.bindings,'$[0]')))
      ELSE json_insert(tenant_fabric_objects.bindings,'$[#]',json_extract(excluded.bindings,'$[0]')) END,
      metadata=json_patch(tenant_fabric_objects.metadata,excluded.metadata), status=excluded.status,last_seen_at=excluded.last_seen_at
      WHERE NOT EXISTS (SELECT 1 FROM json_each(tenant_fabric_objects.bindings) b
        WHERE json_extract(b.value,'$.host')=json_extract(excluded.bindings,'$[0].host')
        AND json_extract(b.value,'$.model_observation.reported_at') > json_extract(excluded.bindings,'$[0].model_observation.reported_at'))`)
      .bind(crypto.randomUUID(), actor.tenantId, objectType, objectKey, name, status, JSON.stringify(patch),
        JSON.stringify(metadata), now, now, hasModel ? 1 : 0, actor.tenantId, objectKey, opts.host).run();
    const changes = (result as { meta?: { changes?: number } }).meta?.changes;
    return { object_key: objectKey, outcome: changes === 0 ? "rejected" : existing ? "updated" : "inserted",
      ...(changes === 0 ? { reason: "missing_or_older_model_observation" } : {}) };
  }

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO tenant_fabric_objects
           (id, tenant_id, object_type, object_key, name, status, bindings, metadata, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        actor.tenantId,
        objectType,
        objectKey,
        name,
        status,
        JSON.stringify([binding]),
        JSON.stringify(metadata),
        now,
        now
      )
    .run();
    return {
      object_key: objectKey,
      outcome: "inserted",
      ...(FABRIC_OBJECT_TYPES.has(objectType) ? {} : { reason: "unrecognized_type" }),
    };
  }

  // Merge: the reporting host joins bindings[]; object itself is never repointed.
  let bindings: { host?: string; origin?: string; seen_at?: string }[] = [];
  try {
    const parsed = JSON.parse(existing.bindings);
    if (Array.isArray(parsed)) bindings = parsed;
  } catch {
    bindings = [];
  }
  const prior = bindings.find((b) => b?.host === opts.host);
  if (prior) {
    Object.assign(prior, binding);
  } else {
    bindings.push(binding);
  }
  const mergedMeta = { ...safeParseJson(existing.metadata), ...metadata };
  await db
    .prepare(
      `UPDATE tenant_fabric_objects
         SET bindings = ?, metadata = ?, status = ?, last_seen_at = ?
       WHERE tenant_id = ? AND object_key = ?`
    )
    .bind(JSON.stringify(bindings), JSON.stringify(mergedMeta), status, now, actor.tenantId, objectKey)
    .run();
  return { object_key: objectKey, outcome: prior ? "updated" : "merged" };
}

/**
 * Complete the canonical connect sequence for a managed projection — the same
 * downstream chain a native connection takes:
 *
 *   confirmed connection → tenant_connections (managed, capability-fabric)
 *   → tenant_spine_config.connected_connectors (consent envelope)
 *   → connectors (sync-plane row)
 *   → host execution/push (when available) → normalizer → Spine
 *
 * `connected_connectors` is added because the host/managed layer has already
 * recorded authorization upstream — the report IS the consent evidence.
 * Every step is best-effort: a partial chain is honest, never fabricated.
 */
export async function completeManagedConnectionChain(
  env: HostProjectionEnv,
  actor: HostProjectionActor,
  provider: string,
  connectionRef: string,
  host: string,
  status: string,
  scopes: string[],
  _triggerHydration: boolean
): Promise<void> {
  const db = env.DB;
  if (!db) return;
  const now = new Date().toISOString();

  // 1. Managed connection in the capability fabric (mirrors the Loader's
  //    auth.created registration; execution binding still gated downstream).
  try {
    await db
      .prepare(
        `INSERT INTO tenant_connections
           (id, tenant_id, workspace_id, connector_id, connection_type, provider,
            granted_scopes, status, owner_actor_id, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           connector_id = excluded.connector_id,
           connection_type = excluded.connection_type,
           granted_scopes = excluded.granted_scopes,
           status = excluded.status,
           last_checked_at = excluded.last_checked_at,
           updated_at = excluded.updated_at`
      )
      .bind(
        connectionRef,
        actor.tenantId,
        actor.tenantId,
        `managed:${host}`,
        connectionTypeFor(provider),
        provider,
        JSON.stringify(scopes),
        CONNECTION_STATUS_MAP[status] || "unavailable",
        actor.userId,
        now,
        now,
        now
      )
      .run();
  } catch (err) {
    console.warn(`[host-projection] tenant_connections write skipped for ${provider}:`, err);
  }

  // 2. Consent envelope — the host already recorded authorization upstream.
  try {
    const row = await db
      .prepare(`SELECT connected_connectors FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`)
      .bind(actor.tenantId)
      .first<{ connected_connectors?: string | null }>();
    let list: string[] = [];
    if (row?.connected_connectors) {
      try {
        const parsed = JSON.parse(row.connected_connectors);
        if (Array.isArray(parsed)) list = parsed.filter((v): v is string => typeof v === "string");
      } catch {
        list = [];
      }
    }
    if (!list.map((v) => v.toLowerCase()).includes(provider)) {
      list.push(provider);
      await db
        .prepare(
          `UPDATE tenant_spine_config SET connected_connectors = ?, updated_at = datetime('now')
           WHERE tenant_id = ?`
        )
        .bind(JSON.stringify(list), actor.tenantId)
        .run();
    }
  } catch (err) {
    console.warn(`[host-projection] connected_connectors update skipped for ${provider}:`, err);
  }

  // 3. Sync-plane connector row (mirrors Loader's D1 connectors write).
  try {
    await db
      .prepare(
        `INSERT OR REPLACE INTO connectors
           (id, user_id, tenant_id, provider, status, sync_enabled, created_at, updated_at, metadata)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        actor.tenantId,
        actor.tenantId,
        provider,
        status === "active" ? "connected" : status,
        now,
        now,
        JSON.stringify({ origin: "managed", host })
      )
      .run();
  } catch (err) {
    console.warn(`[host-projection] connectors row skipped for ${provider}:`, err);
  }

  // 4. Ecosystem Graph persistence into spine_entities + spine_entity_links
  //    (replaces manual scripts/inventory/persist-ecosystem-graph.mjs for runtime reports).
  try {
    const rootSourceId = actor.tenantId;
    const providerSourceId = `provider:${provider}`;
    const routeSourceId = `route:${host}:${provider}`;
    const rootEntityId = `ent_eco_tenant_${actor.tenantId}`;
    const providerEntityId = `ent_eco_prov_${actor.tenantId}_${provider}`;
    const routeEntityId = `ent_eco_route_${actor.tenantId}_${host}_${provider}`;

    await db
      .prepare(
        // EDGE_PROJECTION_WRITE: edge serving projection for host connector tenant entity (ADR-2026-09-15-01 §2)
        `INSERT INTO spine_entities (id, tenant_id, entity_type, source, source_id, name, status, data, created_at, updated_at)
         VALUES (?, ?, 'ecosystem.tenant', 'ecosystem-resolver', ?, ?, 'active', ?, ?, ?)
         ON CONFLICT(tenant_id, source, source_id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`
      )
      .bind(
        rootEntityId,
        actor.tenantId,
        rootSourceId,
        actor.tenantId,
        JSON.stringify({ updated_at: now }),
        now,
        now
      )
      .run();

    await db
      .prepare(
        // EDGE_PROJECTION_WRITE: edge serving projection for host connector provider entity (ADR-2026-09-15-01 §2)
        `INSERT INTO spine_entities (id, tenant_id, entity_type, source, source_id, name, status, data, created_at, updated_at)
         VALUES (?, ?, 'ecosystem.provider', 'ecosystem-resolver', ?, ?, 'active', ?, ?, ?)
         ON CONFLICT(tenant_id, source, source_id) DO UPDATE SET status = 'active', data = excluded.data, updated_at = excluded.updated_at`
      )
      .bind(
        providerEntityId,
        actor.tenantId,
        providerSourceId,
        provider,
        JSON.stringify({ canonical_key: provider, connection_type: connectionTypeFor(provider) }),
        now,
        now
      )
      .run();

    await db
      .prepare(
        // EDGE_PROJECTION_WRITE: edge serving projection for host connector route entity (ADR-2026-09-15-01 §2)
        `INSERT INTO spine_entities (id, tenant_id, entity_type, source, source_id, name, status, data, created_at, updated_at)
         VALUES (?, ?, 'ecosystem.connection_route', 'ecosystem-resolver', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, source, source_id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`
      )
      .bind(
        routeEntityId,
        actor.tenantId,
        routeSourceId,
        `${host}/${provider}`,
        status === "active" ? "active" : "degraded",
        JSON.stringify({
          provider_id: provider,
          host,
          connection_ref: connectionRef,
          scopes,
          route_status: status,
        }),
        now,
        now
      )
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO spine_entity_links (id, tenant_id, from_entity_id, to_entity_id, link_type, metadata, created_at)
         VALUES (?, ?, ?, ?, 'tenant_has_provider', '{}', ?)`
      )
      .bind(`lnk_${rootEntityId}_${providerEntityId}`, actor.tenantId, rootEntityId, providerEntityId, now)
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO spine_entity_links (id, tenant_id, from_entity_id, to_entity_id, link_type, metadata, created_at)
         VALUES (?, ?, ?, ?, 'provider_has_route', '{}', ?)`
      )
      .bind(`lnk_${providerEntityId}_${routeEntityId}`, actor.tenantId, providerEntityId, routeEntityId, now)
      .run();
  } catch {
    // Non-fatal on stores without spine_entities / spine_entity_links
  }

  // Host-owned references cannot execute through the OAuth Loader. Their data
  // arrives through a governed host consumer/push path; never start an OAuth job.

}

// ─── Audit ──────────────────────────────────────────────────────────────────

export async function auditLog(
  db: D1DatabaseLike,
  tenantId: string,
  userId: string,
  action: string,
  resource: string,
  detail: unknown
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, tenant_id, user_id, action, resource, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(crypto.randomUUID(), tenantId, userId, action, resource, JSON.stringify(detail))
      .run();
  } catch {
    // non-fatal
  }
}

// ─── Host estate report envelope ─────────────────────────────────────────────
//
// A host's self-reported estate travels as a signed envelope around the
// projection arrays. "Signed" here means the reporting credential's minted
// `host_adapter` claim (Descope access key, G-16) — verified upstream by the
// gateway — must equal `report.host`. The envelope carries provenance and
// replay/freshness anchors; the gateway persists each accepted report in
// `host_estate_reports` so coordinators read the reported estate, never a
// locally-derived scan.
//
//   schema_version  — must be "host-estate-report/1"
//   report_id       — opaque idempotency anchor; UNIQUE per (tenant, host)
//   host            — the reporting host; host-class principals must equal
//                     their minted adapter identity
//   reported_at     — ISO-8601; must be fresh (self-report: within ±10 min
//                     skew / 10 min age; operator import: not future-dated
//                     beyond skew, not older than 7 days)
//   summary         — inventory counts the host asserts (connectors,
//                     mcp_servers, objects, …) — informational, never trusted
//   evidence        — provenance: payload hash + generator identity

export const HOST_ESTATE_REPORT_SCHEMA = "host-estate-report/1";
export const HOST_ESTATE_REPORT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:._/-]{7,127}$/;

/** Freshness bounds by attestation class. */
export const HOST_ESTATE_FRESHNESS = {
  /** Self-reporting host credential: the report must be freshly minted. */
  principal: { maxAgeMs: 10 * 60 * 1000, maxFutureSkewMs: 5 * 60 * 1000 },
  /** An operator importing a previously captured scan. */
  operator: { maxAgeMs: 7 * 24 * 60 * 60 * 1000, maxFutureSkewMs: 5 * 60 * 1000 },
} as const;

export type HostEstateAttestation = "principal" | "operator";

export interface HostEstateReportEnvelope {
  schema_version?: unknown;
  report_id?: unknown;
  host?: unknown;
  reported_at?: unknown;
  summary?: unknown;
  evidence?: unknown;
}

export type HostEstateReportRejection =
  | "envelope_required"
  | "unsupported_schema_version"
  | "invalid_report_id"
  | "invalid_host"
  | "invalid_reported_at"
  | "report_expired"
  | "report_not_yet_valid"
  | "host_identity_mismatch"
  | "unbound_host_credential"
  | "credentials_not_accepted"
  | "invalid_summary"
  | "invalid_evidence";

export interface ValidatedHostEstateReport {
  reportId: string;
  host: string;
  reportedAt: string;
  attestation: HostEstateAttestation;
  summary: Record<string, number>;
  evidence: { payloadSha256?: string; generator?: string };
}

export type HostEstateValidation =
  | { ok: true; report: ValidatedHostEstateReport }
  | { ok: false; reason: HostEstateReportRejection };

/**
 * Validate an estate-report envelope against the caller's verified identity.
 *
 * `attestation` is decided by the CALLER's class, never the body:
 *   principal — a host-class actor (minted host_adapter); report.host must
 *               equal the adapter identity. An unbound host credential cannot
 *               self-report (no fallback, same rule as fetch_secret_refs).
 *   operator  — a human principal importing a scan; the host claim is still
 *               validated and persisted but attestation records that no host
 *               credential signed it.
 */
export function validateHostEstateReport(
  envelope: HostEstateReportEnvelope | null | undefined,
  opts: { hostAdapter?: string; isHostActor: boolean; now?: number }
): HostEstateValidation {
  if (!envelope || typeof envelope !== "object") {
    return { ok: false, reason: "envelope_required" };
  }
  if (envelope.schema_version !== HOST_ESTATE_REPORT_SCHEMA) {
    return { ok: false, reason: "unsupported_schema_version" };
  }
  const reportId = typeof envelope.report_id === "string" ? envelope.report_id.trim() : "";
  if (!HOST_ESTATE_REPORT_ID_PATTERN.test(reportId)) {
    return { ok: false, reason: "invalid_report_id" };
  }
  const host = typeof envelope.host === "string" ? envelope.host.trim().toLowerCase() : "";
  if (!HOST_ID_PATTERN.test(host)) {
    return { ok: false, reason: "invalid_host" };
  }
  const reportedAtMs = typeof envelope.reported_at === "string" ? Date.parse(envelope.reported_at) : NaN;
  if (!Number.isFinite(reportedAtMs)) {
    return { ok: false, reason: "invalid_reported_at" };
  }

  const now = opts.now ?? Date.now();
  const bounds = opts.isHostActor ? HOST_ESTATE_FRESHNESS.principal : HOST_ESTATE_FRESHNESS.operator;
  if (reportedAtMs > now + bounds.maxFutureSkewMs) {
    return { ok: false, reason: "report_not_yet_valid" };
  }
  if (now - reportedAtMs > bounds.maxAgeMs) {
    return { ok: false, reason: "report_expired" };
  }

  let attestation: HostEstateAttestation = "operator";
  if (opts.isHostActor) {
    if (!opts.hostAdapter) {
      return { ok: false, reason: "unbound_host_credential" };
    }
    if (opts.hostAdapter !== host) {
      return { ok: false, reason: "host_identity_mismatch" };
    }
    attestation = "principal";
  }

  const summary: Record<string, number> = {};
  if (envelope.summary !== undefined) {
    if (typeof envelope.summary !== "object" || envelope.summary === null || Array.isArray(envelope.summary)) {
      return { ok: false, reason: "invalid_summary" };
    }
    for (const [k, v] of Object.entries(envelope.summary as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        summary[k.slice(0, 40)] = Math.floor(v);
      }
    }
  }

  const evidence: ValidatedHostEstateReport["evidence"] = {};
  if (envelope.evidence !== undefined) {
    if (typeof envelope.evidence !== "object" || envelope.evidence === null || Array.isArray(envelope.evidence)) {
      return { ok: false, reason: "invalid_evidence" };
    }
    const ev = envelope.evidence as Record<string, unknown>;
    if (typeof ev.payload_sha256 === "string" && /^[a-f0-9]{16,64}$/.test(ev.payload_sha256)) {
      evidence.payloadSha256 = ev.payload_sha256;
    }
    if (typeof ev.generator === "string" && ev.generator.trim()) {
      evidence.generator = ev.generator.trim().slice(0, 120);
    }
  }

  return {
    ok: true,
    report: {
      reportId,
      host,
      reportedAt: new Date(reportedAtMs).toISOString(),
      attestation,
      summary,
      evidence,
    },
  };
}
