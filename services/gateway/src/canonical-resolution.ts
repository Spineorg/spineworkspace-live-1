/**
 * Canonical capability resolution for the gateway's workbench/handoff seam.
 *
 * One resolver ({@link resolveCapability} from packages/capability), one One
 * Access boundary, one precedence. The deployed runtime manifest is NOT a
 * resolver here — it is deployment pinning (which provider/adapter this
 * deployment serves) plus version evidence, and it feeds the boundary's
 * capability projections. Where a capability can run is decided exclusively
 * by the canonical fabric over the real integration plane
 * (`tenant_integrations`), and a boundary veto is final.
 *
 * Surfaces that consume this:
 *   - workbench capabilities resolve/execute (Nango lane + managed lane gate)
 *   - host handoff (`resolveHostExecutionRoutes`)
 *   - twin proposals (bounded proposals from authoritative resolution state)
 */

import {
  BINDING_AUTHORIZATION,
  HostCapabilitySourceProvider,
  IWNativeCapabilitySourceProvider,
  ManagedCapabilitySourceProvider,
  resolveCapability,
} from "@spineworkspace/capability";
import type {
  CapabilityMetadataLookup,
  CapabilityRouteDescriptor,
  CapabilityRouteLookup,
  Connection,
  ConnectionBinding,
  ConnectionBindingLookup,
  ConnectionLookup,
  ConnectionSourceClassifier,
  EffectOperation,
  ResolutionBoundary,
  ResolutionResult,
  SemanticCapability,
  ToolCapability,
} from "@spineworkspace/capability";

export interface GatewayD1 {
  prepare(query: string): {
    bind(...args: unknown[]): {
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
}

/** One capability lane the gateway can actually serve — deployment surface. */
export interface GatewayCapabilitySurface {
  readonly capabilityId: string;
  readonly provider: string;
  /** `nango` = IW-managed Nango connection lane; `managed` = host-managed lane. */
  readonly adapter: "nango" | "managed";
  readonly risk: "read" | "medium" | "high";
  /** Exact registry keys that may confirm this provider — never fuzzy-matched. */
  readonly providerConfigKeys: readonly string[];
}

export interface TenantIntegrationRow {
  provider_config_key?: string | null;
  nango_connection_id?: string | null;
  status?: string | null;
  metadata?: string | null;
  workspace_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface TenantIntegrationMetadata {
  host: string | null;
  scopes: string[];
  updatedAt: string | null;
}

const CONFIRMED_STATUSES = new Set(["active", "connected"]);

export function integrationMetadata(row: {
  metadata?: string | null;
  updated_at?: string | null;
}): TenantIntegrationMetadata {
  const metadata: TenantIntegrationMetadata = {
    host: null,
    scopes: [],
    updatedAt: row.updated_at || null,
  };
  try {
    const parsed: unknown = JSON.parse(row.metadata || "{}");
    if (parsed && typeof parsed === "object") {
      const m = parsed as Record<string, unknown>;
      metadata.host = typeof m.host === "string" ? m.host : null;
      metadata.scopes = Array.isArray(m.scopes)
        ? m.scopes.filter((s): s is string => typeof s === "string")
        : [];
      metadata.updatedAt =
        typeof m.updated_at === "string" ? m.updated_at : metadata.updatedAt;
    }
  } catch {
    // Malformed metadata narrows the row, never widens it.
  }
  return metadata;
}

/** Read-class inference for synthesized host lanes — read verbs only. */
export function isReadCapabilityId(capabilityId: string): boolean {
  return /(^|\.)(list|get|read|query|search|fetch|summariz|analyz|health|insight|inspect|discover|describe)/i.test(
    capabilityId
  );
}

async function loadTenantIntegrationRows(
  db: GatewayD1,
  tenantId: string
): Promise<TenantIntegrationRow[]> {
  try {
    const result = await db
      .prepare(
        `SELECT provider_config_key, nango_connection_id, status, metadata,
                workspace_id, created_at, updated_at
           FROM tenant_integrations
          WHERE tenant_id = ?
          ORDER BY created_at ASC`
      )
      .bind(tenantId)
      .all<TenantIntegrationRow>();
    return result.results ?? [];
  } catch {
    return [];
  }
}

function providerForKey(
  surface: readonly GatewayCapabilitySurface[],
  key: string
): string {
  const match = surface.find(
    (s) => s.providerConfigKeys.includes(key) || s.provider === key
  );
  return match?.provider ?? key;
}

/**
 * Deployment-pinned metadata for the gateway surface. Each surface entry
 * contributes exactly one synthetic tool capability; lane descriptors are
 * derived from tenant_integrations rows elsewhere — nothing here invents
 * connectivity.
 */
class SurfaceMetadataLookup implements CapabilityMetadataLookup {
  constructor(private readonly surface: readonly GatewayCapabilitySurface[]) {}

  async getSemantic(capabilityId: string): Promise<SemanticCapability | undefined> {
    const entry = this.surface.find((s) => s.capabilityId === capabilityId);
    if (!entry) return undefined;
    return {
      id: capabilityId,
      domain: "workspace",
      name: `Workbench capability ${capabilityId}`,
      description: `Gateway-served ${entry.adapter} lane for ${capabilityId}`,
      inputSchema: { type: "object" },
    };
  }

  async listTools(capabilityId?: string): Promise<readonly ToolCapability[]> {
    return this.surface
      .filter((entry) => !capabilityId || entry.capabilityId === capabilityId)
      .map((entry) => {
        const managed = entry.adapter === "managed";
        const operation: EffectOperation = managed ? "read" : "send";
        return {
          id: `gateway.${entry.adapter}.${entry.capabilityId}@1`,
          capabilityId: entry.capabilityId,
          provider: entry.provider,
          version: "1",
          connectionType: managed ? "managed_host" : "nango",
          operation: entry.capabilityId,
          inputSchema: { type: "object" as const },
          riskClass: entry.risk,
          reversibility: "irreversible" as const,
          effectSignature: {
            kind: entry.provider,
            operation,
            targetType: entry.provider,
          },
          scopes: [] as readonly string[],
          enabled: true,
          sourceKind: managed ? ("host" as const) : ("managed" as const),
          transport: "host_api" as const,
        } satisfies ToolCapability;
      });
  }
}

/**
 * Managed-plane connections projected from tenant_integrations rows that
 * confirm a Nango connection. Unconfirmed rows emit nothing — declaration is
 * not connectivity. The connection id IS the raw provider connection
 * reference so the boundary's `connectionReference` projections match it.
 */
class TenantIntegrationsConnectionLookup implements ConnectionLookup {
  constructor(
    private readonly rows: readonly TenantIntegrationRow[],
    private readonly surface: readonly GatewayCapabilitySurface[]
  ) {}

  async listConnections(query: {
    tenantId: string;
    workspaceId: string;
    connectionType?: string;
    provider?: string;
  }): Promise<readonly Connection[]> {
    const connections: Connection[] = [];
    for (const row of this.rows) {
      const key = (row.provider_config_key || "").trim().toLowerCase();
      const provider = providerForKey(this.surface, key);
      if (query.provider && provider !== query.provider) continue;
      const reference = (row.nango_connection_id || "").trim();
      if (!reference || reference.startsWith("managed:")) continue;
      const meta = integrationMetadata(row);
      // Every lifecycle row is emitted with its honest status — including
      // revoked/expired. The One Access boundary sees the same rows and
      // classifies the veto (revoked → unavailable terminal; unconfirmed →
      // activation gap). Dropping rows here would hide that evidence.
      const raw = (row.status || "").trim().toLowerCase();
      const status =
        raw === "active" || raw === "connected"
          ? ("healthy" as const)
          : raw === "degraded"
            ? ("degraded" as const)
            : raw === "expired"
              ? ("expired" as const)
              : raw === "revoked"
                ? ("revoked" as const)
                : ("unavailable" as const);
      connections.push({
        id: reference,
        tenantId: query.tenantId,
        workspaceId: row.workspace_id || query.workspaceId,
        connectorId: `nango:${key}`,
        connectionType: "nango",
        provider,
        grantedScopes: Object.freeze(meta.scopes),
        status,
      });
    }
    return connections;
  }
}

/**
 * Host-plane bindings projected from `managed:` connection references —
 * rows whose authority lives on the connected host rather than an IW-held
 * connection. Emitted for every status so revocation/expiry vetoes through
 * the canonical discoverable filter and the authorization checker instead of
 * disappearing silently.
 */
class TenantIntegrationsBindingLookup implements ConnectionBindingLookup {
  constructor(private readonly rows: readonly TenantIntegrationRow[]) {}

  async listBindings(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId?: string;
  }): Promise<readonly ConnectionBinding[]> {
    const bindings: ConnectionBinding[] = [];
    for (const row of this.rows) {
      const reference = (row.nango_connection_id || "").trim();
      if (!reference.startsWith("managed:")) continue;
      const meta = integrationMetadata(row);
      const status = (row.status || "").trim().toLowerCase();
      const authorizationStatus =
        status === "active" || status === "connected"
          ? "active"
          : status === "revoked"
            ? "revoked"
            : status === "expired"
              ? "expired"
              : "degraded";
      const health =
        status === "active" || status === "connected"
          ? "healthy"
          : status === "degraded"
            ? "degraded"
            : "unavailable";
      bindings.push({
        id: reference,
        tenantId: query.tenantId,
        workspaceId: row.workspace_id || query.workspaceId,
        host: meta.host || "",
        provider: (row.provider_config_key || "").trim().toLowerCase(),
        transport: "host_api",
        authorizationStatus,
        grantedScopes: Object.freeze(meta.scopes),
        discoveredAt: row.created_at || "1970-01-01T00:00:00Z",
        capabilityVersion: "1",
        health,
        policyRefs: [],
      });
    }
    return bindings;
  }
}

/**
 * Host routes for managed-adapter surface entries — one route per managed
 * binding row, covering every managed surface capability of the same
 * provider. The boundary's manifest-derived `capabilityIds` vetoes rows
 * outside the activated surface; the binding's own health/authorization
 * vetoes unconfirmed rows.
 */
class GatewayHostRouteLookup implements CapabilityRouteLookup {
  constructor(
    private readonly rows: readonly TenantIntegrationRow[],
    private readonly surface: readonly GatewayCapabilitySurface[]
  ) {}

  async listRoutes(_query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
  }): Promise<readonly CapabilityRouteDescriptor[]> {
    const routes: CapabilityRouteDescriptor[] = [];
    for (const row of this.rows) {
      const reference = (row.nango_connection_id || "").trim();
      if (!reference.startsWith("managed:")) continue;
      const key = (row.provider_config_key || "").trim().toLowerCase();
      for (const entry of this.surface) {
        if (entry.adapter !== "managed") continue;
        if (entry.provider !== key && !entry.providerConfigKeys.includes(key)) continue;
        const read = isReadCapabilityId(entry.capabilityId);
        routes.push({
          capabilityId: entry.capabilityId,
          connectionBindingId: reference,
          routeId: `managed:${key}:${entry.capabilityId}`,
          toolOrActionName: entry.capabilityId,
          transport: "host_api",
          riskClass: read ? "read" : "external_write",
          requiresApproval: !read,
          allowedRoles: [],
          allowedTaskTypes: [],
        });
      }
    }
    return routes;
  }
}

/**
 * Activated-manifest boundary: connection-registry projections (the same
 * semantics {@link D1ResolutionBoundaryLookup} emits) overlaid with the
 * manifest-derived capability assignments and lane lists — the activated
 * runtime plane, not a second resolver.
 */
export function gatewayResolutionBoundary(input: {
  rows: readonly TenantIntegrationRow[];
  manifestBindings?: readonly {
    providerConfigKey: string;
    capabilityId: string;
    adapter: "nango" | "managed";
  }[];
}): ResolutionBoundary {
  const bindings = input.manifestBindings ?? [];
  const capabilityIdsByKey = new Map<string, string[]>();
  for (const binding of bindings) {
    const key = binding.providerConfigKey.trim().toLowerCase();
    const list = capabilityIdsByKey.get(key) ?? [];
    list.push(binding.capabilityId);
    capabilityIdsByKey.set(key, list);
  }
  const projections = input.rows.map((row) => {
    const key = (row.provider_config_key || "").trim().toLowerCase();
    const meta = integrationMetadata(row);
    return {
      providerConfigKey: key,
      connectionReference: row.nango_connection_id || "",
      status: (row.status || "").trim().toLowerCase(),
      host: meta.host,
      scopes: meta.scopes,
      capabilityIds: capabilityIdsByKey.get(key) ?? [],
      updatedAt: meta.updatedAt,
    };
  });
  return {
    confirmedConnections: projections.filter((p) =>
      CONFIRMED_STATUSES.has(p.status)
    ),
    connectorProjections: projections,
    hostCapabilities: bindings
      .filter((b) => b.adapter === "managed")
      .map((b) => b.capabilityId),
    managedCapabilities: bindings
      .filter((b) => b.adapter === "nango")
      .map((b) => b.capabilityId),
    spineCapabilities: [],
    activationState: { resolutionPlane: "activated_manifest" },
  };
}

export interface GatewayResolverActor {
  actorId: string;
  actorType?: "human" | "twin" | "agent" | "service";
  tenantId: string;
  workspaceId?: string;
  roles?: readonly string[];
}

/** The synthesized Nango lane is managed custody; nothing else qualifies. */
const CLASSIFY_NANGO: ConnectionSourceClassifier = (connection) =>
  connection.connectionType === "nango" ? "managed" : null;

/**
 * Resolve one workbench surface capability through the canonical fabric.
 * Returns the full resolution envelope — callers map terminal states to
 * their own error taxonomy; a veto or unresolved state is never executable.
 */
export async function resolveGatewayCapability(input: {
  db: GatewayD1;
  actor: GatewayResolverActor;
  capabilityId: string;
  surface: readonly GatewayCapabilitySurface[];
  manifestBindings?: readonly {
    providerConfigKey: string;
    capabilityId: string;
    adapter: "nango" | "managed";
  }[];
  intent?: { preferredProvider?: string; connectionId?: string };
}): Promise<ResolutionResult> {
  const { db, actor, capabilityId, surface } = input;
  const workspaceId = actor.workspaceId || "";

  const rows = await loadTenantIntegrationRows(db, actor.tenantId);
  const boundary = gatewayResolutionBoundary({
    rows,
    manifestBindings: input.manifestBindings,
  });

  const metadataLookup = new SurfaceMetadataLookup(surface);
  const providers = [
    new HostCapabilitySourceProvider(
      metadataLookup,
      new TenantIntegrationsBindingLookup(rows),
      new GatewayHostRouteLookup(rows, surface)
    ),
    new ManagedCapabilitySourceProvider(
      metadataLookup,
      new TenantIntegrationsConnectionLookup(rows, surface),
      CLASSIFY_NANGO
    ),
    new IWNativeCapabilitySourceProvider(
      metadataLookup,
      new TenantIntegrationsConnectionLookup(rows, surface),
      CLASSIFY_NANGO
    ),
  ];

  return resolveCapability(
    { providers, authorizationChecker: BINDING_AUTHORIZATION },
    {
      tenantId: actor.tenantId,
      workspaceId,
      actor: {
        actorId: actor.actorId,
        actorType: actor.actorType || "human",
        tenantId: actor.tenantId,
        workspaceId,
        roles: actor.roles || [],
        permissions: [],
      },
      intent: {
        capabilityId,
        input: {},
        ...input.intent,
      },
      context: {
        correlationId: `gwcap:${crypto.randomUUID()}`,
        origin: actor.actorType === "twin" ? "twin" : "workbench",
      },
      boundary,
    }
  );
}
