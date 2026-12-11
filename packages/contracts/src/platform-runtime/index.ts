/**
 * Shared Platform Runtime Projection & Marketplace Provenance Contract.
 *
 * Canonical contract shared across:
 * - SpineInnovTech/spineworkspace-live (apps/platform + Gateway)
 * - SpineInnovTech/SpinePlatform-Figma-Wire (full Platform UI)
 * - NirmalPrinceJ/spine-marketplace (public discovery & distribution companion)
 *
 * Honesty rule: catalog visibility (`available`) never implies execution permission
 * (`executable`), and unauthenticated/offline upstream probes must report honest
 * provenance rather than synthesizing live authority.
 */

export const PLATFORM_RUNTIME_CONTRACT_VERSION = "2026-11-28.platform-runtime.v1" as const;
export const SPINE_MARKETPLACE_REPO_URL =
  "https://github.com/NirmalPrinceJ/spine-marketplace" as const;
export const SPINE_MARKETPLACE_CATALOG_RAW_URL =
  "https://raw.githubusercontent.com/NirmalPrinceJ/spine-marketplace/main/marketplace/catalog.json" as const;

export type RuntimeSectionProvenance =
  | "gateway-live"
  | "marketplace-catalog-live"
  | "payload-metadata-only"
  | "unauthenticated-upstream"
  | "degraded";

export interface PlatformRuntimeProvenanceMap {
  gateway: RuntimeSectionProvenance;
  marketplace: RuntimeSectionProvenance;
  integration: RuntimeSectionProvenance;
  capabilities: RuntimeSectionProvenance;
  fabric: RuntimeSectionProvenance;
  approvals: RuntimeSectionProvenance;
  pipelines: RuntimeSectionProvenance;
  keys: RuntimeSectionProvenance;
  access: RuntimeSectionProvenance;
}

export interface MarketplaceLifecycleState {
  available: boolean;
  installed: boolean;
  bound: boolean;
  enabled: boolean;
  healthy: boolean;
  authorized: boolean;
  executable: boolean;
}

export interface MarketplaceJoinedListing {
  id: string;
  platformId: string;
  name: string;
  category: string;
  marketplaceType: "connector" | "plugin-app" | "mcp" | "capability";
  version: string;
  checksum: string;
  compatibility: string;
  provenance: string;
  lifecycle: MarketplaceLifecycleState;
}

export interface MarketplaceCatalogItemSummary {
  id: string;
  name: string;
  category: string;
  available?: boolean;
  marketplaceType?: "connector" | "plugin-app" | "mcp" | "capability";
}

export interface MarketplaceCatalogProbe {
  sourceRepo: string;
  catalogVersion: string;
  syncStatus: "synchronized" | "snapshot" | "unavailable";
  publishedAt: string | null;
  checksum: string;
  compatibility: string;
  counts: {
    external: number;
    internal: number;
    apps: number;
    available: number;
    aiHosts: number;
    mcpServers: number;
    distribution: number;
    domainPacks: number;
    domainSkills: number;
    domainWorkflows: number;
  };
  catalogItems?: MarketplaceCatalogItemSummary[];
}

export interface MarketplaceRuntimeProvenance extends MarketplaceCatalogProbe {
  authorityRule: string;
  npmPublication: {
    internalConnectorsPublished: boolean;
    externalConnectorsPublished: boolean;
    publishedPackages: string[];
  };
  items: MarketplaceJoinedListing[];
}

export interface PlatformRuntimeSyncEnvelope {
  revision: string;
  syncedAt: string;
  backendCommit: string | null;
  marketplaceRevision: string;
  contractVersion: typeof PLATFORM_RUNTIME_CONTRACT_VERSION;
  sources: {
    gateway: "live" | "degraded";
    marketplace: "synchronized" | "snapshot" | "unavailable";
    workspace: "live";
  };
}

export interface PlatformGatewayServiceStatus {
  name: string;
  status: string;
  latencyMs?: number;
}

export interface PlatformGatewayProbe {
  url: string;
  connected: boolean;
  status: string;
  commit: string | null;
  readyServices: number;
  totalServices: number;
  services: PlatformGatewayServiceStatus[];
}

export interface RuntimeSyncRevisionInput {
  contractVersion: string;
  gatewayCommit: string | null;
  gatewayConnected: boolean;
  gatewayReadyServices: number;
  marketplaceVersion: string;
  marketplaceChecksum: string;
  marketplaceCounts: Record<string, number>;
  bindingFingerprints: string[];
  proposalFingerprints: string[];
  taskCount: number;
  docCount: number;
  outboxPending: number;
  eventDeliveries: number;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function computeRuntimeSyncRevision(input: RuntimeSyncRevisionInput): string {
  const normalizedCounts = Object.keys(input.marketplaceCounts)
    .sort()
    .map((key) => `${key}=${input.marketplaceCounts[key]}`)
    .join(",");
  const payload = [
    input.contractVersion,
    input.gatewayCommit ?? "local",
    input.gatewayConnected ? "1" : "0",
    String(input.gatewayReadyServices),
    input.marketplaceVersion,
    input.marketplaceChecksum,
    normalizedCounts,
    [...input.bindingFingerprints].sort().join(","),
    [...input.proposalFingerprints].sort().join(","),
    String(input.taskCount),
    String(input.docCount),
    String(input.outboxPending),
    String(input.eventDeliveries),
  ].join("|");
  return `sync:v1:${fnv1aHex(payload)}`;
}

/**
 * Joins immutable spine-marketplace listing visibility with live runtime binding,
 * Integration Manager health, deny-wins policy, and Capability Fabric authorization.
 * Catalog visibility (`available`) never implies execution permission (`executable`).
 */
export function resolveMarketplaceLifecycleState(input: {
  inCatalog: boolean;
  installed?: boolean;
  bindingStatus?: string | null;
  policyDecision?: "allow" | "deny" | "unspecified";
  runtimeHealthy?: boolean;
  capabilityExecutable?: boolean;
}): MarketplaceLifecycleState {
  const available = Boolean(input.inCatalog);
  const installed = Boolean(input.installed || input.bindingStatus);
  const bound = input.bindingStatus === "active";
  const enabled = bound && input.policyDecision !== "deny";
  const healthy = enabled && Boolean(input.runtimeHealthy);
  const authorized = enabled && input.policyDecision === "allow";
  const executable = authorized && healthy && Boolean(input.capabilityExecutable);
  return { available, installed, bound, enabled, healthy, authorized, executable };
}

/**
 * The Agent Runtime own health read (GET /api/v1/runtime/status).
 *
 * The Gateway relays the `iw-agent-runtime` worker's /health map and states whether the runtime
 * answered healthy. Checks are raw runtime states (connected, degraded, missing_binding, ...); the
 * contract never upgrades one, and an unreachable runtime is a refusal, not an `ok`.
 */
export const AGENT_RUNTIME_STATUS_VERSION = "agent-runtime-status.v1" as const;

export interface AgentRuntimeCheck {
  name: string;
  state: string;
}

export interface AgentRuntimeStatusEvidence {
  version: typeof AGENT_RUNTIME_STATUS_VERSION;
  service: string;
  environment: string;
  state: "ok" | "degraded";
  observedAt: string;
  note?: string;
  checks: AgentRuntimeCheck[];
}

const runtimeText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export function parseAgentRuntimeStatus(value: unknown): AgentRuntimeStatusEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== AGENT_RUNTIME_STATUS_VERSION) return null;
  if (!runtimeText(record.service, 120) || !runtimeText(record.environment, 120)) return null;
  if (record.state !== "ok" && record.state !== "degraded") return null;
  if (!runtimeText(record.observedAt, 40) || !Number.isFinite(Date.parse(record.observedAt))) return null;
  const note = runtimeText(record.note, 1000) ? record.note : undefined;
  if (record.note !== undefined && note === undefined) return null;
  if (!Array.isArray(record.checks) || record.checks.length > 32) return null;
  const checks: AgentRuntimeCheck[] = [];
  for (const raw of record.checks) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const check = raw as Record<string, unknown>;
    if (!runtimeText(check.name, 80) || !runtimeText(check.state, 80)) return null;
    checks.push({ name: check.name, state: check.state });
  }
  return {
    version: AGENT_RUNTIME_STATUS_VERSION,
    service: record.service,
    environment: record.environment,
    state: record.state,
    observedAt: record.observedAt,
    ...(note !== undefined ? { note } : {}),
    checks,
  };
}
