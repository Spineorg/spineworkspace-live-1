/**
 * Unified connection registry (read model, phase 1).
 *
 * Presents every connection class under one identity with an explicit
 * ownership mode, subject and broker. It reads the existing owners' tables and
 * changes nothing; authorization does not route through it yet (phase 2).
 *
 * Visibility: a user-subject connection is visible only to its own user;
 * organization-subject connections are visible within their workspace.
 * Server URLs, broker connection ids and credentials are never returned.
 */
import type {
  ConnectionBroker,
  ConnectionRegistryResponse,
  ConnectionSource,
  ConnectionRegistryStatus,
  SpineConnection,
} from "@spineworkspace/contracts";

import { revocationEvidence, type RevocationRow } from "./connection-revocation";

export interface ConnectionRegistryScope {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
}

type Database = Pick<D1Database, "prepare">;

type InstallationRow = {
  id: string; tenant_id: string; workspace_id: string; provider_key: string; connector_uid: string;
  installation_id: string; bound_by_actor_id: string; enabled: number; version: number;
  last_run_status: string; last_completed_at: string | null; updated_at: string;
};
type IntentRow = {
  id: string; tenant_id: string; workspace_id: string; owner_actor_id: string; provider_key: string;
  configuration_version: string; enabled: number; version: number; updated_at: string;
};
type TenantConnectionRow = {
  id: string; tenant_id: string; workspace_id: string; connector_id: string; connection_type: string;
  provider: string; granted_scopes: string | null; status: string; owner_actor_id: string | null;
  authorization_status: string | null; last_checked_at: string | null; updated_at: string;
};
type McpRow = {
  server_id: string; tenant_id: string; workspace_id: string; state: string; revision: number;
  reviewed_at: string | null; updated_at: string; name: string; created_by: string;
};

const SOURCES: readonly ConnectionSource[] = ["organization_installation", "managed_intent", "tenant_connection", "mcp_server"];

function scopes(value: string | null): string[] | null {
  try {
    const parsed: unknown = JSON.parse(value ?? "");
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? [...new Set(parsed)].sort() : null;
  } catch {
    return null;
  }
}

/** Which broker holds a per-user intent's credential, from its configuration version. */
export function intentBroker(providerKey: string, configurationVersion: string): Exclude<ConnectionBroker, "host"> {
  if (providerKey.startsWith("composio:") || configurationVersion.startsWith("composio-personal-v1:")) return "composio";
  if (providerKey.startsWith("nango:") || configurationVersion.includes("nango")) return "nango";
  if (configurationVersion === "notion-mcp-v1") return "vercel_connect";
  return "legacy";
}

function installationConnection(row: InstallationRow): SpineConnection {
  const status: ConnectionRegistryStatus = row.enabled !== 1 ? "disabled"
    : row.last_run_status === "failed" ? "degraded"
      : row.last_completed_at ? "active" : "pending";
  return {
    id: `organization_installation:${row.id}`, source: "organization_installation",
    tenantId: row.tenant_id, workspaceId: row.workspace_id,
    ownershipMode: "platform_managed", subject: "organization", broker: "vercel_connect",
    providerKey: row.provider_key, actorId: row.bound_by_actor_id, grantedScopes: null,
    credentialReference: { broker: "vercel_connect", reference: row.connector_uid, installationId: row.installation_id },
    delegationReference: null, status,
    verification: row.last_completed_at ? "readback" : "none", lastVerifiedAt: row.last_completed_at,
    version: row.version, updatedAt: row.updated_at,
  };
}

function intentConnection(row: IntentRow): SpineConnection {
  const broker = intentBroker(row.provider_key, row.configuration_version);
  return {
    id: `managed_intent:${row.id}`, source: "managed_intent",
    tenantId: row.tenant_id, workspaceId: row.workspace_id,
    ownershipMode: "platform_managed", subject: "user", broker,
    providerKey: row.provider_key, actorId: row.owner_actor_id, grantedScopes: null,
    credentialReference: broker === "legacy" ? null : { broker, reference: row.configuration_version },
    delegationReference: null,
    // Spine stores no proof of a per-user grant; it is verified live at use.
    status: row.enabled === 1 ? "pending" : "disabled",
    verification: row.enabled === 1 ? "runtime" : "none", lastVerifiedAt: null,
    version: row.version, updatedAt: row.updated_at,
  };
}

function tenantConnectionStatus(row: TenantConnectionRow): ConnectionRegistryStatus {
  if (row.status === "revoked" || row.authorization_status === "revoked") return "revoked";
  if ((row.authorization_status ?? "pending") !== "active") return "pending";
  return row.status === "healthy" ? "active" : "degraded";
}

function tenantConnection(row: TenantConnectionRow): SpineConnection {
  const host = row.connector_id.startsWith("host:");
  const legacyShared = /^nango:[^:]+:/.test(row.id);
  const broker: ConnectionBroker = host ? "host" : legacyShared ? "nango" : "legacy";
  return {
    id: `tenant_connection:${row.id}`, source: "tenant_connection",
    tenantId: row.tenant_id, workspaceId: row.workspace_id,
    ownershipMode: host ? "host_managed" : "platform_managed",
    subject: row.owner_actor_id && !legacyShared ? "user" : "organization",
    broker, providerKey: row.provider, actorId: row.owner_actor_id, grantedScopes: scopes(row.granted_scopes),
    credentialReference: host ? null : { broker: broker === "nango" ? "nango" : "legacy", reference: row.connector_id },
    delegationReference: host ? row.connector_id : null,
    status: tenantConnectionStatus(row),
    verification: row.last_checked_at ? "readback" : "none", lastVerifiedAt: row.last_checked_at,
    version: null, updatedAt: row.updated_at,
  };
}

function mcpConnection(row: McpRow): SpineConnection {
  const status: ConnectionRegistryStatus = row.state === "active" ? "active"
    : row.state === "paused" ? "disabled"
      : row.state === "revoked" ? "revoked"
        : row.state === "failed" ? "degraded" : "pending";
  return {
    id: `mcp_server:${row.server_id}`, source: "mcp_server",
    tenantId: row.tenant_id, workspaceId: row.workspace_id,
    ownershipMode: "host_managed", subject: "organization", broker: "host",
    providerKey: `mcp:${row.name}`, actorId: row.created_by, grantedScopes: null,
    credentialReference: null, delegationReference: row.server_id, status,
    verification: row.reviewed_at ? "readback" : "none", lastVerifiedAt: row.reviewed_at,
    version: row.revision, updatedAt: row.updated_at,
  };
}

async function read<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

export async function listConnections(db: Database, scope: ConnectionRegistryScope): Promise<ConnectionRegistryResponse> {
  const workspace = [scope.tenantId, scope.workspaceId];
  const sources = Object.fromEntries(SOURCES.map((source) => [source, "available"])) as Record<ConnectionSource, "available" | "unavailable">;
  const connections: SpineConnection[] = [];

  const installations = await read(() => db.prepare(`SELECT * FROM organization_installations
      WHERE tenant_id = ? AND workspace_id = ?`).bind(...workspace).all<InstallationRow>());
  if (installations) connections.push(...(installations.results ?? []).map(installationConnection));
  else sources.organization_installation = "unavailable";

  const intents = await read(() => db.prepare(`SELECT * FROM managed_connection_intents
      WHERE tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?`).bind(...workspace, scope.actorId).all<IntentRow>());
  const ownIntents = (intents?.results ?? []).map(intentConnection);
  if (!intents) sources.managed_intent = "unavailable";
  // Durable revocation evidence (connection-revocation-evidence v1), only for the intent version
  // it describes. If it cannot be read, nothing is attached: consumers show "not reported".
  if (ownIntents.length) {
    const revocations = await read(() => db.prepare(`SELECT r.* FROM managed_connection_revocations r
        JOIN managed_connection_intents i ON i.id = r.intent_id AND i.version = r.intent_version
          AND i.tenant_id = r.tenant_id AND i.workspace_id = r.workspace_id AND i.owner_actor_id = r.owner_actor_id
        WHERE i.tenant_id = ? AND i.workspace_id = ? AND i.owner_actor_id = ?
        ORDER BY r.started_at DESC, r.id DESC`).bind(...workspace, scope.actorId).all<RevocationRow>());
    for (const [index, intent] of ownIntents.entries()) {
      // The two reads are separate: a removal that starts between them moves the intent version,
      // so evidence attaches only when it describes the exact version this row was read at.
      const row = (revocations?.results ?? []).find(
        (item) => `managed_intent:${item.intent_id}` === intent.id && item.intent_version === intent.version
      );
      const evidence = row ? revocationEvidence(row, "gateway_revocation_record") : null;
      if (evidence) ownIntents[index] = { ...intent, revocation: evidence };
    }
  }

  const tenantRows = await read(() => db.prepare(`SELECT id, tenant_id, workspace_id, connector_id, connection_type, provider,
        granted_scopes, status, owner_actor_id, authorization_status, last_checked_at, updated_at
      FROM tenant_connections WHERE tenant_id = ? AND workspace_id = ?
        AND (owner_actor_id IS NULL OR owner_actor_id = ? OR id LIKE 'nango:%')`)
    .bind(...workspace, scope.actorId).all<TenantConnectionRow>());
  if (!tenantRows) sources.tenant_connection = "unavailable";
  for (const row of tenantRows?.results ?? []) {
    // A personal HubSpot company grant is verification evidence for its
    // owner's HubSpot intent, not a second connection.
    const personalGrant = row.connection_type === "hubspot" && row.owner_actor_id === scope.actorId;
    const intentIndex = personalGrant ? ownIntents.findIndex((item) => item.providerKey === "hubspot" && item.status !== "disabled") : -1;
    if (personalGrant && intentIndex >= 0) {
      const intent = ownIntents[intentIndex];
      const evidence = tenantConnection(row);
      if (evidence.status === "active" && (!intent.lastVerifiedAt || (evidence.lastVerifiedAt ?? "") > intent.lastVerifiedAt)) {
        ownIntents[intentIndex] = {
          ...intent, status: "active", verification: "readback", lastVerifiedAt: evidence.lastVerifiedAt,
          grantedScopes: [...new Set([...(intent.grantedScopes ?? []), ...(evidence.grantedScopes ?? [])])].sort(),
        };
      }
      continue;
    }
    connections.push(tenantConnection(row));
  }
  connections.push(...ownIntents);

  const servers = await read(() => db.prepare(`SELECT i.server_id, i.tenant_id, i.workspace_id, i.state, i.revision,
        i.reviewed_at, i.updated_at, s.name, s.created_by
      FROM workspace_mcp_inventory i JOIN tenant_mcp_servers s ON s.id = i.server_id AND s.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.workspace_id = ?`).bind(...workspace).all<McpRow>());
  if (servers) connections.push(...(servers.results ?? []).map(mcpConnection));
  else sources.mcp_server = "unavailable";

  connections.sort((a, b) => a.source.localeCompare(b.source) || a.providerKey.localeCompare(b.providerKey) || a.id.localeCompare(b.id));
  return { connections, sources };
}

export async function routeConnectionRegistry(request: Request, db: Database | undefined, scope: ConnectionRegistryScope): Promise<Response> {
  const headers = { "cache-control": "private, no-store" };
  if (request.method !== "GET") return Response.json({ error: "method_not_allowed" }, { status: 405, headers });
  if (!db) return Response.json({ error: "connection_registry_unavailable" }, { status: 503, headers });
  return Response.json(await listConnections(db, scope), { headers });
}
