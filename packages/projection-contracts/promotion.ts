/**
 * Promotion contract — the one shape every candidate takes on its way from
 * observed context to a durable organizational asset.
 *
 * Canon: ADR-2026-09-04-13 (memory informs truth, promotion decides it),
 * ADR-2026-09-04-14 (four-flow durable business context spine),
 * docs/canonical/07-INGESTION-FOUR-FLOWS-AND-GOVERNED-WRITES.md.
 *
 * Storage does not create truth. Semantic type, provenance, policy, scope,
 * promotion status and source ownership decide authority — never the table a
 * row sits in. Ingestion is capture -> parse -> normalize -> synthesize ->
 * govern -> promote; nothing writes canonical before `promote`.
 */

// ---------------------------------------------------------------------------
// Ingestion stages and triage
// ---------------------------------------------------------------------------

export const INGESTION_STAGES = [
  "capture",
  "parse",
  "normalize",
  "synthesize",
  "govern",
  "promote",
] as const;
export type IngestionStage = (typeof INGESTION_STAGES)[number];

/** The closed triage outcome set. Nothing outside it is a valid triage result. */
export const TRIAGE_OUTCOMES = [
  "NO_OP",
  "HEARTBEAT",
  "UPDATE_CONTEXT",
  "RAISE_SIGNAL",
  "PROMOTION_QUEUE",
  "CREATE_RUN",
  "ESCALATE",
  "BLOCK",
] as const;
export type TriageOutcome = (typeof TRIAGE_OUTCOMES)[number];

export function isTriageOutcome(value: unknown): value is TriageOutcome {
  return typeof value === "string" && (TRIAGE_OUTCOMES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Raw capture — precedes every canonical mutation
// ---------------------------------------------------------------------------

/**
 * Receipt for the immutable raw capture a candidate was derived from. A record
 * with no receipt has no provenance and cannot be promoted.
 */
export interface CaptureReceipt {
  captureId: string;
  /** SHA-256 (hex) of the raw payload as captured, before any parsing. */
  payloadHash: string;
  sourceEventId: string;
  idempotencyKey: string;
  /** Connector cursor / checkpoint the capture advanced to, when the source has one. */
  cursor?: string;
  capturedAt: string;
}

export type CaptureDefect =
  | "CAPTURE_MISSING"
  | "CAPTURE_PAYLOAD_HASH_INVALID"
  | "CAPTURE_SOURCE_EVENT_MISSING"
  | "CAPTURE_IDEMPOTENCY_KEY_MISSING";

const SHA256_HEX = /^[a-f0-9]{64}$/i;

export function validateCaptureReceipt(
  receipt: CaptureReceipt | null | undefined
): CaptureDefect | null {
  if (!receipt || !receipt.captureId) return "CAPTURE_MISSING";
  if (!SHA256_HEX.test(receipt.payloadHash ?? "")) return "CAPTURE_PAYLOAD_HASH_INVALID";
  if (!receipt.sourceEventId) return "CAPTURE_SOURCE_EVENT_MISSING";
  if (!receipt.idempotencyKey) return "CAPTURE_IDEMPOTENCY_KEY_MISSING";
  return null;
}

// ---------------------------------------------------------------------------
// Execution identity — carried by every execution
// ---------------------------------------------------------------------------

export interface ExecutionIdentity {
  traceId: string;
  correlationId: string;
  causationId: string;
  workId: string;
}

export function missingIdentityFields(
  identity: Partial<ExecutionIdentity> | null | undefined
): Array<keyof ExecutionIdentity> {
  const fields: Array<keyof ExecutionIdentity> = [
    "traceId",
    "correlationId",
    "causationId",
    "workId",
  ];
  return fields.filter((field) => !identity?.[field]);
}

// ---------------------------------------------------------------------------
// Promotion queue item
// ---------------------------------------------------------------------------

export const PROMOTION_STATES = [
  "candidate",
  "triaged",
  "awaiting_evidence",
  "awaiting_review",
  "approved",
  "promoted",
  "rejected",
  "deferred",
  "superseded",
  "revoked",
] as const;
export type PromotionState = (typeof PROMOTION_STATES)[number];

/** Organization, Human (private by default), AI continuity (bounded, never canonical by default). */
export const PROMOTION_SCOPES = ["organizational", "human", "ai"] as const;
export type PromotionScope = (typeof PROMOTION_SCOPES)[number];

export const CANDIDATE_TYPES = [
  "fact",
  "evidence",
  "insight",
  "proposal",
  "decision",
  "commitment",
  "policy",
  "schema_asset",
  "signal",
  "memory",
  "outcome",
] as const;
export type CandidateType = (typeof CANDIDATE_TYPES)[number];

export type PromotionFreshness = "current" | "recent" | "stale" | "unknown";
export type PromotionContradictionState =
  | "unchecked"
  | "no_contradiction"
  | "contradicted"
  | "partially_contradicted";
export type PromotionClassification =
  | "public"
  | "internal"
  | "confidential"
  | "restricted"
  | "pii";

/** Who decided. `none` is never sufficient for promotion. */
export type PromotionAuthorityBasis = "none" | "human" | "policy";

export interface PromotionCandidate {
  promotionId: string;
  tenantId: string;
  scope: PromotionScope;
  candidateType: CandidateType;
  sourceRef: string;
  entityRefs: string[];
  workRefs: string[];
  candidateRef: string;
  evidenceRefs: string[];
  confidence: number;
  freshness: PromotionFreshness;
  contradictionState: PromotionContradictionState;
  classification: PromotionClassification;
  authorityRequired: string | null;
  state: PromotionState;
  authorityBasis: PromotionAuthorityBasis;
  /** Reviewer id (human) or policy id (policy) that granted `approved`. */
  authorityRef: string | null;
  capture: CaptureReceipt;
  identity: ExecutionIdentity;
  supersedes?: string;
  supersededBy?: string;
  createdAt: string;
  updatedAt: string;
}

const TRANSITIONS: Record<PromotionState, readonly PromotionState[]> = {
  candidate: ["triaged", "rejected", "deferred"],
  triaged: ["awaiting_evidence", "awaiting_review", "rejected", "deferred"],
  awaiting_evidence: ["awaiting_review", "rejected", "deferred"],
  awaiting_review: ["approved", "rejected", "deferred", "awaiting_evidence"],
  approved: ["promoted", "revoked", "rejected"],
  promoted: ["superseded", "revoked"],
  deferred: ["triaged", "rejected"],
  rejected: [],
  superseded: [],
  revoked: [],
};

export function canTransitionPromotion(from: PromotionState, to: PromotionState): boolean {
  return TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Gate: may this candidate reach canonical (Neon)?
// ---------------------------------------------------------------------------

export type PromotionGateCode =
  | CaptureDefect
  | "IDENTITY_INCOMPLETE"
  | "SCOPE_NOT_ORGANIZATIONAL"
  | "STATE_NOT_PROMOTABLE"
  | "AUTHORITY_NOT_GRANTED"
  | "EVIDENCE_MISSING"
  | "CONTRADICTED"
  | "TENANT_MISMATCH";

export interface PromotionGateResult {
  allowed: boolean;
  code?: PromotionGateCode;
  reason: string;
}

/**
 * Only an organizational-scope candidate that a human or a policy approved,
 * with evidence, no live contradiction, a raw capture and a full execution
 * identity, may reach canonical truth. Human and AI scopes never do.
 */
export function evaluatePromotionForCanonicalWrite(
  candidate: PromotionCandidate | null | undefined,
  expectedTenantId: string
): PromotionGateResult {
  const deny = (code: PromotionGateCode, reason: string): PromotionGateResult => ({
    allowed: false,
    code,
    reason,
  });

  if (!candidate) return deny("STATE_NOT_PROMOTABLE", "no promotion candidate supplied");

  const captureDefect = validateCaptureReceipt(candidate.capture);
  if (captureDefect) return deny(captureDefect, "canonical writes require an immutable raw capture receipt");

  const missing = missingIdentityFields(candidate.identity);
  if (missing.length > 0) {
    return deny("IDENTITY_INCOMPLETE", `execution identity missing: ${missing.join(", ")}`);
  }

  if (candidate.tenantId !== expectedTenantId) {
    return deny("TENANT_MISMATCH", "promotion candidate belongs to a different tenant");
  }
  if (candidate.scope !== "organizational") {
    return deny(
      "SCOPE_NOT_ORGANIZATIONAL",
      `${candidate.scope}-scope candidates never reach canonical truth`
    );
  }
  if (candidate.state !== "approved" && candidate.state !== "promoted") {
    return deny("STATE_NOT_PROMOTABLE", `candidate is ${candidate.state}, not approved`);
  }
  if (candidate.authorityBasis === "none" || !candidate.authorityRef) {
    return deny("AUTHORITY_NOT_GRANTED", "no human or policy authority approved this candidate");
  }
  if (candidate.evidenceRefs.length === 0) {
    return deny("EVIDENCE_MISSING", "a candidate with no evidence cannot become truth");
  }
  if (
    candidate.contradictionState === "contradicted" ||
    candidate.contradictionState === "partially_contradicted"
  ) {
    return deny("CONTRADICTED", "contradiction must be resolved before promotion");
  }

  return { allowed: true, reason: "approved organizational candidate with evidence and capture" };
}
