import { ROOT_CONCEPTS } from "./entities.js";

export type CanonicalObjectKind =
  | "entity"
  | "relationship"
  | "relationship_role"
  | "external_identity"
  | "event"
  | "state"
  | "signal"
  | "decision"
  | "proposal"
  | "evidence"
  | "knowledge"
  | "memory";

export interface CanonicalObjectDefinition {
  id: string;
  kind: CanonicalObjectKind;
  hasDurableIdentity: boolean;
  hasLifecycle: boolean;
  sourceTypes: string[];
  version: number;
}

export interface CanonicalObjectCandidate extends Omit<CanonicalObjectDefinition, "kind"> {
  candidateTypeName: string;
}

const NON_ROOT_OBJECT_KIND_BY_CANDIDATE_NAME: Record<string, CanonicalObjectKind> = {
  relationship: "relationship",
  customer: "relationship_role",
  prospect: "relationship_role",
  vendor: "relationship_role",
  partner: "relationship_role",
  employee: "relationship_role",
  "external identity": "external_identity",
  "meeting occurred": "event",
  event: "event",
  "pipeline stage": "state",
  state: "state",
  "health score": "signal",
  signal: "signal",
  decision: "decision",
  "twin recommendation": "proposal",
  proposal: "proposal",
  "source record": "evidence",
  evidence: "evidence",
  knowledge: "knowledge",
  memory: "memory",
};

function normalizeCandidateTypeName(candidateTypeName: string): string {
  return candidateTypeName.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function getCanonicalRootKind(sourceType: string): CanonicalObjectKind | undefined {
  return Object.values(ROOT_CONCEPTS).find((definition) =>
    definition.sourceTypes.some((alias) => normalizeCandidateTypeName(alias) === sourceType)
  )?.kind;
}

/**
 * Maps an explicitly recognized source noun to its canonical object kind.
 * Unrecognized nouns must be classified by a mapping owner; they never default
 * to entities.
 */
export function classify(candidateTypeName: string): CanonicalObjectKind {
  const normalizedName = normalizeCandidateTypeName(candidateTypeName);

  // Explicit non-root classifications (relationship_role, event, signal, etc.)
  // take precedence over root concept matching. This ensures that terms like
  // "Customer", "Employee", "Prospect" classify as relationship_role even
  // when a root concept with that sourceType exists.
  const nonRoot = NON_ROOT_OBJECT_KIND_BY_CANDIDATE_NAME[normalizedName];
  if (nonRoot) return nonRoot;

  const kind = getCanonicalRootKind(normalizedName);

  if (!kind) {
    throw new Error(`No canonical object kind is registered for "${candidateTypeName}"`);
  }

  return kind;
}

export function createCanonicalObjectDefinition(
  candidate: CanonicalObjectCandidate
): CanonicalObjectDefinition {
  const { candidateTypeName, ...definition } = candidate;

  return {
    ...definition,
    kind: classify(candidateTypeName),
  };
}
