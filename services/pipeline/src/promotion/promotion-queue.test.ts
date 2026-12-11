/**
 * Promotion Queue Tests
 *
 * Tests the controlled bridge from observed context to durable organizational assets.
 */

import { describe, it, expect } from "vitest";
import { PromotionQueue, DEFAULT_PROMOTION_POLICY } from "./promotion-queue.js";
import type { PromotionItem } from "./promotion-queue.js";

function makeNeonSql() {
  const handler = (_strings: TemplateStringsArray, ..._values: unknown[]) => {
    return Promise.resolve([] as any[]);
  };
  return handler as any;
}

function samplePromotion(
  overrides?: Partial<PromotionItem>
): Omit<PromotionItem, "state" | "created_at" | "updated_at"> {
  return {
    promotion_id: "promo-001",
    tenant_id: "tenant-abc",
    scope: "organizational",
    candidate_type: "insight",
    asset_class: "INSIGHT",
    source_ref: "run-456",
    entity_refs: ["account:acme"],
    work_refs: ["renewal:acme:2026"],
    candidate_ref: "artifact://artifact-123",
    evidence_refs: ["evidence-11", "evidence-12"],
    confidence: 0.85,
    freshness: "current",
    contradiction_state: "no_contradiction",
    classification: "internal",
    ...overrides,
  };
}

describe("PromotionQueue", () => {
  describe("submit", () => {
    it("submits a candidate with triaged state", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(samplePromotion());

      expect(result.success).toBe(true);
      expect(result.promotion_id).toBe("promo-001");
      expect(result.state).toBe("triaged");
      expect(result.requires_review).toBe(false);
    });

    it("auto-approves high confidence candidates", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          confidence: 0.98,
          candidate_type: "fact",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("approved");
      expect(result.requires_review).toBe(false);
    });

    it("requires review for decisions", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          candidate_type: "decision",
          asset_class: "DECISION",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("awaiting_review");
      expect(result.requires_review).toBe(true);
    });

    it("requires review for commitments", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          candidate_type: "commitment",
          asset_class: "COMMITMENT",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("awaiting_review");
      expect(result.requires_review).toBe(true);
    });

    it("requires review for contradictions", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          contradiction_state: "contradicted",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("awaiting_review");
      expect(result.requires_review).toBe(true);
    });

    it("awaits evidence for stale data", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          freshness: "stale",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("awaiting_evidence");
      expect(result.requires_review).toBe(true);
    });

    it("requires review when authority is specified", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.submit(
        samplePromotion({
          authority_required: "cs_manager",
          confidence: 0.8,
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("awaiting_review");
      expect(result.requires_review).toBe(true);
    });
  });

  describe("approve", () => {
    it("approves a pending item", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.approve("promo-001", "user-cs-lead", "Looks good");

      expect(result.success).toBe(true);
      expect(result.state).toBe("approved");
    });
  });

  describe("reject", () => {
    it("rejects a pending item", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.reject("promo-001", "user-cs-lead", "Insufficient evidence");

      expect(result.success).toBe(true);
      expect(result.state).toBe("rejected");
    });
  });

  describe("promote", () => {
    it("promotes an approved item", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.promote("promo-001", "governance-engine");

      expect(result.success).toBe(true);
      expect(result.state).toBe("promoted");
    });
  });

  describe("defer", () => {
    it("defers a pending item", async () => {
      const queue = new PromotionQueue(makeNeonSql());
      const result = await queue.defer("promo-001", "Need more context");

      expect(result.success).toBe(true);
      expect(result.state).toBe("deferred");
    });
  });

  describe("custom policy", () => {
    it("uses custom policy thresholds", async () => {
      const queue = new PromotionQueue(makeNeonSql(), {
        min_confidence_for_auto_promote: 0.5,
      });

      const result = await queue.submit(
        samplePromotion({
          confidence: 0.6,
          candidate_type: "fact",
        })
      );

      expect(result.success).toBe(true);
      expect(result.state).toBe("approved");
    });
  });
});

describe("DEFAULT_PROMOTION_POLICY", () => {
  it("has reasonable defaults", () => {
    expect(DEFAULT_PROMOTION_POLICY.min_confidence_for_auto_promote).toBe(0.95);
    expect(DEFAULT_PROMOTION_POLICY.always_requires_review).toContain("decision");
    expect(DEFAULT_PROMOTION_POLICY.always_requires_review).toContain("policy");
    expect(DEFAULT_PROMOTION_POLICY.contradictions_block_promotion).toBe(true);
  });
});
