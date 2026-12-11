/**
 * Unified memory contract.
 *
 * Three ownership categories, independent of any service, role, model or host:
 *   user           - one person's preferences, notes, context and continuity
 *   organizational - governed institutional knowledge for one tenant
 *   agentic        - bounded run/Work continuity of one agent, on behalf of a user or the organization
 *
 * Ownership never changes with a role. A role may change *authorization* (an audience may be
 * role-based) and *relevance*, but memory does not move, vanish or change category when a
 * role changes. Unified memory is not universally readable memory: every read is decided by
 * `evaluateMemoryAccess`, and an empty audience means nobody but the owner.
 *
 * This is a classification and access layer. It names no physical store and activates no
 * reserved schema. Existing owners keep persistence and promotion; see `toFiveScope` and
 * `MEMORY_CLASS_NAMESPACE_SCOPE` for the projection onto them. `provenance.origin` and
 * `provenance.accessPath` record which service or host handled a record and are never an
 * access, routing or ownership input.
 */

export const MEMORY_CLASSES = ["user", "organizational", "agentic"] as const;
export type MemoryClass = (typeof MEMORY_CLASSES)[number];

export const MEMORY_CONTENT_TYPES = [
  "preference",
  "note",
  "context",
  "decision",
  "learning",
  "checkpoint",
  "plan",
  "observation",
  "result",
  "conversation",
  "episode",
] as const;
export type MemoryContentType = (typeof MEMORY_CONTENT_TYPES)[number];

export const MEMORY_SENSITIVITIES = ["public", "internal", "confidential", "restricted"] as const;
export type MemorySensitivity = (typeof MEMORY_SENSITIVITIES)[number];

/** candidate = awaiting review; superseded/expired/revoked/deleted are never served. */
export const MEMORY_LIFECYCLES = ["candidate", "active", "superseded", "expired", "revoked", "deleted"] as const;
export type MemoryLifecycle = (typeof MEMORY_LIFECYCLES)[number];

export const MEMORY_RETENTIONS = ["ephemeral", "bounded", "standing"] as const;
export type MemoryRetention = (typeof MEMORY_RETENTIONS)[number];

export const MEMORY_CONFIDENCE_LEVELS = ["asserted", "inferred", "evidenced", "reviewed"] as const;
export type MemoryConfidenceLevel = (typeof MEMORY_CONFIDENCE_LEVELS)[number];

export type MemoryOwner =
  | { class: "user"; principalId: string }
  | { class: "organizational" }
  | {
      class: "agentic";
      agentId: string;
      workId: string;
      onBehalfOf: { class: "user"; principalId: string } | { class: "organizational" };
    };

/** Explicit grants. There is no implicit "everyone": an empty audience reaches only the owner. */
export type MemoryAudience =
  | { kind: "tenant" }
  | { kind: "principal"; principalId: string }
  | { kind: "group"; groupId: string }
  | { kind: "role"; role: string }
  | { kind: "work"; workId: string };

export interface MemoryClassification {
  contentType: MemoryContentType;
  sensitivity: MemorySensitivity;
  lifecycle: MemoryLifecycle;
  retention: { policy: MemoryRetention; expiresAt?: string };
  freshness: { observedAt: string; staleAfter?: string };
  confidence: { level: MemoryConfidenceLevel; evidenceRefs: string[] };
}

export interface PromotionReceipt {
  receiptId: string;
  tenantId: string;
  decision: "accepted" | "rejected";
  reviewedBy: string;
  reviewerKind: "human" | "automated";
  reviewedAt: string;
  /** Reference into the accepted promotion owner's queue; this contract does not own that queue. */
  queueRef: string;
}

export interface MemoryRecord {
  /** Stable identifier of this version. */
  memoryId: string;
  /** Stable across versions; supersession keeps it. */
  lineageId: string;
  version: number;
  tenantId: string;
  owner: MemoryOwner;
  classification: MemoryClassification;
  audience: MemoryAudience[];
  related: { entityIds: string[]; workIds: string[] };
  provenance: { origin?: string; accessPath?: string; runId?: string; capturedBy?: string };
  /** Source ids (memory ids or external source ids) whose permission this record depends on. */
  derivedFrom: string[];
  supersedes?: string;
  promotion?: PromotionReceipt & { fromMemoryId: string };
  /** null only for a deleted tombstone. */
  body: string | null;
  /** Content hash for deduplication; empty only for a tombstone. */
  contentHash: string;
  createdAt: string;
}

/** What an anchor or a run record carries: a pointer, never an access decision. */
export interface MemoryRef {
  memoryId: string;
  lineageId: string;
  version: number;
  class: MemoryClass;
}

export function memoryRefOf(record: MemoryRecord): MemoryRef {
  return {
    memoryId: record.memoryId,
    lineageId: record.lineageId,
    version: record.version,
    class: record.owner.class,
  };
}

export function memoryClassesUsed(items: readonly { memory?: MemoryRef }[]): MemoryClass[] {
  const used = new Set<MemoryClass>();
  for (const item of items) if (item.memory) used.add(item.memory.class);
  return MEMORY_CLASSES.filter((c) => used.has(c));
}

/** The only identity fields memory access may read. Roles and groups feed audiences, never ownership. */
export interface MemoryReader {
  tenantId: string;
  principalId: string;
  agentId?: string;
  roles?: string[];
  groups?: string[];
  workIds?: string[];
}

export type MemoryDenial = "cross_tenant" | "lifecycle" | "expired" | "sensitivity" | "not_audience";
export type MemoryAccessDecision = { allow: true } | { allow: false; reason: MemoryDenial };

export interface MemoryAccessOptions {
  /** Highest sensitivity the caller may read. Defaults to "confidential"; "restricted" is opt-in. */
  ceiling?: MemorySensitivity;
  /** Governance surfaces only. Context assembly never sets this. */
  includeCandidates?: boolean;
}

const SENSITIVITY_RANK: Record<MemorySensitivity, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

export function isMemoryOwner(owner: MemoryOwner, reader: MemoryReader): boolean {
  switch (owner.class) {
    case "user":
      return owner.principalId === reader.principalId;
    case "agentic":
      return (
        (reader.agentId !== undefined && owner.agentId === reader.agentId) ||
        (owner.onBehalfOf.class === "user" && owner.onBehalfOf.principalId === reader.principalId)
      );
    case "organizational":
      return false;
  }
}

export function audienceMatches(audience: readonly MemoryAudience[], reader: MemoryReader): boolean {
  return audience.some((grant) => {
    switch (grant.kind) {
      case "tenant":
        return true;
      case "principal":
        return grant.principalId === reader.principalId;
      case "group":
        return reader.groups?.includes(grant.groupId) ?? false;
      case "role":
        return reader.roles?.includes(grant.role) ?? false;
      case "work":
        return reader.workIds?.includes(grant.workId) ?? false;
    }
  });
}

/**
 * The single access rule. Every consumer, index and cache must apply it at serve time against
 * the current record, so revocation, expiry and audience changes cannot be bypassed by a copy.
 */
export function evaluateMemoryAccess(
  record: MemoryRecord,
  reader: MemoryReader,
  now: Date = new Date(),
  options: MemoryAccessOptions = {},
): MemoryAccessDecision {
  if (record.tenantId !== reader.tenantId) return { allow: false, reason: "cross_tenant" };

  const { lifecycle, retention, sensitivity } = record.classification;
  const servable = lifecycle === "active" || (lifecycle === "candidate" && options.includeCandidates === true);
  if (!servable) return { allow: false, reason: "lifecycle" };

  if (retention.expiresAt && Date.parse(retention.expiresAt) <= now.getTime()) {
    return { allow: false, reason: "expired" };
  }

  const ceiling = options.ceiling ?? "confidential";
  if (SENSITIVITY_RANK[sensitivity] > SENSITIVITY_RANK[ceiling]) return { allow: false, reason: "sensitivity" };

  if (isMemoryOwner(record.owner, reader) || audienceMatches(record.audience, reader)) return { allow: true };
  return { allow: false, reason: "not_audience" };
}

export function memoryOwnerKey(owner: MemoryOwner): string {
  switch (owner.class) {
    case "user":
      return `user:${owner.principalId}`;
    case "organizational":
      return "organizational";
    case "agentic":
      return `agentic:${owner.agentId}:${owner.workId}`;
  }
}

export function memoryDedupeKey(record: MemoryRecord): string {
  return [record.tenantId, memoryOwnerKey(record.owner), record.classification.contentType, record.contentHash].join("|");
}

export async function hashMemoryBody(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.trim().replace(/\s+/g, " ")));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Returns every rule the record breaks; an empty list means it is storable. */
export function validateMemoryRecord(record: MemoryRecord): string[] {
  const issues: string[] = [];
  const { classification: c, owner } = record;

  if (!record.memoryId || !record.lineageId || !record.tenantId) issues.push("memoryId, lineageId and tenantId are required");
  if (record.version < 1) issues.push("version must be >= 1");
  if (record.supersedes && record.version < 2) issues.push("a superseding record must have version >= 2");

  if (c.lifecycle === "deleted") {
    if (record.body !== null || record.contentHash !== "") issues.push("a deleted record must be a tombstone with no body or hash");
  } else if (record.body === null || !record.contentHash) {
    issues.push("a live record requires a body and a contentHash");
  }

  if (owner.class === "user" && record.audience.some((a) => a.kind === "tenant")) {
    issues.push("user memory cannot be shared with the whole tenant; grant principals, groups or Work");
  }

  if (owner.class === "organizational") {
    if (record.audience.length === 0) issues.push("organizational memory requires an explicit audience");
    if (c.confidence.evidenceRefs.length === 0) issues.push("organizational memory requires evidence");
    if (c.retention.policy === "ephemeral") issues.push("organizational memory cannot be ephemeral");
    if (record.derivedFrom.length > 0 && c.lifecycle === "active" && !record.promotion) {
      issues.push("derived organizational memory must carry an accepted promotion receipt");
    }
  }

  if (owner.class === "agentic") {
    if (!owner.workId) issues.push("agentic memory must be tied to Work");
    if (c.retention.policy === "standing") issues.push("agentic memory is bounded and cannot be standing");
    if (!c.retention.expiresAt) issues.push("agentic memory requires an expiry");
  }

  if (record.promotion && record.promotion.reviewedBy === record.provenance.capturedBy) {
    issues.push("the reviewer of a promotion cannot be its author");
  }
  return issues;
}

/** Deletion keeps identity and lineage but removes content and the hash that could confirm it. */
export function tombstoneMemory(record: MemoryRecord): MemoryRecord {
  return {
    ...record,
    body: null,
    contentHash: "",
    classification: { ...record.classification, lifecycle: "deleted" },
  };
}

export type PromotionResult = { ok: true; record: MemoryRecord } | { ok: false; reason: string };

export const PROMOTION_TARGET_TYPES = ["decision", "learning", "note", "context"] as const;
export type PromotionTargetType = (typeof PROMOTION_TARGET_TYPES)[number];

/**
 * Personal or agentic memory becomes organizational only through review. Proposing creates an
 * organizational *candidate* that no general reader is served; it keeps lineage to the source.
 */
export function proposePromotion(
  source: MemoryRecord,
  input: {
    memoryId: string;
    proposer: MemoryReader;
    audience: MemoryAudience[];
    targetType: PromotionTargetType;
    now: string;
  },
): PromotionResult {
  if (source.owner.class === "organizational") return { ok: false, reason: "already organizational" };
  if (source.classification.lifecycle !== "active") return { ok: false, reason: "source is not active" };
  if (input.proposer.tenantId !== source.tenantId) return { ok: false, reason: "cross-tenant promotion is not allowed" };
  if (!isMemoryOwner(source.owner, input.proposer)) return { ok: false, reason: "only the owner can propose promotion" };
  if (input.audience.length === 0) return { ok: false, reason: "an audience is required" };

  return {
    ok: true,
    record: {
      memoryId: input.memoryId,
      lineageId: input.memoryId,
      version: 1,
      tenantId: source.tenantId,
      owner: { class: "organizational" },
      classification: {
        contentType: input.targetType,
        sensitivity: source.classification.sensitivity,
        lifecycle: "candidate",
        retention: { policy: "standing" },
        freshness: { observedAt: input.now },
        confidence: { level: "inferred", evidenceRefs: [source.memoryId] },
      },
      audience: input.audience,
      related: source.related,
      provenance: { ...source.provenance, capturedBy: input.proposer.principalId },
      derivedFrom: [source.memoryId],
      body: source.body,
      contentHash: source.contentHash,
      createdAt: input.now,
    },
  };
}

/**
 * Applies the promotion owner's decision. AI-sourced material needs a human reviewer, and the
 * reviewer cannot be the author, mirroring the existing zero-auto-promote rule.
 */
export function acceptPromotion(candidate: MemoryRecord, receipt: PromotionReceipt): PromotionResult {
  if (candidate.classification.lifecycle !== "candidate") return { ok: false, reason: "not a candidate" };
  if (receipt.tenantId !== candidate.tenantId) return { ok: false, reason: "receipt is for another tenant" };
  if (receipt.decision !== "accepted") return { ok: false, reason: "promotion was not accepted" };
  if (receipt.reviewerKind !== "human") return { ok: false, reason: "a human reviewer is required" };
  if (receipt.reviewedBy === candidate.provenance.capturedBy) return { ok: false, reason: "the reviewer cannot be the author" };

  return {
    ok: true,
    record: {
      ...candidate,
      classification: {
        ...candidate.classification,
        lifecycle: "active",
        confidence: { ...candidate.classification.confidence, level: "reviewed" },
      },
      promotion: { ...receipt, fromMemoryId: candidate.derivedFrom[0] ?? "" },
    },
  };
}

/** Existing five-scope ladder (Rule 23) labels. Projection only; the ladder remains the owner. */
export type FiveScopeLabel = "personal" | "conversational" | "agent" | "org_staging" | "org_published";

export function toFiveScope(record: MemoryRecord): FiveScopeLabel {
  const { contentType, lifecycle } = record.classification;
  const episodic = contentType === "conversation" || contentType === "episode";
  switch (record.owner.class) {
    case "user":
      return episodic ? "conversational" : "personal";
    case "agentic":
      return episodic ? "conversational" : "agent";
    case "organizational":
      return lifecycle === "candidate" ? "org_staging" : "org_published";
  }
}

/** Existing Hermes namespace scopes (ADR-2026-08-31-02). Projection only. */
export const MEMORY_CLASS_NAMESPACE_SCOPE = {
  user: "personal",
  organizational: "org",
  agentic: "ai",
} as const satisfies Record<MemoryClass, "personal" | "org" | "ai">;
