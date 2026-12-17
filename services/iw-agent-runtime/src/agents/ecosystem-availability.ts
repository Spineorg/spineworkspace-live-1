/**
 * Two-level ecosystem availability model.
 *
 * SpineWorkspace does not own external accounts, credentials, provider
 * connections, or source records. It owns the shared working layer:
 * governed context, work state, proposals, approvals, evidence, continuity,
 * and verified outcomes. It maintains governed references to permitted
 * ecosystem access.
 *
 * Discovery is automatic. Access is never assumed. Action is never automatic.
 *
 * A discovery result is a context hint — not execution authority. Capability
 * resolution must re-check authorization, health, binding, policy, and
 * approval at use time.
 */

import type {
  ContextCoverageStatus,
  ContextDomain,
  ContextDomainCoverage,
  ContextQualityStatus,
  SourceReference,
} from "@spineworkspace/spine-schema";

export type { ContextDomain, ContextDomainCoverage };

export type ConnectionHealth = "healthy" | "degraded" | "failed" | "unknown";

export type AuthorizationStatus =
  | "active"
  | "limited"
  | "pending"
  | "expired"
  | "revoked"
  | "unknown";

export type WorkEligibility = "eligible" | "not_permitted" | "not_relevant" | "unresolved";

export type EcosystemAvailability =
  | "available"
  | "needs_permission"
  | "needs_reconnection"
  | "temporarily_unavailable"
  | "not_available"
  | "unresolved";

/**
 * Provider key → business-context domains it can supply. Conservative and
 * extendable; an unlisted provider contributes no asserted domain rather than
 * a guessed one. Domain vocabulary is canonical (`@spineworkspace/spine-schema`).
 */
export const PROVIDER_CONTEXT_DOMAINS: Record<string, ContextDomain[]> = {
  salesforce: ["commercial", "relationship"],
  hubspot: ["commercial", "relationship"],
  dynamics: ["commercial", "relationship"],
  slack: ["relationship", "evidence"],
  teams: ["relationship", "evidence"],
  gmail: ["relationship", "evidence"],
  outlook: ["relationship", "evidence"],
  zendesk: ["support"],
  intercom: ["support", "relationship"],
  freshdesk: ["support"],
  jira: ["delivery", "work"],
  linear: ["delivery", "work"],
  github: ["delivery", "product"],
  asana: ["delivery", "work"],
  stripe: ["finance"],
  chargebee: ["finance"],
  quickbooks: ["finance"],
  netsuite: ["finance", "commercial"],
  amplitude: ["product"],
  mixpanel: ["product"],
  pendo: ["product"],
  gong: ["relationship", "evidence"],
  drive: ["evidence"],
  notion: ["evidence", "work"],
  sharepoint: ["evidence"],
};

export interface ContextCoverage {
  /** Domains the current work needs (caller-supplied or work-derived). */
  needed: ContextDomain[];
  /** Per-domain detail: coverage status, quality, sources, freshness, implication. */
  domains: ContextDomainCoverage[];
  /** domain → providers available to supply it right now. */
  metBy: Record<string, string[]>;
  /** domain → providers that exist but are gated (permission/reconnection/degraded). */
  partiallyMetBy: Record<string, string[]>;
  /** Domains no connected source can supply. */
  unmet: ContextDomain[];
  /** User-facing honesty notes, e.g. "Product usage is not currently available, so renewal health may be incomplete." */
  notes: string[];
}

export interface EcosystemResourceInput {
  provider: string;
  /** Raw status from the connection registry (e.g. tenant_integrations.status). */
  registryStatus: string | null | undefined;
  /** Whether the provider key is inside the tenant's authorized permit envelope. */
  inPermitEnvelope: boolean | null;
  /** Whether the resource is relevant to the actor's current work, if known. */
  relevantToWork?: boolean | null;
  /** Last observed timestamp from the registry, if available. */
  lastSeenAt?: string;
  /** Where the connection came from; never includes credentials. */
  origin?: DiscoveredEcosystemResource["origin"];
}

export interface DiscoveredEcosystemResource {
  provider: string;
  origin: "host" | "customer" | "inherited" | "mcp" | "platform";
  /** Opaque reference — resolvable server-side, never a credential or handle. */
  connectionRef: string;
  status: EcosystemAvailability;
  health: "healthy" | "degraded" | "failed" | "unknown";
  authorization: AuthorizationStatus;
  relevantTo: string[];
  permittedData: string[];
  permittedActions: string[];
  freshness?: string;
  requiredApproval?: boolean;
  sourceAuthority: "external";
}

export interface DiscoveredEcosystemNeed {
  provider: string;
  name: string;
  status: "not_available";
  wouldHelpWith?: string;
}

export interface WorkScopedDiscoveryResult {
  workspaceId: string;
  actorId?: string;
  workRef?: string;
  entityRefs: string[];
  discoveredAt: string;
  freshness: {
    registryCheckedAt?: string;
    sourcesCheckedAt?: Record<string, string>;
  };
  available: DiscoveredEcosystemResource[];
  needsPermission: DiscoveredEcosystemResource[];
  temporarilyUnavailable: DiscoveredEcosystemResource[];
  missing: DiscoveredEcosystemNeed[];
  /** Which needed business-context domains the ecosystem can and cannot supply. */
  contextCoverage?: ContextCoverage;
  unresolved?: {
    reason: "registry_unavailable" | "host_unavailable" | "policy_unresolved";
    affectedProviders?: string[];
  };
}

/** Registry status string → internal two-level signals. */
export function classifyConnectionStatus(rawStatus: string | null | undefined): {
  health: ConnectionHealth;
  authorization: AuthorizationStatus;
} {
  const s = String(rawStatus || "")
    .toLowerCase()
    .trim();
  switch (s) {
    case "active":
    case "connected":
    case "healthy":
      return { health: "healthy", authorization: "active" };
    case "limited":
    case "restricted_scope":
    case "scope_limited":
      return { health: "healthy", authorization: "limited" };
    case "pending":
    case "pending_auth":
    case "authorization_required":
      return { health: "healthy", authorization: "pending" };
    case "expired":
    case "token_expired":
      return { health: "healthy", authorization: "expired" };
    case "revoked":
    case "disabled":
      return { health: "healthy", authorization: "revoked" };
    case "degraded":
      return { health: "degraded", authorization: "active" };
    case "failed":
    case "error":
      return { health: "failed", authorization: "active" };
    default:
      return { health: "unknown", authorization: "unknown" };
  }
}

/**
 * Collapse the internal signals to a user-facing availability.
 *
 * Precedence: unresolved evidence first (never guess), then reconnection
 * (the grant itself is dead), then temporary unavailability (the source is
 * impaired), then permission (the grant lives but does not cover this use),
 * then availability.
 */
export function toAvailability(
  health: ConnectionHealth,
  authorization: AuthorizationStatus,
  eligibility: WorkEligibility
): EcosystemAvailability {
  if (health === "unknown" || authorization === "unknown" || eligibility === "unresolved") {
    return "unresolved";
  }
  if (authorization === "expired" || authorization === "revoked") {
    return "needs_reconnection";
  }
  if (health === "degraded" || health === "failed") {
    return "temporarily_unavailable";
  }
  if (
    authorization === "limited" ||
    authorization === "pending" ||
    eligibility === "not_permitted"
  ) {
    return "needs_permission";
  }
  if (eligibility === "not_relevant") {
    return "not_available";
  }
  return "available";
}

/**
 * Classify one registry row into an ecosystem resource. Never carries
 * credentials, OAuth handles, or reusable provider identifiers — the
 * connectionRef is an opaque provider-scoped reference only.
 */
export function classifyResource(input: EcosystemResourceInput): DiscoveredEcosystemResource {
  const provider = input.provider.trim();
  const { health, authorization } = classifyConnectionStatus(input.registryStatus);
  const eligibility: WorkEligibility =
    input.inPermitEnvelope === null
      ? "unresolved"
      : input.inPermitEnvelope
        ? "eligible"
        : "not_permitted";
  const status = toAvailability(health, authorization, eligibility);
  return {
    provider,
    origin: input.origin || "customer",
    connectionRef: `conn:${provider}`,
    status,
    health,
    authorization,
    relevantTo: input.relevantToWork ? [] : [],
    permittedData: status === "available" ? [] : [],
    permittedActions: status === "available" ? [] : [],
    freshness: input.lastSeenAt,
    requiredApproval: true,
    sourceAuthority: "external",
  };
}

/**
 * Assess whether the discovered ecosystem can supply the business-context
 * domains a piece of work needs — separating *coverage* (does a permitted
 * source exist) from *quality* (is its data fresh enough to trust for a KPI).
 * A technically-covered domain whose sources are stale is reported stale, not
 * silently treated as current.
 */
export function assessContextCoverage(
  needed: ContextDomain[],
  resources: DiscoveredEcosystemResource[],
  opts?: { staleAfterDays?: number; now?: Date }
): ContextCoverage {
  const staleAfterMs = (opts?.staleAfterDays ?? 14) * 24 * 60 * 60 * 1000;
  const nowMs = (opts?.now ?? new Date()).getTime();

  const domains: ContextDomainCoverage[] = [];
  const metBy: Record<string, string[]> = {};
  const partiallyMetBy: Record<string, string[]> = {};
  const unmet: ContextDomain[] = [];
  const notes: string[] = [];

  for (const domain of needed) {
    const suppliers = resources.filter((r) =>
      (PROVIDER_CONTEXT_DOMAINS[r.provider.toLowerCase()] || []).includes(domain)
    );
    const usable = suppliers.filter((r) => r.status === "available");
    const gated = suppliers.filter(
      (r) => r.status === "needs_permission" || r.status === "needs_reconnection"
    );
    const impaired = suppliers.filter((r) => r.status === "temporarily_unavailable");
    const unresolvedSources = suppliers.filter((r) => r.status === "unresolved");

    const coverage: ContextCoverageStatus =
      usable.length > 0
        ? "met"
        : gated.length > 0
          ? "restricted"
          : impaired.length > 0
            ? "partially_met"
            : unresolvedSources.length > 0
              ? "unresolved"
              : "unmet";

    // Quality: freshness of the newest usable/impaired source. Absence of a
    // timestamp is unknown, not current.
    const freshnessDates = [...usable, ...impaired]
      .map((r) => r.freshness)
      .filter((f): f is string => Boolean(f))
      .map((f) => Date.parse(f))
      .filter((t) => !Number.isNaN(t));
    const newest = freshnessDates.length ? Math.max(...freshnessDates) : null;
    const sourceFreshness = newest ? new Date(newest).toISOString() : undefined;
    const quality: ContextQualityStatus =
      coverage === "met" || coverage === "partially_met"
        ? newest === null
          ? "unknown"
          : nowMs - newest > staleAfterMs
            ? "stale"
            : "current"
        : "unknown";

    const ref = (r: DiscoveredEcosystemResource): SourceReference => ({
      provider: r.provider,
      connectionRef: r.connectionRef,
      gateReason: r.status === "available" ? undefined : r.status,
    });

    let implication: string | undefined;
    if (coverage === "restricted") {
      implication = `${domainLabel(domain)} exists but needs permission or reconnection before it can inform this work.`;
    } else if (coverage === "unmet" || coverage === "unresolved") {
      implication = `${domainLabel(domain)} is not currently available from an approved source — related measures may be incomplete.`;
    } else if (quality === "stale") {
      implication = `${domainLabel(domain)} data may be out of date — related measures may not reflect current reality.`;
    }

    domains.push({
      domain,
      coverage,
      quality,
      metBy: usable.map(ref),
      partiallyMetBy: [...gated, ...impaired].map(ref),
      sourceFreshness,
      implication,
    });

    for (const r of usable) (metBy[domain] ||= []).push(r.provider);
    for (const r of [...gated, ...impaired]) (partiallyMetBy[domain] ||= []).push(r.provider);
    if (!usable.length) unmet.push(domain);
    if (implication) notes.push(implication);
  }

  return { needed, domains, metBy, partiallyMetBy, unmet, notes };
}

function domainLabel(domain: ContextDomain): string {
  const labels: Record<ContextDomain, string> = {
    commercial: "Commercial context (contract, pipeline, renewal)",
    relationship: "Relationship context (stakeholders, conversations, commitments)",
    product: "Product usage",
    support: "Support context (cases, escalations, SLA)",
    finance: "Finance context (invoices, payment risk)",
    delivery: "Delivery context (milestones, blockers)",
    evidence: "Evidence (documents, decisions, source links)",
    work: "Work state (plans, tasks, approvals)",
  };
  return labels[domain];
}

/** User-facing message per availability — the standard phrases. */
export function messageFor(resource: { provider: string; status: EcosystemAvailability }): string {
  const name = displayName(resource.provider);
  switch (resource.status) {
    case "available":
      return `${name} is available for this work.`;
    case "needs_permission":
      return `${name} is connected, but you need permission to use this information here.`;
    case "needs_reconnection":
      return `${name} needs to be reconnected before it can be used.`;
    case "temporarily_unavailable":
      return `${name} is temporarily unavailable. Information from it may be incomplete.`;
    case "unresolved":
      return `I could not confirm whether ${name} is available, so I have not used its information.`;
    case "not_available":
      return `Connecting ${name} would help complete the picture.`;
  }
}

export function displayName(provider: string): string {
  return provider
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Bucket a classified resource into the result shape. */
export function bucketResource(
  result: WorkScopedDiscoveryResult,
  resource: DiscoveredEcosystemResource
): void {
  switch (resource.status) {
    case "available":
      result.available.push(resource);
      break;
    case "needs_permission":
    case "needs_reconnection":
      result.needsPermission.push(resource);
      break;
    case "temporarily_unavailable":
      result.temporarilyUnavailable.push(resource);
      break;
    case "unresolved":
      result.unresolved = result.unresolved || { reason: "policy_unresolved" };
      (result.unresolved.affectedProviders ||= []).push(resource.provider);
      break;
    case "not_available":
      result.missing.push({
        provider: resource.provider,
        name: displayName(resource.provider),
        status: "not_available",
      });
      break;
  }
}

/**
 * Safety invariant for tests and review: a discovery payload must never
 * contain credentials or reusable provider handles.
 */
export function containsNoCredentials(payload: unknown): boolean {
  const text = JSON.stringify(payload);
  return !/nango_connection_id|access_token|refresh_token|client_secret|api[_-]?key|Bearer\s/i.test(
    text
  );
}
