import { Agent, callable } from "agents";
import { requireAgentTenantId } from "../bound-identity";
import type { Env } from "../types";
import {
  assessContextCoverage,
  bucketResource,
  classifyResource,
  displayName,
  messageFor,
  type ContextDomain,
  type DiscoveredEcosystemNeed,
  type DiscoveredEcosystemResource,
  type WorkScopedDiscoveryResult,
} from "./ecosystem-availability";

/**
 * Discovery Agent
 *
 * Discovers the tenant's ALREADY-CONNECTED ecosystem — the activated
 * integrations in `tenant_integrations` checked against the authorized
 * permit envelope in `tenant_spine_config.connected_connectors` — rather
 * than treating an install catalog as the source of truth. The catalog is
 * retained only for the `missing` lane: what is not yet connected but could
 * help current work.
 *
 * SpineWorkspace does not own external accounts, credentials, provider
 * connections, or source records. It maintains governed references to
 * permitted ecosystem access. Discovery is automatic; access is never
 * assumed; action is never automatic.
 *
 * Discovery results are context hints, not execution authority. Capability
 * resolution re-checks authorization, health, binding, policy, and approval
 * at use time.
 */

interface DiscoveryState {
  tenant_id: string;
  last_scan_at?: string;
  result: WorkScopedDiscoveryResult;
  updated_at: string;
}

interface TenantIntegrationRow {
  provider_config_key?: string | null;
  status?: string | null;
  metadata?: string | null;
}

function emptyResult(tenantId: string, at: string): WorkScopedDiscoveryResult {
  return {
    workspaceId: tenantId,
    entityRefs: [],
    discoveredAt: at,
    freshness: {},
    available: [],
    needsPermission: [],
    temporarilyUnavailable: [],
    missing: [],
  };
}

export class DiscoveryAgent extends Agent<Env, DiscoveryState> {
  initialState: DiscoveryState = {
    tenant_id: "",
    result: emptyResult("", new Date().toISOString()),
    updated_at: new Date().toISOString(),
  };

  async onStart() {
    this.sql`
      CREATE TABLE IF NOT EXISTS discovery_scans (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        source TEXT,
        capability_count INTEGER,
        created_at TEXT
      )
    `;
    // Discovery sweep every 15 minutes (operational, not long-running)
    await this.scheduleEvery(900, "scan", { kind: "scheduled" });
  }

  @callable()
  async init(tenantId: string) {
    this.setState({
      ...this.state,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    });
  }

  /**
   * Scan the already-connected ecosystem, then the installable catalog for
   * the "missing" lane. Connected evidence wins over catalog inventory.
   *
   * `neededContext` frames the scan around the work's business-context needs
   * (e.g. a renewal review needs commercial + support + finance + product):
   * the result reports which domains are met, gated, or unmet — discovery is
   * subordinate to Business Context and KPIs, not a tool inventory.
   */
  @callable()
  async scan(payload?: {
    source?: string;
    workRef?: string;
    actorId?: string;
    entityRefs?: string[];
    neededContext?: ContextDomain[];
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "discovery-agent");
    const scanId = crypto.randomUUID();
    const now = new Date().toISOString();

    const result = emptyResult(tenantId, now);
    result.actorId = payload?.actorId;
    result.workRef = payload?.workRef;
    result.entityRefs = payload?.entityRefs || [];

    // 1. Already-connected ecosystem — the authoritative evidence.
    const connectedOutcome = await this.scanConnectedEcosystem(tenantId, result);

    // 2. Catalog lane — what exists but is NOT connected. Only when the
    //    connected evidence was resolvable; a registry failure must not be
    //    papered over with a catalog list.
    if (connectedOutcome !== "unresolved") {
      const connectedKeys = new Set(
        [...result.available, ...result.needsPermission, ...result.temporarilyUnavailable].map(
          (r) => r.provider.toLowerCase()
        )
      );
      const missing = await this.scanCatalog(tenantId, connectedKeys);
      result.missing.push(...missing);
    }

    // 3. Context coverage — which business-context domains this work needs
    //    can actually be supplied by the permitted ecosystem.
    if (payload?.neededContext?.length) {
      result.contextCoverage = assessContextCoverage(payload.neededContext, [
        ...result.available,
        ...result.needsPermission,
        ...result.temporarilyUnavailable,
      ]);
    }

    this.sql`
      INSERT INTO discovery_scans (id, tenant_id, source, capability_count, created_at)
      VALUES (${scanId}, ${tenantId}, ${payload?.source || "auto"}, ${
        result.available.length +
        result.needsPermission.length +
        result.temporarilyUnavailable.length +
        result.missing.length
      }, ${now})
    `;

    this.setState({
      ...this.state,
      last_scan_at: now,
      result,
      updated_at: now,
    });

    return { scanId, result, timestamp: now };
  }

  /**
   * Integration Fabric approved-environment scan (ADR-2026-12-19-01, P-SPI-1).
   *
   * Scans an approved Development environment for unregistered tools, identifies
   * read-only vs mutating behavior, and matches against existing semantic
   * capabilities before proposing anything new.
   *
   * Invariant: Discovery NEVER grants permission, activates a tool, or mutates
   * Customer Zero / External tenants (`discoveryIsNotEligibility: true`,
   * `permissionGranted: false`).
   */
  @callable()
  async scanApprovedEnvironment(payload: {
    environment: string;
    sourceId: string;
    registeredToolIds?: readonly string[];
    knownSemanticCapabilities?: readonly string[];
    discoveredTools: ReadonlyArray<{
      toolId: string;
      name: string;
      providerId: string;
      domain: string;
      operation: string;
      readOnly: boolean;
      requiredScopes: readonly string[];
    }>;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "discovery-agent");
    const now = new Date().toISOString();
    if (payload.environment !== "development") {
      return {
        ok: false as const,
        reason: "environment_not_approved",
        detail: `Environment "${payload.environment}" is not approved for autonomous discovery.`,
        discoveryIsNotEligibility: true as const,
        permissionGranted: false as const,
      };
    }

    const registered = new Set(payload.registeredToolIds ?? []);
    const knownCapabilities = new Set(
      (payload.knownSemanticCapabilities ?? ["crm.account.read", "crm.account.update", "email.thread.read"]).map(
        (c) => c.toLowerCase()
      )
    );

    const candidates = payload.discoveredTools
      .filter((t) => !registered.has(t.toolId))
      .map((tool) => {
        const expected = `${tool.domain.trim().toLowerCase()}.${tool.operation.trim().toLowerCase()}`;
        const matchedCapabilityId = knownCapabilities.has(expected) ? expected : null;
        return {
          tool,
          matchedCapabilityId,
          requiresNewCapability: matchedCapabilityId === null,
          discoveryIsNotEligibility: true as const,
          permissionGranted: false as const,
        };
      });

    const scanId = crypto.randomUUID();
    this.sql`
      INSERT INTO discovery_scans (id, tenant_id, source, capability_count, created_at)
      VALUES (${scanId}, ${tenantId}, ${`env:${payload.environment}:${payload.sourceId}`}, ${candidates.length}, ${now})
    `;

    return {
      ok: true as const,
      scanId,
      tenantId,
      environment: payload.environment,
      sourceId: payload.sourceId,
      scannedAt: now,
      discoveryIsNotEligibility: true as const,
      permissionGranted: false as const,
      candidates,
    };
  }

  @callable()
  async search(query: string) {
    const q = query.toLowerCase();
    const all: DiscoveredEcosystemResource[] = [
      ...this.state.result.available,
      ...this.state.result.needsPermission,
      ...this.state.result.temporarilyUnavailable,
    ];
    const hits = all.filter(
      (r) =>
        r.provider.toLowerCase().includes(q) || displayName(r.provider).toLowerCase().includes(q)
    );
    return { query, hits };
  }

  @callable()
  async getSummary() {
    const r = this.state.result;
    const counts = {
      tenant_id: this.state.tenant_id,
      last_scan_at: this.state.last_scan_at,
      available: r.available.length,
      needsPermission: r.needsPermission.length,
      temporarilyUnavailable: r.temporarilyUnavailable.length,
      missing: r.missing.length,
      unresolved: Boolean(r.unresolved),
    };
    const messages = [...r.needsPermission, ...r.temporarilyUnavailable]
      .slice(0, 3)
      .map(messageFor);
    if (r.contextCoverage) {
      messages.push(...r.contextCoverage.notes.slice(0, 2));
    }
    for (const need of r.missing.slice(0, Math.max(0, 3 - messages.length))) {
      messages.push(
        `Connecting ${need.name} would help with current work — ask the owner to connect it or approve access.`
      );
    }
    if (r.unresolved) {
      messages.unshift(
        "I could not confirm which tools are available, so I have not used external information."
      );
    }
    return { ...counts, suggestions: messages };
  }

  /**
   * Read the tenant's activated integrations from the shared edge store —
   * the same `tenant_integrations` evidence the Gateway's connected-ecosystem
   * facade uses — checked against the authorized permit envelope in
   * `tenant_spine_config.connected_connectors`.
   *
   * Fails closed: a registry error marks the whole scan `unresolved`, never
   * "nothing connected."
   */
  private async scanConnectedEcosystem(
    tenantId: string,
    result: WorkScopedDiscoveryResult
  ): Promise<"ok" | "unresolved"> {
    let rows: TenantIntegrationRow[];
    try {
      const res = await this.env.D1.prepare(
        `SELECT provider_config_key, status, metadata
           FROM tenant_integrations
          WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .all<TenantIntegrationRow>();
      rows = res.results || [];
    } catch (err: any) {
      console.error("[DiscoveryAgent] connected-ecosystem scan failed:", err.message);
      result.unresolved = { reason: "registry_unavailable" };
      return "unresolved";
    }

    const permitEnvelope = await this.readPermitEnvelope(tenantId);
    result.freshness.registryCheckedAt = new Date().toISOString();

    for (const row of rows) {
      if (!row.provider_config_key) continue;
      const provider = String(row.provider_config_key).trim();
      const resource = classifyResource({
        provider,
        registryStatus: row.status,
        inPermitEnvelope: permitEnvelope ? permitEnvelope.has(provider.toLowerCase()) : null,
        lastSeenAt: parseMetadataUpdatedAt(row.metadata),
        origin: parseMetadataOrigin(row.metadata),
      });
      bucketResource(result, resource);
    }
    return "ok";
  }

  /**
   * The tenant's authorized provider envelope. `null` = envelope unreadable
   * (treat eligibility as unresolved, never eligible).
   */
  private async readPermitEnvelope(tenantId: string): Promise<Set<string> | null> {
    try {
      const row = await this.env.D1.prepare(
        `SELECT connected_connectors
           FROM tenant_spine_config
          WHERE tenant_id = ?
          LIMIT 1`
      )
        .bind(tenantId)
        .first<{ connected_connectors?: string | null }>();
      if (!row?.connected_connectors) return new Set();
      const parsed = JSON.parse(row.connected_connectors);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(
        parsed
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim().toLowerCase())
          .filter(Boolean)
      );
    } catch {
      return null;
    }
  }

  /**
   * Catalog lane — providers that exist in the installable surface but are
   * not yet connected. Marked `not_available`; suggestions ask for connection
   * or approval rather than asserting ownership of the connection.
   */
  private async scanCatalog(
    tenantId: string,
    connectedKeys: Set<string>
  ): Promise<DiscoveredEcosystemNeed[]> {
    if (!this.env.PIPELINE) return [];
    try {
      const res = await this.env.PIPELINE.fetch(
        new Request(
          `http://internal/api/v1/workspace/marketplace-items?tenant=${encodeURIComponent(tenantId)}`,
          { method: "GET", headers: { "x-tenant-id": tenantId } }
        )
      );
      if (!res.ok) return [];
      const body: any = await res.json();
      return (body.items || [])
        .filter((it: any) => !connectedKeys.has(String(it.provider || it.name || "").toLowerCase()))
        .map((it: any) => ({
          provider: String(it.provider || it.name || it.id || "unknown"),
          name: String(it.name || "Unnamed"),
          status: "not_available" as const,
          wouldHelpWith: it.description ? String(it.description) : undefined,
        }));
    } catch (err: any) {
      console.error("[DiscoveryAgent] catalog scan failed:", err.message);
      return [];
    }
  }
}

function parseMetadataUpdatedAt(metadata: string | null | undefined): string | undefined {
  if (!metadata) return undefined;
  try {
    const parsed = JSON.parse(metadata);
    const v = parsed?.updated_at || parsed?.last_seen_at || parsed?.lastSeenAt;
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where the connection came from — host-reported projections are labeled
 * "host" so consumers can tell discovered host connectivity apart from
 * first-party (customer/Nango) connections. Absent or unrecognized origin
 * metadata falls back to the classifyResource default ("customer").
 */
function parseMetadataOrigin(
  metadata: string | null | undefined
): DiscoveredEcosystemResource["origin"] | undefined {
  if (!metadata) return undefined;
  try {
    const parsed = JSON.parse(metadata);
    const v = parsed?.origin;
    if (v === "host_composed" || v === "host_delegated" || v === "host") return "host";
    if (v === "mcp" || v === "platform" || v === "inherited") return v;
    return undefined;
  } catch {
    return undefined;
  }
}
