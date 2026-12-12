/**
 * Connection Token Persistence Layer
 *
 * When an MCP, tool, or plugin is installed and authorized via OAuth,
 * the token/exchange key is persisted so connections remain persistent
 * across sessions and hosts.
 *
 * Storage: Infisical vault (iw-providers) for secrets, D1 for metadata.
 *
 * Lifecycle:
 *   Install MCP → OAuth flow → get token → persist to Infisical + D1
 *   Next session → read persisted token → reconnect automatically
 *   Token expired → refresh using stored refresh_token
 *   Token revoked → mark connection as revoked, require re-auth
 */

import type { D1Database } from "@cloudflare/workers-types";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface PersistedConnection {
  /** Unique connection ID */
  id: string;
  /** Tenant this connection belongs to */
  tenantId: string;
  /** Provider/server identifier (e.g., "github", "salesforce", "descope") */
  provider: string;
  /** Connection type */
  type: "mcp" | "tool" | "plugin" | "host";
  /** Current status */
  status: "active" | "expired" | "revoked" | "pending_refresh";
  /** Infisical secret path where the token is stored */
  secretPath: string;
  /** Infisical secret name */
  secretName: string;
  /** Token metadata (not the secret itself) */
  metadata: {
    tokenType: "access_token" | "api_key" | "oauth_exchange";
    expiresAt?: string;
    scopes?: string[];
    connectedAt: string;
    lastRefreshedAt?: string;
    lastUsedAt?: string;
  };
  /** Which hosts can use this connection */
  authorizedHosts: string[];
  /** Which capabilities this connection enables */
  capabilities: string[];
}

export interface PersistTokenInput {
  tenantId: string;
  provider: string;
  type: "mcp" | "tool" | "plugin" | "host";
  token: string;
  refreshToken?: string;
  tokenType: "access_token" | "api_key" | "oauth_exchange";
  expiresAt?: string;
  scopes?: string[];
  authorizedHosts: string[];
  capabilities: string[];
}

// ─── D1 Schema ──────────────────────────────────────────────────────────────

export const CONNECTION_TOKENS_DDL = `
CREATE TABLE IF NOT EXISTS connection_tokens (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  provider        TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('mcp', 'tool', 'plugin', 'host')),
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'expired', 'revoked', 'pending_refresh')),
  secret_path     TEXT NOT NULL,
  secret_name     TEXT NOT NULL,
  metadata        TEXT NOT NULL DEFAULT '{}',
  authorized_hosts TEXT NOT NULL DEFAULT '[]',
  capabilities    TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, provider, type)
);

CREATE INDEX IF NOT EXISTS idx_connection_tokens_tenant
  ON connection_tokens(tenant_id);
CREATE INDEX IF NOT EXISTS idx_connection_tokens_provider
  ON connection_tokens(provider);
CREATE INDEX IF NOT EXISTS idx_connection_tokens_status
  ON connection_tokens(status);
`;

// ─── Persistence Operations ─────────────────────────────────────────────────

/**
 * Persist a connection token.
 *
 * The actual secret value goes to Infisical at the specified path/name.
 * D1 stores the metadata, status, and references.
 */
export async function persistConnectionToken(
  db: D1Database,
  input: PersistTokenInput
): Promise<PersistedConnection> {
  const id = `${input.tenantId}:${input.provider}:${input.type}`;
  const secretPath = `/connections/${input.tenantId}/${input.provider}`;
  const secretName = `${input.type}_TOKEN`.toUpperCase();

  const metadata = {
    tokenType: input.tokenType,
    expiresAt: input.expiresAt,
    scopes: input.scopes,
    connectedAt: new Date().toISOString(),
  };

  // Upsert into D1
  await db
    .prepare(
      `INSERT INTO connection_tokens (id, tenant_id, provider, type, status, secret_path, secret_name, metadata, authorized_hosts, capabilities, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(tenant_id, provider, type) DO UPDATE SET
         status = 'active',
         secret_path = excluded.secret_path,
         secret_name = excluded.secret_name,
         metadata = excluded.metadata,
         authorized_hosts = excluded.authorized_hosts,
         capabilities = excluded.capabilities,
         updated_at = datetime('now')`
    )
    .bind(
      id,
      input.tenantId,
      input.provider,
      input.type,
      secretPath,
      secretName,
      JSON.stringify(metadata),
      JSON.stringify(input.authorizedHosts),
      JSON.stringify(input.capabilities)
    )
    .run();

  // Note: The actual secret value (input.token) should be stored
  // in Infisical at secretPath/secretName via the Infisical MCP.
  // This function stores the metadata reference in D1.

  return {
    id,
    tenantId: input.tenantId,
    provider: input.provider,
    type: input.type,
    status: "active",
    secretPath,
    secretName,
    metadata,
    authorizedHosts: input.authorizedHosts,
    capabilities: input.capabilities,
  };
}

/**
 * Get a persisted connection token reference.
 */
export async function getConnectionToken(
  db: D1Database,
  tenantId: string,
  provider: string,
  type: string
): Promise<PersistedConnection | null> {
  const id = `${tenantId}:${provider}:${type}`;
  const row = await db
    .prepare("SELECT * FROM connection_tokens WHERE id = ?")
    .bind(id)
    .first();

  if (!row) return null;

  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    provider: row.provider as string,
    type: row.type as PersistedConnection["type"],
    status: row.status as PersistedConnection["status"],
    secretPath: row.secret_path as string,
    secretName: row.secret_name as string,
    metadata: JSON.parse(row.metadata as string),
    authorizedHosts: JSON.parse(row.authorized_hosts as string),
    capabilities: JSON.parse(row.capabilities as string),
  };
}

/**
 * List all active connections for a tenant.
 */
export async function listConnectionTokens(
  db: D1Database,
  tenantId: string
): Promise<PersistedConnection[]> {
  const { results } = await db
    .prepare("SELECT * FROM connection_tokens WHERE tenant_id = ? ORDER BY provider")
    .bind(tenantId)
    .all();

  return (results ?? []).map((row) => ({
    id: row.id as string,
    tenantId: row.tenant_id as string,
    provider: row.provider as string,
    type: row.type as PersistedConnection["type"],
    status: row.status as PersistedConnection["status"],
    secretPath: row.secret_path as string,
    secretName: row.secret_name as string,
    metadata: JSON.parse(row.metadata as string),
    authorizedHosts: JSON.parse(row.authorized_hosts as string),
    capabilities: JSON.parse(row.capabilities as string),
  }));
}

/**
 * Mark a connection as needing refresh.
 */
export async function markConnectionForRefresh(
  db: D1Database,
  tenantId: string,
  provider: string,
  type: string
): Promise<void> {
  const id = `${tenantId}:${provider}:${type}`;
  await db
    .prepare(
      "UPDATE connection_tokens SET status = 'pending_refresh', updated_at = datetime('now') WHERE id = ?"
    )
    .bind(id)
    .run();
}

/**
 * Revoke a connection.
 */
export async function revokeConnectionToken(
  db: D1Database,
  tenantId: string,
  provider: string,
  type: string
): Promise<void> {
  const id = `${tenantId}:${provider}:${type}`;
  await db
    .prepare(
      "UPDATE connection_tokens SET status = 'revoked', updated_at = datetime('now') WHERE id = ?"
    )
    .bind(id)
    .run();
}

/**
 * Get the Infisical secret path for a connection token.
 * The caller should use this path to read/write the actual secret value.
 */
export function getSecretPath(tenantId: string, provider: string, type: string): {
  path: string;
  name: string;
} {
  return {
    path: `/connections/${tenantId}/${provider}`,
    name: `${type}_TOKEN`.toUpperCase(),
  };
}
