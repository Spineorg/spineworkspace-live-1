/**
 * Context quality — what a retrieved context bundle can and cannot support.
 *
 * A bundle that silently omits a field, a metric, a domain or a mapping is
 * worse than one that says so: the consumer cannot tell "no data" from "we
 * never resolved it". This evaluator turns the evidence a bundle carries into
 * an explicit quality report covering entity mappings, lineage, coverage,
 * freshness, field and metric availability, and open source conflicts.
 *
 * Pure and infrastructure-free so the Gateway, the context-fetch worker and
 * the Twin all grade a bundle by the same rules.
 */

import type { ProjectionLineage, SourceConflict } from "@spineworkspace/projection-contracts";

export type ContextQualityState =
  | "complete"
  | "partial"
  | "stale"
  | "conflicted"
  | "unavailable";

export type ContextMappingState =
  | "resolved"
  | "unmapped"
  | "source_conflict"
  | "pending_promotion"
  | "stale"
  | "unverified"
  | "missing"
  | "invalid";

export interface ContextEntityQualityInput {
  canonicalId: string;
  entityType: string;
  /** Mapping version the entity was resolved through; null when unmapped. */
  mappingVersionId: string | null;
  mappingState: ContextMappingState;
  lineage: ProjectionLineage | null;
  /** Canonical fields the consumer asked for. */
  requestedFields: string[];
  /** Canonical fields the bundle actually carries. */
  availableFields: string[];
  /** As-of stamp of the entity version the bundle carries. */
  asOf: string | null;
  stale: boolean;
}

export interface ContextMetricQualityInput {
  metricId: string;
  available: boolean;
  asOf: string | null;
  stale: boolean;
  reason?: string;
}

export interface ContextQualityInput {
  tenantId: string;
  workspaceId: string | null;
  requestedDomains: string[];
  presentDomains: string[];
  entities: ContextEntityQualityInput[];
  metrics: ContextMetricQualityInput[];
  conflicts: SourceConflict[];
  evaluatedAt: string;
}

export interface ContextEntityQuality {
  canonicalId: string;
  entityType: string;
  mappingState: ContextMappingState;
  mappingVersionId: string | null;
  lineage: ProjectionLineage | null;
  missingFields: string[];
  asOf: string | null;
  stale: boolean;
}

export interface ContextCoverage {
  requestedDomains: string[];
  presentDomains: string[];
  missingDomains: string[];
  /** Present / requested, 0 when nothing was requested. */
  ratio: number;
}

export interface ContextMetricQuality {
  available: string[];
  unavailable: string[];
  stale: string[];
}

export interface ContextQualityReport {
  tenantId: string;
  workspaceId: string | null;
  state: ContextQualityState;
  evaluatedAt: string;
  coverage: ContextCoverage;
  entities: ContextEntityQuality[];
  /** Entities the bundle carries without a resolved mapping. */
  unmappedEntityIds: string[];
  staleEntityIds: string[];
  /** canonicalId → requested fields the bundle does not carry. */
  missingFields: Record<string, string[]>;
  metrics: ContextMetricQuality;
  /** Open conflicts that touch this bundle. */
  conflicts: SourceConflict[];
  /** Human-readable reasons, in precedence order. Never empty for a non-complete state. */
  reasons: string[];
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

/**
 * Grade a context bundle.
 *
 * Precedence: unavailable > conflicted > stale > partial > complete. A bundle
 * that carries no evidence at all is unavailable, not complete — an empty
 * result is not a verified empty answer.
 */
export function evaluateContextQuality(input: ContextQualityInput): ContextQualityReport {
  const requestedDomains = uniqueSorted(input.requestedDomains);
  const presentDomains = uniqueSorted(input.presentDomains);
  const missingDomains = requestedDomains.filter(
    (domain) => !presentDomains.includes(domain)
  );

  const entities: ContextEntityQuality[] = input.entities
    .map((entity) => {
      const available = new Set(entity.availableFields);
      return {
        canonicalId: entity.canonicalId,
        entityType: entity.entityType,
        mappingState: entity.mappingState,
        mappingVersionId: entity.mappingVersionId,
        lineage: entity.lineage,
        missingFields: uniqueSorted(
          entity.requestedFields.filter((field) => !available.has(field))
        ),
        asOf: entity.asOf,
        stale: entity.stale,
      };
    })
    .sort((left, right) => left.canonicalId.localeCompare(right.canonicalId));

  const unmappedEntityIds = entities
    .filter((entity) => entity.mappingState !== "resolved")
    .map((entity) => entity.canonicalId);
  const staleEntityIds = entities
    .filter((entity) => entity.stale)
    .map((entity) => entity.canonicalId);

  const missingFields: Record<string, string[]> = {};
  for (const entity of entities) {
    if (entity.missingFields.length > 0) {
      missingFields[entity.canonicalId] = entity.missingFields;
    }
  }

  const metrics: ContextMetricQuality = {
    available: uniqueSorted(
      input.metrics.filter((metric) => metric.available).map((metric) => metric.metricId)
    ),
    unavailable: uniqueSorted(
      input.metrics.filter((metric) => !metric.available).map((metric) => metric.metricId)
    ),
    stale: uniqueSorted(
      input.metrics.filter((metric) => metric.available && metric.stale).map((m) => m.metricId)
    ),
  };

  const openConflicts = input.conflicts.filter((conflict) => conflict.state === "open");

  const reasons: string[] = [];
  let state: ContextQualityState = "complete";

  if (entities.length === 0 && input.metrics.length === 0) {
    state = "unavailable";
    reasons.push("bundle carries no entity or metric evidence");
  } else if (openConflicts.length > 0) {
    state = "conflicted";
    reasons.push(
      `${openConflicts.length} open source conflict(s) on ${uniqueSorted(
        openConflicts.map((conflict) => conflict.field)
      ).join(", ")}`
    );
  } else if (staleEntityIds.length > 0 || metrics.stale.length > 0) {
    state = "stale";
    if (staleEntityIds.length > 0) {
      reasons.push(`${staleEntityIds.length} entity projection(s) superseded`);
    }
    if (metrics.stale.length > 0) {
      reasons.push(`${metrics.stale.length} metric(s) past their as-of window`);
    }
  } else if (
    missingDomains.length > 0 ||
    unmappedEntityIds.length > 0 ||
    Object.keys(missingFields).length > 0 ||
    metrics.unavailable.length > 0
  ) {
    state = "partial";
    if (missingDomains.length > 0) {
      reasons.push(`missing context domains: ${missingDomains.join(", ")}`);
    }
    if (unmappedEntityIds.length > 0) {
      reasons.push(`${unmappedEntityIds.length} entity(ies) without a resolved mapping`);
    }
    if (Object.keys(missingFields).length > 0) {
      reasons.push(
        `${Object.keys(missingFields).length} entity(ies) missing requested fields`
      );
    }
    if (metrics.unavailable.length > 0) {
      reasons.push(`unavailable metrics: ${metrics.unavailable.join(", ")}`);
    }
  }

  return {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    state,
    evaluatedAt: input.evaluatedAt,
    coverage: {
      requestedDomains,
      presentDomains,
      missingDomains,
      ratio: requestedDomains.length === 0 ? 0 : presentDomains.length / requestedDomains.length,
    },
    entities,
    unmappedEntityIds,
    staleEntityIds,
    missingFields,
    metrics,
    conflicts: openConflicts,
    reasons,
  };
}
