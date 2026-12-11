import type {
  ConnectionBinding,
  ConnectionBindingAuthorizationStatus,
  ConnectionBindingHealth,
  ConnectionBindingLookup,
  CapabilityTransport,
} from "@spineworkspace/capability";

export type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

interface ConnectionBindingRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  workspace_id: string;
  host: string;
  provider: string | null;
  transport: CapabilityTransport;
  authorization_status: ConnectionBindingAuthorizationStatus;
  granted_scopes: unknown;
  discovered_at: unknown;
  expires_at: unknown;
  capability_version: string;
  health: ConnectionBindingHealth;
  policy_refs: unknown;
}

/**
 * Canonical Neon persistence for the federated ConnectionBinding lifecycle.
 *
 * Pipeline owns this store because Pipeline is the only canonical Spine writer.
 * It stores non-secret binding/authorization/health metadata only: provider
 * tokens, credentials and sessions never cross this boundary.
 */
export class ConnectionBindingCanonicalStore implements ConnectionBindingLookup {
  constructor(private readonly sql: NeonSqlFunction) {}

  async upsert(binding: ConnectionBinding): Promise<void> {
    await this.sql`
      INSERT INTO spine.connection_binding (
        id, tenant_id, workspace_id, host, provider, transport,
        authorization_status, granted_scopes, discovered_at, expires_at,
        capability_version, health, policy_refs, created_at, updated_at
      ) VALUES (
        ${binding.id}, ${binding.tenantId}, ${binding.workspaceId}, ${binding.host},
        ${binding.provider ?? null}, ${binding.transport}, ${binding.authorizationStatus},
        ${[...binding.grantedScopes]}, ${binding.discoveredAt}, ${binding.expiresAt ?? null},
        ${binding.capabilityVersion}, ${binding.health}, ${[...binding.policyRefs]},
        now(), now()
      )
      ON CONFLICT (id) DO UPDATE SET
        tenant_id = EXCLUDED.tenant_id,
        workspace_id = EXCLUDED.workspace_id,
        host = EXCLUDED.host,
        provider = EXCLUDED.provider,
        transport = EXCLUDED.transport,
        authorization_status = EXCLUDED.authorization_status,
        granted_scopes = EXCLUDED.granted_scopes,
        discovered_at = EXCLUDED.discovered_at,
        expires_at = EXCLUDED.expires_at,
        capability_version = EXCLUDED.capability_version,
        health = EXCLUDED.health,
        policy_refs = EXCLUDED.policy_refs,
        updated_at = now()
    `;
  }

  async listBindings(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId?: string;
  }): Promise<readonly ConnectionBinding[]> {
    // Capability membership is defined by platform.capability_routes, not copied
    // onto ConnectionBinding. The Host source provider intersects bindings with
    // route descriptors after this tenant/workspace-scoped canonical read.
    const rows = (await this.sql`
      SELECT id, tenant_id, workspace_id, host, provider, transport,
             authorization_status, granted_scopes, discovered_at, expires_at,
             capability_version, health, policy_refs
        FROM spine.connection_binding
       WHERE tenant_id = ${query.tenantId}
         AND workspace_id = ${query.workspaceId}
       ORDER BY id
    `) as ConnectionBindingRow[];

    return rows.map(toConnectionBinding);
  }

  async get(
    tenantId: string,
    workspaceId: string,
    bindingId: string
  ): Promise<ConnectionBinding | undefined> {
    const rows = (await this.sql`
      SELECT id, tenant_id, workspace_id, host, provider, transport,
             authorization_status, granted_scopes, discovered_at, expires_at,
             capability_version, health, policy_refs
        FROM spine.connection_binding
       WHERE tenant_id = ${tenantId}
         AND workspace_id = ${workspaceId}
         AND id = ${bindingId}
       LIMIT 1
    `) as ConnectionBindingRow[];
    return rows[0] ? toConnectionBinding(rows[0]) : undefined;
  }

  async revoke(tenantId: string, workspaceId: string, bindingId: string): Promise<boolean> {
    const rows = await this.sql`
      UPDATE spine.connection_binding
         SET authorization_status = 'revoked',
             updated_at = now()
       WHERE tenant_id = ${tenantId}
         AND workspace_id = ${workspaceId}
         AND id = ${bindingId}
       RETURNING id
    `;
    return rows.length > 0;
  }
}

function toConnectionBinding(row: ConnectionBindingRow): ConnectionBinding {
  return Object.freeze({
    id: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    host: row.host,
    provider: row.provider ?? undefined,
    transport: row.transport,
    authorizationStatus: row.authorization_status,
    grantedScopes: Object.freeze(asStringArray(row.granted_scopes)),
    discoveredAt: toIso(row.discovered_at),
    expiresAt: row.expires_at == null ? undefined : toIso(row.expires_at),
    capabilityVersion: row.capability_version,
    health: row.health,
    policyRefs: Object.freeze(asStringArray(row.policy_refs)),
  });
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return String(value ?? "");
}
