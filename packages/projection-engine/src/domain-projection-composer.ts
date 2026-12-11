/**
 * Projection Engine — per-domain projection composer.
 *
 * Turns coverage evidence and source-owner reports into the one
 * `DomainProjection[]` shape every consumer reads. The engine owns the
 * judgement: coverage comes from evidence, freshness comes from the owner's own
 * timestamp, and anything that cannot be judged is reported as unknown.
 *
 * A source owner that has not reported a timestamp yields a covered domain
 * with unknown freshness. The engine never substitutes its own hydration or
 * composition time for the owner's.
 */

import {
  buildProjectionSnapshotResponse,
  digestContext,
  evaluateDomainProjection,
  type DomainProjection,
  type ProjectionSnapshotResponse,
} from "@spineworkspace/projection-contracts";
import { domainsFromCapabilityIds, type ContextDomainId } from "@spineworkspace/context-contracts";

export type {
  DomainCoverageState,
  DomainDisplayState,
  DomainFreshness,
  DomainFreshnessState,
  DomainProjection,
  DomainReasonCode,
  ProjectionSnapshotResponse,
} from "@spineworkspace/projection-contracts";
export {
  domainDisplayState,
  validateDomainProjection,
  validateProjectionSnapshotResponse,
} from "@spineworkspace/projection-contracts";

export const CONTEXT_DOMAIN_IDS: readonly ContextDomainId[] = [
  "customer",
  "commercial",
  "support",
  "communications",
  "product_usage",
  "work",
  "outcomes",
];

/** What a source owner reports about one domain. Every field is the owner's. */
export interface DomainSourceReport {
  domain: ContextDomainId;
  /** When the owner reported the data. Never the engine's own time. */
  ownerReportedAt?: string | null;
  /** Owner-declared freshness window. The engine invents no default. */
  freshnessWindowMs?: number | null;
  /** Explicit owner expiry. Wins over the window. */
  expiresAt?: string | null;
  /** Newest invalidation touching this domain. */
  invalidatedAt?: string | null;
  /** Owner-reported confidence, 0..1. Absent means 0, not a guess. */
  confidence?: number | null;
  score?: number | null;
  capabilityIds?: readonly string[];
  normalizedContextKeys?: readonly string[];
}

export interface ComposeDomainProjectionsInput {
  /** Capabilities that substantiate domains for this tenant. */
  capabilityIds: readonly string[];
  /**
   * Whether the evidence source answered. When false no domain can be called
   * unmet, because absence of an answer is not absence of coverage.
   */
  evidenceResolved: boolean;
  reports?: readonly DomainSourceReport[];
  domains?: readonly ContextDomainId[];
  now?: Date;
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

export function composeDomainProjections(input: ComposeDomainProjectionsInput): DomainProjection[] {
  const now = input.now ?? new Date();
  const byCapability = domainsFromCapabilityIds(input.capabilityIds);
  const domains = input.domains ?? CONTEXT_DOMAIN_IDS;

  return domains.map((domain) => {
    const report = input.reports?.find((candidate) => candidate.domain === domain);
    const capabilityIds = sortedUnique([
      ...(byCapability.get(domain) ?? []),
      ...(report?.capabilityIds ?? []),
    ]);
    const contextKeys = sortedUnique(report?.normalizedContextKeys ?? []);

    const covered = !input.evidenceResolved
      ? null
      : capabilityIds.length > 0 || contextKeys.length > 0;

    // Digest of what substantiates the domain plus the owner's report time, so
    // a new owner report or a changed evidence set changes the hash.
    const contextHash = covered
      ? digestContext(
          [domain, capabilityIds.join(","), contextKeys.join(","), report?.ownerReportedAt ?? ""].join("|")
        )
      : null;

    return evaluateDomainProjection(
      {
        domain,
        covered,
        ownerReportedAt: report?.ownerReportedAt ?? null,
        expiresAt: report?.expiresAt ?? null,
        freshnessWindowMs: report?.freshnessWindowMs ?? null,
        invalidatedAt: report?.invalidatedAt ?? null,
        contextHash,
        confidence: report?.confidence ?? null,
        score: report?.score ?? null,
      },
      now
    );
  });
}

export interface ComposeSnapshotInput extends ComposeDomainProjectionsInput {
  snapshotId: string;
  projectionVersion: string;
  stateVersion: string;
  tenantId: string;
  workspaceId: string;
  traceId: string;
}

export function composeProjectionSnapshot(input: ComposeSnapshotInput): ProjectionSnapshotResponse {
  const now = input.now ?? new Date();
  return buildProjectionSnapshotResponse({
    snapshotId: input.snapshotId,
    projectionVersion: input.projectionVersion,
    stateVersion: input.stateVersion,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    traceId: input.traceId,
    domains: composeDomainProjections({ ...input, now }),
    now,
  });
}
