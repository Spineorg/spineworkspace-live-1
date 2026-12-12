export interface IdentityResolutionRecord {
  tenantId: string;
  entityType: string;
  sourceSystem: string;
  externalId: string;
  email?: string;
  domain?: string;
  phone?: string;
  name?: string;
}

export type IdentityResolutionDecision =
  | {
      kind: "deterministic_link";
      confidence: 1;
      matchedFields: ["source_record"];
      reason: "existing_tenant_source_mapping";
    }
  | {
      kind: "review";
      confidence: number;
      matchedFields: string[];
      reason: "cross_source_identifier_match";
    }
  | {
      kind: "distinct";
      confidence: number;
      matchedFields: string[];
      reason:
        | "tenant_scope_mismatch"
        | "entity_type_mismatch"
        | "same_source_different_record"
        | "insufficient_deterministic_evidence";
    };

function normalized(value?: string): string {
  return value?.trim().toLowerCase() ?? "";
}

/**
 * Identity resolution policy for canonical candidates.
 *
 * Names never establish identity. Only an existing tenant-scoped source
 * mapping links automatically. Cross-source identifiers create a review
 * candidate; a model or fuzzy score cannot mutate canonical truth.
 */
export function decideIdentityResolution(
  incoming: IdentityResolutionRecord,
  existing: IdentityResolutionRecord
): IdentityResolutionDecision {
  if (incoming.tenantId !== existing.tenantId) {
    return { kind: "distinct", confidence: 0, matchedFields: [], reason: "tenant_scope_mismatch" };
  }
  if (incoming.entityType !== existing.entityType) {
    return { kind: "distinct", confidence: 0, matchedFields: [], reason: "entity_type_mismatch" };
  }

  if (
    incoming.sourceSystem === existing.sourceSystem &&
    incoming.externalId === existing.externalId
  ) {
    return {
      kind: "deterministic_link",
      confidence: 1,
      matchedFields: ["source_record"],
      reason: "existing_tenant_source_mapping",
    };
  }
  if (incoming.sourceSystem === existing.sourceSystem) {
    return {
      kind: "distinct",
      confidence: 0,
      matchedFields: [],
      reason: "same_source_different_record",
    };
  }

  const matchedFields: string[] = [];
  if (normalized(incoming.email) && normalized(incoming.email) === normalized(existing.email)) {
    matchedFields.push("email");
  }
  if (normalized(incoming.domain) && normalized(incoming.domain) === normalized(existing.domain)) {
    matchedFields.push("domain");
  }
  if (normalized(incoming.phone) && normalized(incoming.phone) === normalized(existing.phone)) {
    matchedFields.push("phone");
  }

  const confidence = Math.min(
    0.99,
    (matchedFields.includes("email") ? 0.55 : 0) +
      (matchedFields.includes("domain") ? 0.3 : 0) +
      (matchedFields.includes("phone") ? 0.25 : 0)
  );
  if (confidence >= 0.7) {
    return {
      kind: "review",
      confidence,
      matchedFields,
      reason: "cross_source_identifier_match",
    };
  }
  return {
    kind: "distinct",
    confidence,
    matchedFields,
    reason: "insufficient_deterministic_evidence",
  };
}
