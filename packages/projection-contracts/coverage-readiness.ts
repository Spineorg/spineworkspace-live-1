/**
 * @spineworkspace/projection-contracts — coverage view and readiness.
 *
 * What the Platform Board and Activation Hub read. Every value on a domain is
 * owner-reported or absent; this module only judges it against `now`.
 *
 *   stale is computed at read time   now > expiresAt, or now - freshnessAt > window
 *   covered and expired is stale     and never counts toward ready
 *   never hydrated is unmet          confidence 0, no hash, no expiry, no timestamp
 *   a domain that breaks the contract does not count toward ready
 *
 * Wire-name mapping (the contract is camelCase):
 *   coverage_state -> coverageState    freshness_at -> freshnessAt
 *   context_hash   -> contextHash      expires_at   -> expiresAt
 *   confidence     -> confidence
 */

import {
  PROJECTION_SNAPSHOT_CONTRACT_VERSION,
  domainDisplayState,
  evaluateDomainProjection,
  validateDomainProjection,
  type DomainCoverageState,
  type DomainDisplayState,
  type DomainProjection,
  type DomainReasonCode,
  type ProjectionSnapshotResponse,
} from "./domain-projection";

export interface DomainCoverageView {
  domain: string;
  coverageState: DomainCoverageState;
  /** What to render, judged at `evaluatedAt`. Only `current` earns the word. */
  displayState: DomainDisplayState;
  /** True only for a covered domain judged stale at `evaluatedAt`. */
  stale: boolean;
  /** True only when `displayState` is `current` and the domain broke no rule. */
  countsTowardReady: boolean;
  /** Owner-reported. Null when unmet or never reported. */
  freshnessAt: string | null;
  /** Owner-reported. Null unless covered. */
  contextHash: string | null;
  /** Owner-reported or derived from the owner timestamp and window. Null unless covered. */
  expiresAt: string | null;
  /** Owner-reported, never invented. Exactly 0 when not covered. */
  confidence: number;
  /** Freshness window the judgement used, when one applied. */
  windowMs: number | null;
  reasons: DomainReasonCode[];
  /** Contract violations in what the producer emitted. Empty when well-formed. */
  violations: string[];
  /** The read-time instant every judgement above is relative to. */
  evaluatedAt: string;
}

export function readDomainCoverage(domain: DomainProjection, now: Date = new Date()): DomainCoverageView {
  const violations = validateDomainProjection(domain);
  const covered = domain.coverage === "covered";
  const judged = domainDisplayState(domain, now);
  const displayState: DomainDisplayState = violations.length > 0 ? "unknown" : judged;
  const stale = covered && violations.length === 0 && displayState === "stale";

  const reasons = new Set<DomainReasonCode>(domain.reasons);
  if (stale && !reasons.has("superseded_by_invalidation")) reasons.add("expired");
  if (violations.length > 0) reasons.add("contract_violation");

  return {
    domain: domain.domain,
    coverageState: domain.coverage,
    displayState,
    stale,
    countsTowardReady: displayState === "current",
    freshnessAt: domain.coverage === "unmet" ? null : domain.freshness.ownerReportedAt,
    contextHash: covered ? domain.contextHash : null,
    expiresAt: covered ? domain.expiresAt : null,
    confidence: covered ? domain.confidence : 0,
    windowMs: domain.freshness.windowMs,
    reasons: [...reasons],
    violations,
    evaluatedAt: now.toISOString(),
  };
}

/** A domain that was never hydrated: unmet, confidence 0, nothing the owner did not report. */
export function neverHydratedDomain(domain: string, now: Date = new Date()): DomainProjection {
  return evaluateDomainProjection({ domain, covered: false }, now);
}

export interface ReadinessOptions {
  /**
   * Domains that must be current for the workspace to be ready. A required
   * domain absent from the input is unmet. Defaults to every domain supplied.
   */
  requiredDomains?: readonly string[];
  now?: Date;
}

export interface ProjectionReadiness {
  /** True only when at least one domain is required and every required domain is current. */
  ready: boolean;
  evaluatedAt: string;
  required: number;
  current: number;
  stale: number;
  unmet: number;
  unknown: number;
  /** Required domains that do not count toward ready. */
  blocking: string[];
  /** Required domains first (requested order), then any extra supplied domains. */
  domains: DomainCoverageView[];
  /** Duplicate ids and, for a snapshot, envelope problems. Any entry means not ready. */
  violations: string[];
}

export function assessDomainReadiness(
  domains: readonly DomainProjection[],
  options: ReadinessOptions = {}
): ProjectionReadiness {
  const now = options.now ?? new Date();
  const violations: string[] = [];

  const byId = new Map<string, DomainProjection>();
  const duplicates = new Set<string>();
  for (const domain of domains) {
    if (byId.has(domain.domain)) duplicates.add(domain.domain);
    else byId.set(domain.domain, domain);
  }
  for (const id of duplicates) violations.push(`duplicate domain ${id}`);

  const required = [...new Set(options.requiredDomains ?? domains.map((domain) => domain.domain))];
  const requiredSet = new Set(required);

  const views: DomainCoverageView[] = required.map((id) => {
    const view = readDomainCoverage(byId.get(id) ?? neverHydratedDomain(id, now), now);
    // Two producers disagreeing about one domain: neither is believed.
    return duplicates.has(id)
      ? { ...view, displayState: "unknown", stale: false, countsTowardReady: false }
      : view;
  });
  for (const domain of byId.values()) {
    if (!requiredSet.has(domain.domain)) views.push(readDomainCoverage(domain, now));
  }

  const requiredViews = views.slice(0, required.length);
  const tally = (state: DomainDisplayState) =>
    requiredViews.filter((view) => view.displayState === state).length;
  const blocking = requiredViews.filter((view) => !view.countsTowardReady).map((view) => view.domain);

  return {
    ready: required.length > 0 && blocking.length === 0 && violations.length === 0,
    evaluatedAt: now.toISOString(),
    required: required.length,
    current: tally("current"),
    stale: tally("stale"),
    unmet: tally("unmet"),
    unknown: tally("unknown"),
    blocking,
    domains: views,
    violations,
  };
}

/**
 * Readiness of a whole snapshot. The envelope is judged first: an unsupported
 * contract version or an expired snapshot is not ready regardless of its domains.
 */
export function assessSnapshotReadiness(
  snapshot: ProjectionSnapshotResponse,
  options: ReadinessOptions = {}
): ProjectionReadiness {
  const now = options.now ?? new Date();
  const readiness = assessDomainReadiness(snapshot.domains, { ...options, now });

  const envelope: string[] = [];
  if (snapshot.contractVersion !== PROJECTION_SNAPSHOT_CONTRACT_VERSION) {
    envelope.push(`unsupported contractVersion ${String(snapshot.contractVersion)}`);
  }
  const expiresMs = Date.parse(snapshot.expiresAt);
  if (!Number.isFinite(expiresMs)) envelope.push("snapshot expiresAt is unparseable");
  else if (now.getTime() > expiresMs) envelope.push("snapshot expired");

  if (envelope.length === 0) return readiness;
  return { ...readiness, ready: false, violations: [...readiness.violations, ...envelope] };
}
