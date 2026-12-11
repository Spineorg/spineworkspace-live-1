/**
 * Promotion Queue — Controlled Bridge from Context to Organizational Assets
 *
 * Implements the Frozen Canonical Spine Architecture's Promotion Queue:
 * "The controlled bridge from observed context to durable organizational assets."
 *
 * Flow:
 *   observed input → triage → promotion candidate → Promotion Queue
 *   → evidence / freshness / contradiction / authority checks
 *   → policy decision → promote / reject / defer / supersede / revoke
 *   → versioned Spine asset or memory
 *
 * Promotion states:
 *   candidate → triaged → awaiting_evidence → awaiting_review
 *   → approved → promoted → rejected → deferred → superseded → revoked
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export type PromotionState =
  | "candidate"
  | "triaged"
  | "awaiting_evidence"
  | "awaiting_review"
  | "approved"
  | "promoted"
  | "rejected"
  | "deferred"
  | "superseded"
  | "revoked";

export type PromotionScope = "organizational" | "human" | "ai";

export type CandidateType =
  | "fact"
  | "evidence"
  | "insight"
  | "proposal"
  | "decision"
  | "commitment"
  | "policy"
  | "schema_asset"
  | "signal"
  | "memory"
  | "outcome";

export type AssetClass =
  | "FACT" // Observed source-linked state
  | "EVIDENCE" // Supporting source material
  | "INSIGHT" // Evidence-backed interpretation
  | "PROPOSAL" // Suggested action awaiting authority
  | "DECISION" // Approved determination with rationale
  | "COMMITMENT" // Obligation with owner and status
  | "POLICY" // Versioned organizational rule
  | "SCHEMA_ASSET" // Approved entity, relationship, KPI, or semantic mapping
  | "SIGNAL" // Material condition requiring attention
  | "MEMORY" // Governed durable contextual knowledge
  | "OUTCOME"; // Verified result of execution or workflow

/**
 * A promotion queue item — the candidate for becoming a durable organizational asset.
 */
export interface PromotionItem {
  /** Unique promotion ID */
  promotion_id: string;
  /** Tenant boundary */
  tenant_id: string;

  /** Semantic scope */
  scope: PromotionScope;
  /** What kind of asset this candidate would become */
  candidate_type: CandidateType;
  /** The organizational asset class this would become */
  asset_class: AssetClass;

  /** Source reference (run ID, event ID, artifact ID) */
  source_ref: string;
  /** Entity references this promotion is anchored to */
  entity_refs: string[];
  /** Work references this promotion is related to */
  work_refs: string[];

  /** The actual candidate content */
  candidate_ref: string;
  /** Supporting evidence references */
  evidence_refs: string[];

  /** Confidence score (0-1) */
  confidence: number;
  /** Freshness assessment */
  freshness: "current" | "recent" | "stale" | "unknown";
  /** Contradiction state */
  contradiction_state: "unchecked" | "no_contradiction" | "contradicted" | "partially_contradicted";

  /** Data classification */
  classification: "public" | "internal" | "confidential" | "restricted" | "pii";
  /** Authority required for promotion */
  authority_required?: string;

  /** Current promotion state */
  state: PromotionState;

  /** Reviewer (human or system) */
  reviewed_by?: string;
  /** Review decision reason */
  review_reason?: string;
  /** When the review occurred */
  reviewed_at?: string;

  /** Superseded by (if state is superseded) */
  superseded_by?: string;
  /** Supersedes (if this replaces another promotion) */
  supersedes?: string;

  /** Temporal */
  created_at: string;
  updated_at: string;
  /** When the promotion was actually committed to Spine */
  promoted_at?: string;

  /** Trace IDs */
  trace_id?: string;
  correlation_id?: string;

  /** Additional metadata */
  metadata?: Record<string, unknown>;
}

/**
 * Promotion policy rules.
 */
export interface PromotionPolicy {
  /** Minimum confidence threshold for auto-promotion */
  min_confidence_for_auto_promote: number;
  /** Required asset classes that always need human review */
  always_requires_review: CandidateType[];
  /** Maximum age before freshness becomes "stale" */
  max_freshness_age_seconds: number;
  /** Whether contradictions block promotion */
  contradictions_block_promotion: boolean;
  /** Authority levels that can promote */
  authorized_promoters: string[];
}

/**
 * Default promotion policy.
 */
export const DEFAULT_PROMOTION_POLICY: PromotionPolicy = {
  min_confidence_for_auto_promote: 0.95,
  always_requires_review: ["decision", "commitment", "policy", "schema_asset"],
  max_freshness_age_seconds: 3600, // 1 hour
  contradictions_block_promotion: true,
  authorized_promoters: ["system", "governance_engine", "human_reviewer"],
};

// ─── Promotion Queue ────────────────────────────────────────────────────────

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

export interface PromotionQueueResult {
  success: boolean;
  promotion_id: string;
  state: PromotionState;
  requires_review: boolean;
  error?: string;
}

/**
 * The Promotion Queue — governs how context becomes durable organizational assets.
 */
export class PromotionQueue {
  private policy: PromotionPolicy;

  constructor(
    private readonly neonSql: NeonSqlFunction,
    policy?: Partial<PromotionPolicy>
  ) {
    this.policy = { ...DEFAULT_PROMOTION_POLICY, ...policy };
  }

  /**
   * Submit a candidate to the promotion queue.
   */
  async submit(
    item: Omit<PromotionItem, "state" | "created_at" | "updated_at">
  ): Promise<PromotionQueueResult> {
    const now = new Date().toISOString();

    // F-V20: a replayed promotion_id is an idempotent no-op, not a failure.
    // The promotion_id UNIQUE constraint already prevents duplicate canonical
    // state; this check makes the REDELIVERY honest — the caller learns the
    // outcome was already accepted instead of receiving a spurious
    // requires_review error for an event that was correctly deduped.
    const existing = await this.neonSql`
      SELECT promotion_id, state, created_at
        FROM spine.promotion_queue
       WHERE promotion_id = ${item.promotion_id}
       LIMIT 1
    `;
    if (existing.length > 0) {
      const prior = existing[0] as { promotion_id: string; state: string; created_at: string };
      return {
        success: true,
        promotion_id: prior.promotion_id,
        state: prior.state as PromotionState,
        requires_review: false,
      };
    }

    // Evaluate materiality and determine initial state
    const evaluation = this.evaluateCandidate(item);

    const promotionItem: PromotionItem = {
      ...item,
      state: evaluation.initial_state,
      created_at: now,
      updated_at: now,
    };

    try {
      await this.neonSql`
        INSERT INTO spine.promotion_queue (
          promotion_id, tenant_id,
          scope, candidate_type, asset_class,
          source_ref, entity_refs, work_refs,
          candidate_ref, evidence_refs,
          confidence, freshness, contradiction_state,
          classification, authority_required,
          state,
          created_at, updated_at,
          trace_id, correlation_id, metadata
        ) VALUES (
          ${promotionItem.promotion_id}, ${promotionItem.tenant_id},
          ${promotionItem.scope}, ${promotionItem.candidate_type}, ${promotionItem.asset_class},
          ${promotionItem.source_ref},
          ${JSON.stringify(promotionItem.entity_refs)},
          ${JSON.stringify(promotionItem.work_refs)},
          ${promotionItem.candidate_ref},
          ${JSON.stringify(promotionItem.evidence_refs)},
          ${promotionItem.confidence}, ${promotionItem.freshness}, ${promotionItem.contradiction_state},
          ${promotionItem.classification}, ${promotionItem.authority_required ?? null},
          ${promotionItem.state},
          ${now}, ${now},
          ${promotionItem.trace_id ?? null}, ${promotionItem.correlation_id ?? null},
          ${JSON.stringify(promotionItem.metadata ?? {})}
        )
      `;

      return {
        success: true,
        promotion_id: promotionItem.promotion_id,
        state: promotionItem.state,
        requires_review: evaluation.requires_review,
      };
    } catch (err: any) {
      return {
        success: false,
        promotion_id: promotionItem.promotion_id,
        state: "candidate",
        requires_review: true,
        error: err.message,
      };
    }
  }

  /**
   * Evaluate a candidate and determine its initial promotion state.
   */
  private evaluateCandidate(item: Omit<PromotionItem, "state" | "created_at" | "updated_at">): {
    initial_state: PromotionState;
    requires_review: boolean;
    reason: string;
  } {
    // Always require review for certain asset types
    if (this.policy.always_requires_review.includes(item.candidate_type)) {
      return {
        initial_state: "awaiting_review",
        requires_review: true,
        reason: `${item.candidate_type} always requires human review`,
      };
    }

    // Check contradictions
    if (this.policy.contradictions_block_promotion && item.contradiction_state === "contradicted") {
      return {
        initial_state: "awaiting_review",
        requires_review: true,
        reason: "Contradiction detected — requires human review",
      };
    }

    // Check freshness
    if (item.freshness === "stale") {
      return {
        initial_state: "awaiting_evidence",
        requires_review: true,
        reason: "Stale data — requires fresh evidence",
      };
    }

    // Check confidence for auto-promotion
    if (item.confidence >= this.policy.min_confidence_for_auto_promote) {
      return {
        initial_state: "approved",
        requires_review: false,
        reason: "High confidence — auto-approved",
      };
    }

    // Check if authority is required
    if (item.authority_required) {
      return {
        initial_state: "awaiting_review",
        requires_review: true,
        reason: `Requires authority: ${item.authority_required}`,
      };
    }

    // Default to triaged
    return {
      initial_state: "triaged",
      requires_review: false,
      reason: "Candidate triaged — pending evaluation",
    };
  }

  /**
   * Approve a promotion item.
   */
  async approve(
    promotionId: string,
    reviewerId: string,
    reason?: string
  ): Promise<PromotionQueueResult> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.promotion_queue
      SET state = 'approved',
          reviewed_by = ${reviewerId},
          review_reason = ${reason ?? null},
          reviewed_at = ${now},
          updated_at = ${now}
      WHERE promotion_id = ${promotionId}
        AND state IN ('awaiting_review', 'awaiting_evidence', 'triaged')
    `;

    return {
      success: true,
      promotion_id: promotionId,
      state: "approved",
      requires_review: false,
    };
  }

  /**
   * Reject a promotion item.
   */
  async reject(
    promotionId: string,
    reviewerId: string,
    reason: string
  ): Promise<PromotionQueueResult> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.promotion_queue
      SET state = 'rejected',
          reviewed_by = ${reviewerId},
          review_reason = ${reason},
          reviewed_at = ${now},
          updated_at = ${now}
      WHERE promotion_id = ${promotionId}
        AND state NOT IN ('promoted', 'revoked')
    `;

    return {
      success: true,
      promotion_id: promotionId,
      state: "rejected",
      requires_review: false,
    };
  }

  /**
   * Promote an approved item to a durable Spine asset.
   */
  async promote(promotionId: string, _promotedBy: string): Promise<PromotionQueueResult> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.promotion_queue
      SET state = 'promoted',
          promoted_at = ${now},
          updated_at = ${now}
      WHERE promotion_id = ${promotionId}
        AND state = 'approved'
    `;

    return {
      success: true,
      promotion_id: promotionId,
      state: "promoted",
      requires_review: false,
    };
  }

  /**
   * Defer a promotion item for later review.
   */
  async defer(promotionId: string, reason: string): Promise<PromotionQueueResult> {
    const now = new Date().toISOString();

    await this.neonSql`
      UPDATE spine.promotion_queue
      SET state = 'deferred',
          review_reason = ${reason},
          updated_at = ${now}
      WHERE promotion_id = ${promotionId}
        AND state NOT IN ('promoted', 'revoked')
    `;

    return {
      success: true,
      promotion_id: promotionId,
      state: "deferred",
      requires_review: false,
    };
  }

  /**
   * Get items awaiting review.
   */
  async getAwaitingReview(tenantId: string): Promise<PromotionItem[]> {
    const rows = await this.neonSql`
      SELECT * FROM spine.promotion_queue
      WHERE tenant_id = ${tenantId}
        AND state IN ('awaiting_review', 'awaiting_evidence')
      ORDER BY created_at ASC
    `;

    return rows as unknown as PromotionItem[];
  }

  /**
   * Get promotion statistics for a tenant.
   */
  async getStats(tenantId: string): Promise<Record<PromotionState, number>> {
    const rows = await this.neonSql`
      SELECT state, COUNT(*) as count
      FROM spine.promotion_queue
      WHERE tenant_id = ${tenantId}
      GROUP BY state
    `;

    const stats: Record<string, number> = {};
    for (const row of rows) {
      stats[(row as any).state] = Number((row as any).count);
    }
    return stats as Record<PromotionState, number>;
  }
}
