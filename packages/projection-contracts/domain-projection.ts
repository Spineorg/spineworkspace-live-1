/**
 * @spineworkspace/projection-contracts — per-domain projection response.
 *
 * The single shape the Projection Engine emits and every consumer (Platform
 * Board, Activation Hub, Workbench) reads. Consumers must not derive their own
 * freshness or coverage from a label, a hydration time or an availability flag.
 *
 *   coverage is not quality   a domain can be covered and stale
 *   unmet is not a low score  an unmet domain has confidence 0 and no score
 *   unknown is not current    anything that cannot be judged says so
 *
 * Pure and infrastructure-free: runs identically in the Gateway, the engine,
 * the browser and the edge. Snapshots built from this are a rebuildable cache,
 * never truth.
 */

export type DomainCoverageState = "covered" | "unmet" | "unknown";

export type DomainFreshnessState = "current" | "stale" | "unknown";

/** What a consumer should render. `current` is the only state that earns the word. */
export type DomainDisplayState = "current" | "stale" | "unmet" | "unknown";

export type DomainReasonCode =
  | "domain_unmet"
  | "coverage_unknown"
  | "context_hash_missing"
  | "no_owner_timestamp"
  | "owner_timestamp_unparseable"
  | "owner_timestamp_in_future"
  | "no_freshness_window"
  | "expires_at_unparseable"
  | "expired"
  | "superseded_by_invalidation"
  | "contract_violation"
  | "snapshot_unusable";

export interface DomainFreshness {
  state: DomainFreshnessState;
  /**
   * Instant the source owner reported this domain's data, as the owner gave it.
   * Never the time the Gateway or the engine hydrated or composed it.
   */
  ownerReportedAt: string | null;
  /** Instant the engine judged freshness. Staleness is relative to this. */
  evaluatedAt: string;
  /** Freshness window the judgement used, when one applied. */
  windowMs: number | null;
}

export interface DomainProjection {
  /** Context domain id, e.g. `customer`, `commercial`, `support`. */
  domain: string;
  coverage: DomainCoverageState;
  freshness: DomainFreshness;
  /** Digest of the content this domain was composed from. Null unless covered. */
  contextHash: string | null;
  /** Instant after which this domain must not be shown as current. */
  expiresAt: string | null;
  /** 0..1. Exactly 0 when coverage is not `covered`. */
  confidence: number;
  /** Null unless covered. Never a fabricated value for an unmet domain. */
  score: number | null;
  /** Machine reasons for any state other than a clean `covered` + `current`. */
  reasons: DomainReasonCode[];
}

export interface DomainEvidenceInput {
  domain: string;
  /** true = covered, false = unmet, null/undefined = could not be determined. */
  covered: boolean | null | undefined;
  /** When the source owner reported the domain's data. */
  ownerReportedAt?: string | null;
  /** Explicit expiry. Wins over a window-derived one. */
  expiresAt?: string | null;
  /** Freshness window used to derive expiry from `ownerReportedAt`. */
  freshnessWindowMs?: number | null;
  /** Newest invalidation touching this domain. At/after the owner time means stale. */
  invalidatedAt?: string | null;
  contextHash?: string | null;
  confidence?: number | null;
  score?: number | null;
}

/** Tolerated clock skew before an owner timestamp counts as being in the future. */
export const OWNER_TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

function parseInstant(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampUnit(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Evaluate one domain.
 *
 * Freshness is derived from the owner's timestamp, never accepted from a label.
 * A covered domain whose freshness cannot be judged is `unknown`, not `current`.
 */
export function evaluateDomainProjection(
  input: DomainEvidenceInput,
  now: Date = new Date()
): DomainProjection {
  const evaluatedAt = now.toISOString();
  const windowMs =
    typeof input.freshnessWindowMs === "number" &&
    Number.isFinite(input.freshnessWindowMs) &&
    input.freshnessWindowMs > 0
      ? input.freshnessWindowMs
      : null;

  if (input.covered === false) {
    return {
      domain: input.domain,
      coverage: "unmet",
      freshness: { state: "unknown", ownerReportedAt: null, evaluatedAt, windowMs: null },
      contextHash: null,
      expiresAt: null,
      confidence: 0,
      score: null,
      reasons: ["domain_unmet"],
    };
  }

  const ownerReportedAt = nonEmpty(input.ownerReportedAt);

  if (input.covered !== true) {
    return {
      domain: input.domain,
      coverage: "unknown",
      freshness: { state: "unknown", ownerReportedAt, evaluatedAt, windowMs: null },
      contextHash: null,
      expiresAt: null,
      confidence: 0,
      score: null,
      reasons: ["coverage_unknown"],
    };
  }

  // A covered claim with no content digest cannot be verified, so it is not
  // reported as covered. This is what keeps "covered" from being a bare flag.
  const contextHash = nonEmpty(input.contextHash);
  if (!contextHash) {
    return {
      domain: input.domain,
      coverage: "unknown",
      freshness: { state: "unknown", ownerReportedAt, evaluatedAt, windowMs },
      contextHash: null,
      expiresAt: null,
      confidence: 0,
      score: null,
      reasons: ["context_hash_missing"],
    };
  }

  const covered = (
    freshness: DomainFreshness,
    expiresAt: string | null,
    reasons: DomainReasonCode[]
  ): DomainProjection => ({
    domain: input.domain,
    coverage: "covered",
    freshness,
    contextHash,
    expiresAt,
    confidence: clampUnit(input.confidence),
    score: finiteOrNull(input.score),
    reasons,
  });

  const explicitExpiresAt = nonEmpty(input.expiresAt);
  const ownerMs = parseInstant(ownerReportedAt);

  if (!ownerReportedAt) {
    return covered(
      { state: "unknown", ownerReportedAt: null, evaluatedAt, windowMs },
      explicitExpiresAt,
      ["no_owner_timestamp"]
    );
  }
  if (ownerMs === null) {
    return covered(
      { state: "unknown", ownerReportedAt, evaluatedAt, windowMs },
      explicitExpiresAt,
      ["owner_timestamp_unparseable"]
    );
  }
  if (ownerMs > now.getTime() + OWNER_TIMESTAMP_SKEW_MS) {
    return covered(
      { state: "unknown", ownerReportedAt, evaluatedAt, windowMs },
      explicitExpiresAt,
      ["owner_timestamp_in_future"]
    );
  }

  let expiresMs: number | null = null;
  let expiresAt: string | null = null;
  if (explicitExpiresAt) {
    expiresMs = parseInstant(explicitExpiresAt);
    if (expiresMs === null) {
      return covered(
        { state: "unknown", ownerReportedAt, evaluatedAt, windowMs },
        explicitExpiresAt,
        ["expires_at_unparseable"]
      );
    }
    expiresAt = explicitExpiresAt;
  } else if (windowMs !== null) {
    expiresMs = ownerMs + windowMs;
    expiresAt = new Date(expiresMs).toISOString();
  }

  const invalidatedMs = parseInstant(input.invalidatedAt);
  if (invalidatedMs !== null && invalidatedMs >= ownerMs) {
    return covered(
      { state: "stale", ownerReportedAt, evaluatedAt, windowMs },
      expiresAt,
      ["superseded_by_invalidation"]
    );
  }

  if (expiresMs === null) {
    return covered(
      { state: "unknown", ownerReportedAt, evaluatedAt, windowMs },
      null,
      ["no_freshness_window"]
    );
  }

  if (now.getTime() > expiresMs) {
    return covered(
      { state: "stale", ownerReportedAt, evaluatedAt, windowMs },
      expiresAt,
      ["expired"]
    );
  }

  return covered({ state: "current", ownerReportedAt, evaluatedAt, windowMs }, expiresAt, []);
}

/**
 * What a consumer renders for a domain, judged against `now` rather than the
 * moment the snapshot was built. A snapshot that was current when composed can
 * be stale by the time a board reads it; "current" is re-earned on every read.
 */
export function domainDisplayState(
  domain: DomainProjection,
  now: Date = new Date()
): DomainDisplayState {
  if (domain.coverage === "unmet") return "unmet";
  if (domain.coverage === "unknown") return "unknown";

  const nowMs = now.getTime();
  const expiresMs = parseInstant(domain.expiresAt);
  const ownerMs = parseInstant(domain.freshness.ownerReportedAt);
  const windowMs = domain.freshness.windowMs;

  if (domain.freshness.state === "stale") return "stale";
  if (expiresMs !== null && nowMs > expiresMs) return "stale";
  if (ownerMs !== null && windowMs !== null && windowMs > 0 && nowMs - ownerMs > windowMs) {
    return "stale";
  }
  if (domain.freshness.state === "current" && expiresMs !== null) return "current";
  return "unknown";
}

/**
 * Contract violations in a domain a producer emitted. Consumers reject a
 * domain with any violation instead of rendering it.
 */
export function validateDomainProjection(domain: DomainProjection): string[] {
  const violations: string[] = [];
  const nonCovered = domain.coverage !== "covered";

  if (!domain.domain) violations.push("domain id is empty");
  if (!Number.isFinite(domain.confidence) || domain.confidence < 0 || domain.confidence > 1) {
    violations.push("confidence must be a finite number in 0..1");
  }
  if (nonCovered) {
    if (domain.confidence !== 0) violations.push(`${domain.coverage} domain must have confidence 0`);
    if (domain.score !== null) violations.push(`${domain.coverage} domain must have no score`);
    if (domain.contextHash !== null) violations.push(`${domain.coverage} domain must have no contextHash`);
    if (domain.expiresAt !== null) violations.push(`${domain.coverage} domain must have no expiresAt`);
    if (domain.freshness.state !== "unknown") {
      violations.push(`${domain.coverage} domain must have unknown freshness`);
    }
  }
  if (domain.coverage === "unmet" && domain.freshness.ownerReportedAt !== null) {
    violations.push("unmet domain must carry no owner timestamp");
  }
  if (domain.coverage === "covered") {
    if (!domain.contextHash) violations.push("covered domain requires a contextHash");
    if (domain.freshness.state === "current") {
      if (!domain.freshness.ownerReportedAt) {
        violations.push("current freshness requires an owner-reported timestamp");
      }
      if (!domain.expiresAt) violations.push("current freshness requires expiresAt");
    }
  }
  if (domain.freshness.state !== "current" && domain.coverage === "covered" && domain.reasons.length === 0) {
    violations.push(`${domain.freshness.state} freshness requires a reason`);
  }
  return violations;
}

// ---------------------------------------------------------------------------
// Snapshot envelope
// ---------------------------------------------------------------------------

export const PROJECTION_SNAPSHOT_CONTRACT_VERSION = "projection-snapshot.v1" as const;

export interface ProjectionSnapshotResponse {
  contractVersion: typeof PROJECTION_SNAPSHOT_CONTRACT_VERSION;
  snapshotId: string;
  projectionVersion: string;
  stateVersion: string;
  tenantId: string;
  workspaceId: string;
  generatedAt: string;
  /** Earliest expiry across domains that carry one, else generatedAt + ttl. */
  expiresAt: string;
  /** Digest over the per-domain digests, so one value detects any change. */
  contextHash: string;
  domains: DomainProjection[];
  traceId: string;
}

/**
 * Change-detection digest: two FNV-1a passes with distinct offsets. Not
 * cryptographic and not a security boundary; it answers "did the content
 * change", identically in browser and edge.
 */
export function digestContext(input: string): string {
  let high = 0x811c9dc5;
  let low = 0x01000193 ^ 0x9e3779b9;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    high = Math.imul(high ^ code, 0x01000193) >>> 0;
    low = Math.imul(low ^ code, 0x85ebca6b) >>> 0;
  }
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
}

export interface BuildProjectionSnapshotInput {
  snapshotId: string;
  projectionVersion: string;
  stateVersion: string;
  tenantId: string;
  workspaceId: string;
  traceId: string;
  domains: readonly DomainProjection[];
  /** Used only when no domain carries an expiry. */
  fallbackTtlMs?: number;
  now?: Date;
}

const DEFAULT_SNAPSHOT_TTL_MS = 5 * 60 * 1000;

export function buildProjectionSnapshotResponse(
  input: BuildProjectionSnapshotInput
): ProjectionSnapshotResponse {
  const now = input.now ?? new Date();
  const domains = [...input.domains].sort((left, right) => left.domain.localeCompare(right.domain));

  const expiries = domains
    .map((domain) => parseInstant(domain.expiresAt))
    .filter((value): value is number => value !== null);
  const expiresMs =
    expiries.length > 0
      ? Math.min(...expiries)
      : now.getTime() + (input.fallbackTtlMs ?? DEFAULT_SNAPSHOT_TTL_MS);

  return {
    contractVersion: PROJECTION_SNAPSHOT_CONTRACT_VERSION,
    snapshotId: input.snapshotId,
    projectionVersion: input.projectionVersion,
    stateVersion: input.stateVersion,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    generatedAt: now.toISOString(),
    expiresAt: new Date(expiresMs).toISOString(),
    contextHash: digestContext(
      domains.map((domain) => `${domain.domain}:${domain.coverage}:${domain.contextHash ?? "-"}`).join("|")
    ),
    domains,
    traceId: input.traceId,
  };
}

/**
 * Violations in a whole snapshot response. A consumer that gets any should
 * treat the snapshot as unusable and say so, not fall back to a label.
 */
export function validateProjectionSnapshotResponse(
  response: ProjectionSnapshotResponse
): string[] {
  const violations: string[] = [];
  if (response.contractVersion !== PROJECTION_SNAPSHOT_CONTRACT_VERSION) {
    violations.push(`unsupported contractVersion ${String(response.contractVersion)}`);
  }
  if (!response.contextHash) violations.push("snapshot contextHash is empty");
  if (parseInstant(response.expiresAt) === null) violations.push("snapshot expiresAt is unparseable");

  const seen = new Set<string>();
  for (const domain of response.domains) {
    if (seen.has(domain.domain)) violations.push(`duplicate domain ${domain.domain}`);
    seen.add(domain.domain);
    for (const violation of validateDomainProjection(domain)) {
      violations.push(`${domain.domain}: ${violation}`);
    }
  }
  return violations;
}
