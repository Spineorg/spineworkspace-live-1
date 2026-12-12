/**
 * @spineworkspace/projection-contracts — invalidation, freshness, lineage,
 * source-conflict and canonical-write-authority contracts.
 *
 * These are the contracts that make a projection's relationship to canonical
 * truth auditable:
 *
 *   canonical write → lineage → invalidation event → projection marked stale
 *   → freshness reported with an as-of stamp → queued execution re-evaluated
 *
 * Everything here is pure and infrastructure-free so the same rules run in the
 * Gateway, the projection worker, the pipeline and the browser. No surface may
 * define these shapes locally.
 */

// ---------------------------------------------------------------------------
// Lineage
// ---------------------------------------------------------------------------

/** Per-field provenance carried from the canonical write into the projection. */
export interface ProjectionLineageEvidence {
  field: string;
  sourceConnector: string;
  sourceField: string;
  extractedAt: string;
  confidence?: number;
}

/**
 * The provenance of the canonical version a projection was composed from.
 * A projection without lineage is not evidence of anything.
 */
export interface ProjectionLineage {
  canonicalId: string;
  entityType: string;
  entityVersion: number;
  mappingVersionId: string | null;
  mappingVersionHash: string | null;
  sourceConnector: string | null;
  sourceRecordId: string | null;
  evidenceRefs: ProjectionLineageEvidence[];
  /** Instant the canonical version was committed. */
  writtenAt: string;
  traceId: string;
}

// ---------------------------------------------------------------------------
// Invalidation
// ---------------------------------------------------------------------------

export type ProjectionInvalidationCause =
  | "canonical-write"
  | "source"
  | "mapping"
  | "permission"
  | "work"
  | "approval"
  | "config";

export interface ProjectionInvalidationEvent {
  eventId: string;
  tenantId: string;
  workspaceId?: string;
  cause: ProjectionInvalidationCause;
  entityType?: string;
  /** Canonical id of the changed entity, when the change is entity-scoped. */
  entityId?: string;
  /** Alias kept explicit so callers never have to guess which id they hold. */
  canonicalId?: string;
  entityVersion?: number;
  mappingVersionId?: string;
  occurredAt: string;
  traceId: string;
  lineage?: ProjectionLineage;
}

/**
 * Deterministic cache/state keys an invalidation event supersedes.
 *
 * Keys are derived, never hand-written, so a producer cannot invalidate a
 * narrower set than the change it made. The `projection:<tenant>:…` shape
 * matches the keys already used by the promotion path.
 */
export function deriveProjectionInvalidationKeys(
  event: ProjectionInvalidationEvent
): string[] {
  const base = `projection:${event.tenantId}`;
  const keys = new Set<string>();

  if (event.canonicalId) keys.add(`${base}:entity:${event.canonicalId}`);
  if (event.entityId && event.entityId !== event.canonicalId) {
    keys.add(`${base}:entity:${event.entityId}`);
  }
  if (event.entityType) keys.add(`${base}:type:${event.entityType}`);
  if (event.workspaceId) keys.add(`${base}:workspace:${event.workspaceId}`);

  // These causes change the rules a projection was composed under, so every
  // projection in the tenant is affected regardless of entity scope.
  if (
    event.cause === "config" ||
    event.cause === "mapping" ||
    event.cause === "permission"
  ) {
    keys.add(`${base}:tenant`);
  }

  if (keys.size === 0) keys.add(`${base}:tenant`);
  return [...keys].sort();
}

// ---------------------------------------------------------------------------
// Freshness
// ---------------------------------------------------------------------------

export type ProjectionFreshnessState = "fresh" | "stale" | "unknown";

export type ProjectionFreshnessReason =
  | "current"
  | "superseded_by_invalidation"
  | "ttl_expired"
  | "never_composed"
  | "composed_at_unparseable"
  | "projection_not_registered";

export interface ProjectionFreshness {
  state: ProjectionFreshnessState;
  /**
   * As-of stamp: the instant the projection's content was last composed from
   * canonical truth. Always present for a stale projection that was composed
   * at least once — a consumer must be able to say "this is what we knew at T".
   */
  asOf: string | null;
  /** Instant after which the projection must not be served without recomposition. */
  freshUntil: string | null;
  /** Instant of the newest invalidation that superseded this projection. */
  invalidatedAt: string | null;
  invalidatedBy: ProjectionInvalidationCause | null;
  /** Why the state is what it is. Never a bare boolean. */
  reason: ProjectionFreshnessReason;
  lineage: ProjectionLineage | null;
}

export interface ProjectionFreshnessInput {
  composedAt: string | null;
  freshUntil: string | null;
  invalidations: readonly ProjectionInvalidationEvent[];
  lineage?: ProjectionLineage | null;
  now: Date;
}

function parseInstant(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Evaluate a projection's freshness.
 *
 * An invalidation recorded at or after the composition instant supersedes the
 * projection: read/write ordering at equal timestamps is unknowable, so an
 * equal timestamp counts as superseding.
 */
export function evaluateProjectionFreshness(
  input: ProjectionFreshnessInput
): ProjectionFreshness {
  const lineage = input.lineage ?? null;

  if (!input.composedAt) {
    return {
      state: "unknown",
      asOf: null,
      freshUntil: input.freshUntil,
      invalidatedAt: null,
      invalidatedBy: null,
      reason: "never_composed",
      lineage,
    };
  }

  const composedMs = parseInstant(input.composedAt);
  if (composedMs === null) {
    return {
      state: "unknown",
      asOf: null,
      freshUntil: input.freshUntil,
      invalidatedAt: null,
      invalidatedBy: null,
      reason: "composed_at_unparseable",
      lineage,
    };
  }

  let newest: ProjectionInvalidationEvent | null = null;
  let newestMs = Number.NEGATIVE_INFINITY;
  for (const event of input.invalidations) {
    const occurredMs = parseInstant(event.occurredAt);
    if (occurredMs === null || occurredMs < composedMs) continue;
    if (occurredMs > newestMs) {
      newest = event;
      newestMs = occurredMs;
    }
  }

  if (newest) {
    return {
      state: "stale",
      asOf: input.composedAt,
      freshUntil: input.freshUntil,
      invalidatedAt: newest.occurredAt,
      invalidatedBy: newest.cause,
      reason: "superseded_by_invalidation",
      lineage,
    };
  }

  const freshUntilMs = parseInstant(input.freshUntil);
  if (freshUntilMs !== null && input.now.getTime() > freshUntilMs) {
    return {
      state: "stale",
      asOf: input.composedAt,
      freshUntil: input.freshUntil,
      invalidatedAt: input.freshUntil,
      invalidatedBy: null,
      reason: "ttl_expired",
      lineage,
    };
  }

  return {
    state: "fresh",
    asOf: input.composedAt,
    freshUntil: input.freshUntil,
    invalidatedAt: null,
    invalidatedBy: null,
    reason: "current",
    lineage,
  };
}

// ---------------------------------------------------------------------------
// Source conflicts
// ---------------------------------------------------------------------------

/** One source's claim about one canonical field. */
export interface FieldContribution {
  field: string;
  sourceConnector: string;
  sourceRecordId: string | null;
  value: unknown;
  observedAt: string;
  confidence: number | null;
}

export type SourceConflictState = "open" | "resolved" | "dismissed";

export interface SourceConflictValue {
  sourceConnector: string;
  sourceRecordId: string | null;
  value: unknown;
  observedAt: string;
  confidence: number | null;
}

/**
 * A disagreement between sources about a canonical field.
 *
 * A conflict is a first-class record, not a log line: it is surfaced to
 * retrieval and context quality, and it blocks the silent overwrite that a
 * plain version bump would otherwise perform.
 */
export interface SourceConflict {
  conflictId: string;
  tenantId: string;
  canonicalId: string;
  entityType: string;
  field: string;
  values: SourceConflictValue[];
  detectedAt: string;
  state: SourceConflictState;
  /** Machine reason, e.g. the mapping plane's `state_reason`. */
  reason: string;
  traceId: string;
}

/** FNV-1a — deterministic, dependency-free, identical in browser and edge. */
function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Stable conflict identity: the same tenant/entity/field disagreement keeps one
 * id across re-detections, so a reviewer resolves a conflict rather than a
 * stream of duplicates.
 */
export function conflictIdFor(
  tenantId: string,
  canonicalId: string,
  field: string
): string {
  return `cnf_${stableHash(`${tenantId}|${canonicalId}|${field}`)}`;
}

function normalizeValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value, Object.keys(value as object).sort());
    } catch {
      return String(value);
    }
  }
  return `${typeof value}:${String(value)}`;
}

function toConflictValues(
  contributions: readonly FieldContribution[]
): SourceConflictValue[] {
  return [...contributions]
    .sort((left, right) => {
      const bySource = left.sourceConnector.localeCompare(right.sourceConnector);
      if (bySource !== 0) return bySource;
      return (left.sourceRecordId ?? "").localeCompare(right.sourceRecordId ?? "");
    })
    .map((contribution) => ({
      sourceConnector: contribution.sourceConnector,
      sourceRecordId: contribution.sourceRecordId,
      value: contribution.value,
      observedAt: contribution.observedAt,
      confidence: contribution.confidence,
    }));
}

export interface DetectSourceConflictsInput {
  tenantId: string;
  canonicalId: string;
  entityType: string;
  contributions: readonly FieldContribution[];
  detectedAt: string;
  traceId: string;
}

/**
 * Detect fields where sources disagree.
 *
 * Two contributions from the same source are not a conflict — a source
 * correcting itself is an update. Only distinct sources claiming distinct
 * values for the same canonical field is a conflict.
 */
export function detectSourceConflicts(
  input: DetectSourceConflictsInput
): SourceConflict[] {
  const byField = new Map<string, FieldContribution[]>();
  for (const contribution of input.contributions) {
    const bucket = byField.get(contribution.field);
    if (bucket) bucket.push(contribution);
    else byField.set(contribution.field, [contribution]);
  }

  const conflicts: SourceConflict[] = [];
  for (const [field, contributions] of [...byField.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const sources = new Set(contributions.map((c) => c.sourceConnector));
    if (sources.size < 2) continue;

    const distinctValues = new Set(contributions.map((c) => normalizeValue(c.value)));
    if (distinctValues.size < 2) continue;

    conflicts.push({
      conflictId: conflictIdFor(input.tenantId, input.canonicalId, field),
      tenantId: input.tenantId,
      canonicalId: input.canonicalId,
      entityType: input.entityType,
      field,
      values: toConflictValues(contributions),
      detectedAt: input.detectedAt,
      state: "open",
      reason: `${sources.size} sources disagree on ${field} (${distinctValues.size} distinct values)`,
      traceId: input.traceId,
    });
  }

  return conflicts;
}

/**
 * The mapping plane's own conflict verdict, carried into the same record shape.
 * `source_conflict` is the only state that blocks a canonical write; the other
 * states are recorded by the mapping plane and stay on the ordinary path.
 */
export interface MappingFieldResolutionInput {
  canonicalField: string;
  state: string;
  stateReason: string;
  contributions: readonly FieldContribution[];
}

export interface ConflictsFromMappingInput {
  tenantId: string;
  canonicalId: string;
  entityType: string;
  resolutions: readonly MappingFieldResolutionInput[];
  detectedAt: string;
  traceId: string;
}

export function conflictsFromMappingResolutions(
  input: ConflictsFromMappingInput
): SourceConflict[] {
  return input.resolutions
    .filter((resolution) => resolution.state === "source_conflict")
    .map((resolution) => ({
      conflictId: conflictIdFor(input.tenantId, input.canonicalId, resolution.canonicalField),
      tenantId: input.tenantId,
      canonicalId: input.canonicalId,
      entityType: input.entityType,
      field: resolution.canonicalField,
      values: toConflictValues(resolution.contributions),
      detectedAt: input.detectedAt,
      state: "open" as const,
      reason: resolution.stateReason || "mapping plane reported a source conflict",
      traceId: input.traceId,
    }))
    .sort((left, right) => left.field.localeCompare(right.field));
}

// ---------------------------------------------------------------------------
// Canonical write authority
// ---------------------------------------------------------------------------

export const CANONICAL_WRITE_SCOPE = "spine:canonical:write";

/**
 * Who is asking to write canonical truth.
 *
 * `browser`, `model`, `agent` and `host-mcp` are declared here so the denial is
 * a named, testable outcome rather than an implicit absence of a route.
 */
export type TruthWriteActorKind =
  | "service"
  | "browser"
  | "model"
  | "agent"
  | "host-mcp"
  | "unknown";

export interface TruthWriteGrant {
  id: string;
  scope: string;
  expiresAt?: string | null;
}

export interface TruthWriteActor {
  kind: TruthWriteActorKind;
  id: string;
  /** Verified server-side grant. Never supplied by the caller's own claim. */
  grant?: TruthWriteGrant | null;
}

export type TruthWriteDenialCode =
  | "ACTOR_NOT_PERMITTED"
  | "GRANT_REQUIRED"
  | "GRANT_EXPIRED"
  | "GRANT_SCOPE_MISMATCH";

export interface TruthWriteAuthorityDecision {
  allowed: boolean;
  code: TruthWriteDenialCode | null;
  reason: string;
}

const NON_WRITING_ACTOR_KINDS: ReadonlySet<TruthWriteActorKind> = new Set<TruthWriteActorKind>([
  "browser",
  "model",
  "agent",
  "host-mcp",
  "unknown",
]);

/**
 * Decide whether an actor may write canonical truth.
 *
 * Only a platform service holding an unexpired `spine:canonical:write` grant
 * may write. Browsers, models, agents and host MCP tools never hold it — they
 * act through governed capabilities, and their effects reach truth only after
 * independent readback and reconciliation.
 */
export function evaluateTruthWriteAuthority(
  actor: TruthWriteActor,
  now: Date = new Date()
): TruthWriteAuthorityDecision {
  if (NON_WRITING_ACTOR_KINDS.has(actor.kind)) {
    return {
      allowed: false,
      code: "ACTOR_NOT_PERMITTED",
      reason: `${actor.kind} actors never hold canonical write authority; truth is written only by the canonical writer service`,
    };
  }

  const grant = actor.grant ?? null;
  if (!grant) {
    return {
      allowed: false,
      code: "GRANT_REQUIRED",
      reason: `service ${actor.id} presented no canonical write grant`,
    };
  }

  if (grant.scope !== CANONICAL_WRITE_SCOPE) {
    return {
      allowed: false,
      code: "GRANT_SCOPE_MISMATCH",
      reason: `grant ${grant.id} scope ${grant.scope} does not authorize ${CANONICAL_WRITE_SCOPE}`,
    };
  }

  if (grant.expiresAt) {
    const expiresMs = parseInstant(grant.expiresAt);
    if (expiresMs === null || expiresMs <= now.getTime()) {
      return {
        allowed: false,
        code: "GRANT_EXPIRED",
        reason: `grant ${grant.id} expired at ${grant.expiresAt}`,
      };
    }
  }

  return {
    allowed: true,
    code: null,
    reason: `service ${actor.id} holds ${CANONICAL_WRITE_SCOPE} via grant ${grant.id}`,
  };
}
