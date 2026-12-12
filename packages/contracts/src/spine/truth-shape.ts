/**
 * What Spine SSOT (truth) is — and is not.
 *
 * Truth is meaningful canonical entities, relationships, and work-relevant
 * state derived from tools — not a full extract or mirror of a provider API.
 * Raw provider payloads remain evidence / cache; they do not become truth by copy.
 */

/** Canonical shapes that may be promoted to truth-bearing Spine records. */
export type CanonicalTruthShape =
  | "entity"
  | "relationship"
  | "work_state"
  | "timeline_event"
  | "governed_outcome";

/** Non-truth shapes — must not be written as canonical SSOT without normalization. */
export type NonTruthPayloadKind =
  | "raw_tool_extract"
  | "provider_api_page"
  | "unscoped_bulk_sync"
  | "model_inference";

export interface SpineTruthRecordMeta {
  truthShape: CanonicalTruthShape;
  /** User/work need this record serves (intent anchor), not the tool name alone. */
  userNeedHint?: string;
  /** Entity spine ids this truth binds to. */
  entityRefs?: string[];
  /** Relationship types/edges materialized from normalization. */
  relationshipRefs?: string[];
  sourceEvidenceRefs?: string[];
}

export function isCanonicalTruthShape(value: string): value is CanonicalTruthShape {
  return (
    value === "entity" ||
    value === "relationship" ||
    value === "work_state" ||
    value === "timeline_event" ||
    value === "governed_outcome"
  );
}

/** Reject bulk tool dumps masquerading as truth writes. */
export function assertNotRawToolExtract(meta: {
  truthShape?: string;
  nonTruthKind?: string;
}): { ok: true } | { ok: false; reason: string } {
  if (meta.nonTruthKind === "raw_tool_extract" || meta.nonTruthKind === "provider_api_page") {
    return {
      ok: false,
      reason: "SSOT rejects raw tool extracts; normalize to entities and relationships first.",
    };
  }
  if (meta.truthShape && !isCanonicalTruthShape(meta.truthShape)) {
    return { ok: false, reason: `Invalid truth shape: ${meta.truthShape}` };
  }
  return { ok: true };
}
