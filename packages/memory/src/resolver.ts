import type { EvidenceItem, MemoryItem } from "@spineworkspace/context-contracts";
import type { MemoryLevel, MemoryRecord } from "./types";

/**
 * Cross-source evidence resolver (P0: session-vault integration).
 *
 * Merges MemoryRecord candidates from any source (fabric providers, governed
 * memory, native Spine, session vault) into a single ranked, admitted set
 * ready for ActiveContextBundle. The resolver owns NO store and NO retrieval —
 * callers collect candidates, the resolver ranks and admits.
 *
 * Ranking order (frozen): eligibility → tenant isolation → authorization →
 * authority/level → supersession → confidence → freshness → relevance →
 * budget/dedupe. Semantic similarity is the LAST tiebreaker — a high-score
 * L1 conversation never outranks an L6/L7/L8 fact.
 */

export interface ResolutionContext {
  /** Mandatory — every resolution is tenant-bound (R20). */
  tenantId: string;
  /** Mandatory — the actor evidence is being resolved for. */
  actorId: string;
  /** Mandatory — why evidence is being resolved (audit trail). */
  purpose: string;
  entityIds?: string[];
  workId?: string;
  /** Rank as of this instant; defaults to now. */
  asOf?: string;
}

export interface ContextEvidenceCandidate {
  memory: MemoryRecord;
  /** Pre-normalized evidence items; synthesized from evidenceRefs when absent. */
  evidence?: EvidenceItem[];
  /** Retrieval/semantic score 0..1 — lowest-precedence ranking input. */
  relevance: number;
}

export interface ResolvedContextEvidence {
  /** Admitted candidates in final rank order. */
  ranked: ContextEvidenceCandidate[];
  /** Ready for `bundle.memory` scopes (caller assigns the scope bucket). */
  memory: MemoryItem[];
  /** Ready for `bundle.evidence.items`. */
  evidence: EvidenceItem[];
  /** All emitted evidence ids — bundle gating references only these. */
  evidenceIds: string[];
  /** Excluded candidates with reasons (auditability). */
  rejected: Array<{ candidate: ContextEvidenceCandidate; reason: string }>;
}

export class ResolutionContextError extends Error {
  constructor(message: string) {
    super(`[RESOLUTION_CONTEXT] ${message}`);
    this.name = "ResolutionContextError";
  }
}

const LEVEL_RANK: Record<MemoryLevel, number> = {
  L8: 800,
  L7: 700,
  L6: 600,
  L5: 500,
  L4: 400,
  L3: 300,
  L2: 200,
  L1: 100,
};

const TERMINAL_STATUSES = new Set(["superseded", "rejected", "expired"]);

/** Level → EvidenceItem.authority for synthesized items. */
function levelAuthority(level: MemoryLevel): EvidenceItem["authority"] {
  if (level === "L7" || level === "L8") return "system_of_record";
  if (level === "L5" || level === "L6") return "canonical";
  return "user_supplied";
}

/** Age → EvidenceItem.freshness against the resolution instant. */
function freshnessOf(observedAt: string | undefined, asOf: string): EvidenceItem["freshness"] {
  const t = observedAt ? Date.parse(observedAt) : NaN;
  const now = Date.parse(asOf);
  if (Number.isNaN(t) || Number.isNaN(now)) return "historical";
  const ageMs = now - t;
  const DAY = 86_400_000;
  if (ageMs <= DAY) return "live";
  if (ageMs <= 30 * DAY) return "recent";
  if (ageMs <= 180 * DAY) return "stale";
  return "historical";
}

/** Synthesize a minimal EvidenceItem when the source attached none. */
function synthesizeEvidence(m: MemoryRecord, asOf: string): EvidenceItem[] {
  if (m.evidenceRefs.length === 0) return [];
  return m.evidenceRefs.map((ref, i) => ({
    evidenceId: `${m.id}#ev${i}`,
    sourceRef: ref,
    observedAt: m.temporal?.validFrom ?? m.updatedAt ?? m.createdAt,
    freshness: freshnessOf(m.temporal?.validFrom ?? m.updatedAt ?? m.createdAt, asOf),
    authority: levelAuthority(m.level),
    summary: m.content.replace(/\s+/g, " ").slice(0, 200),
    redacted: false,
  }));
}

function toMemoryItem(m: MemoryRecord): MemoryItem {
  return {
    memoryId: m.id,
    summary: m.content.replace(/\s+/g, " ").slice(0, 280),
    sourceRefs: m.evidenceRefs,
    observedAt: m.temporal?.validFrom ?? m.updatedAt ?? m.createdAt,
    confidence: m.confidence,
  };
}

export function resolveContextEvidence(
  candidates: readonly ContextEvidenceCandidate[],
  ctx: ResolutionContext,
  opts?: { limit?: number }
): ResolvedContextEvidence {
  if (!ctx.tenantId || !ctx.actorId || !ctx.purpose) {
    throw new ResolutionContextError(
      "tenantId, actorId, and purpose are required — every resolution is authorized and audited."
    );
  }
  const asOf = ctx.asOf ?? new Date().toISOString();
  const limit = opts?.limit ?? 50;

  const rejected: ResolvedContextEvidence["rejected"] = [];
  const admitted: ContextEvidenceCandidate[] = [];

  for (const c of candidates) {
    // Tenant isolation is an eligibility gate, not a ranking signal.
    if (c.memory.tenantId !== ctx.tenantId) {
      rejected.push({ candidate: c, reason: "tenant_mismatch" });
      continue;
    }
    // Superseded/rejected/expired history loses outright — it is evidence of
    // what was once believed, never a candidate for current context.
    if (TERMINAL_STATUSES.has(c.memory.status)) {
      rejected.push({ candidate: c, reason: `status_${c.memory.status}` });
      continue;
    }
    admitted.push(c);
  }

  // authority/level → confidence → freshness → relevance
  const byTime = (m: MemoryRecord) =>
    Date.parse(m.temporal?.validFrom ?? m.updatedAt ?? m.createdAt) || 0;
  admitted.sort((a, b) => {
    const la = LEVEL_RANK[a.memory.level] - LEVEL_RANK[b.memory.level];
    if (la !== 0) return -la;
    const cf = (b.memory.confidence ?? 0) - (a.memory.confidence ?? 0);
    if (cf !== 0) return cf;
    const fr = byTime(b.memory) - byTime(a.memory);
    if (fr !== 0) return fr;
    return b.relevance - a.relevance;
  });

  // Dedupe by record id, then budget.
  const seen = new Set<string>();
  const ranked: ContextEvidenceCandidate[] = [];
  for (const c of admitted) {
    if (seen.has(c.memory.id)) {
      rejected.push({ candidate: c, reason: "duplicate" });
      continue;
    }
    seen.add(c.memory.id);
    if (ranked.length >= limit) {
      rejected.push({ candidate: c, reason: "over_budget" });
      continue;
    }
    ranked.push(c);
  }

  const evidence: EvidenceItem[] = ranked.flatMap(
    (c) => c.evidence ?? synthesizeEvidence(c.memory, asOf)
  );

  return {
    ranked,
    memory: ranked.map((c) => toMemoryItem(c.memory)),
    evidence,
    evidenceIds: evidence.map((e) => e.evidenceId),
    rejected,
  };
}
