/**
 * Projection Engine — coverage-driven projection eligibility.
 *
 * Enforces that comprehensive projection names are substantiated by tenant
 * context-domain coverage, not connector count or fetch checklists.
 */

export {
  ACCOUNT_360_COVERAGE_CONTRACT,
  capabilityIdToContextDomains,
  evaluateProjectionCoverage,
  projectionClaimIsSubstantiated,
  type ContextDomainEvidence,
  type ContextDomainId,
  type ProjectionCoverageContract,
  type ProjectionCoverageEvaluation,
  type ProjectionEligibilityState,
} from "@spineworkspace/context-contracts";

import {
  ACCOUNT_360_COVERAGE_CONTRACT,
  evaluateProjectionCoverage,
  type ProjectionCoverageContract,
  type ProjectionCoverageEvaluation,
} from "@spineworkspace/context-contracts";

import type { Capability } from "../types";

const ACTIVE_CAPABILITY_STATUSES = new Set([
  "available",
  "configured",
  "active",
  "degraded",
]);

function effectiveCapabilityIds(capabilities: Capability[]): string[] {
  return capabilities
    .filter((c) => ACTIVE_CAPABILITY_STATUSES.has(c.status))
    .map((c) => c.id)
    .filter(Boolean);
}

export interface EvaluateProjectionCoverageInput {
  projectionId: string;
  capabilities: Capability[];
  normalizedDomains?: import("@spineworkspace/context-contracts").ContextDomainId[];
}

export function contractForProjection(projectionId: string): ProjectionCoverageContract | null {
  const normalized = projectionId.replace(/^view:/, "").toLowerCase();
  if (normalized === "account-360" || normalized === "account360" || normalized.includes("account-360")) {
    return ACCOUNT_360_COVERAGE_CONTRACT;
  }
  return null;
}

/**
 * Resolve coverage for a Workbench projection. Returns null when no contract applies.
 */
export function evaluateWorkbenchProjectionCoverage(
  input: EvaluateProjectionCoverageInput
): ProjectionCoverageEvaluation | null {
  const contract = contractForProjection(input.projectionId);
  if (!contract) return null;
  return evaluateProjectionCoverage(contract, {
    capabilityIds: effectiveCapabilityIds(input.capabilities),
    normalizedDomains: input.normalizedDomains,
  });
}
