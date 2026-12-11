/**
 * Canonical data-quality projection for one workspace.
 *
 * Computed from the canonical intake receipts and admitted entities only. Every number is a count
 * of rows the owner returned for this exact tenant and workspace; absence of a count is a refusal,
 * never a zero.
 */
export const DATA_QUALITY_VERSION = "data-quality.v1" as const;

export interface DataQualityScope {
  tenantId: string;
  workspaceId: string;
  principalId: string;
}

export interface DataQualityEvidence {
  version: typeof DATA_QUALITY_VERSION;
  scope: DataQualityScope;
  observedAt: string;
  totals: {
    currentEntities: number;
    retiredEntities: number;
    intakeEvents: number;
    evolvedEntities: number;
    entitiesWithoutRelationships: number;
  };
  latestIntakeAt: string | null;
}

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export function parseDataQualityEvidence(value: unknown, expected: DataQualityScope): DataQualityEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== DATA_QUALITY_VERSION) return null;
  const scope = record.scope;
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return null;
  const parsedScope = scope as Record<string, unknown>;
  if (
    parsedScope.tenantId !== expected.tenantId ||
    parsedScope.workspaceId !== expected.workspaceId ||
    parsedScope.principalId !== expected.principalId
  )
    return null;
  if (!text(record.observedAt, 40) || !Number.isFinite(Date.parse(record.observedAt))) return null;
  const totals = record.totals;
  if (!totals || typeof totals !== "object" || Array.isArray(totals)) return null;
  const parsedTotals = totals as Record<string, unknown>;
  for (const key of ["currentEntities", "retiredEntities", "intakeEvents", "evolvedEntities", "entitiesWithoutRelationships"]) {
    if (!count(parsedTotals[key])) return null;
  }
  if (record.latestIntakeAt !== null) {
    if (!text(record.latestIntakeAt, 40) || !Number.isFinite(Date.parse(record.latestIntakeAt))) return null;
  }
  return {
    version: DATA_QUALITY_VERSION,
    scope: { tenantId: expected.tenantId, workspaceId: expected.workspaceId, principalId: expected.principalId },
    observedAt: record.observedAt,
    totals: {
      currentEntities: parsedTotals.currentEntities as number,
      retiredEntities: parsedTotals.retiredEntities as number,
      intakeEvents: parsedTotals.intakeEvents as number,
      evolvedEntities: parsedTotals.evolvedEntities as number,
      entitiesWithoutRelationships: parsedTotals.entitiesWithoutRelationships as number,
    },
    latestIntakeAt: record.latestIntakeAt as string | null,
  };
}
