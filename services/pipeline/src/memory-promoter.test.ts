/**
 * Properties 4–5 — Selective promotion + lineage/category correctness
 * (spine-hydration-lifecycle R6.1, R6.2). Pure scorer only (no I/O).
 */
import { describe, it, expect } from "vitest";
import {
  scoreForPromotion,
  translatePromotionMessage,
  type ExecutionMemoryEvent,
  type PromotionSchema,
  type SpineWriteEvent,
} from "./memory-promoter";

const schema: PromotionSchema = {
  memoryCategories: [
    "account_context",
    "decision",
    "risk",
    "preference",
    "behavior",
    "strategic_context",
  ],
  governanceDefaults: { autoPromote: true, requiresApproval: ["risk", "decision", "policy"] },
};

function ev(partial: Partial<SpineWriteEvent>): SpineWriteEvent {
  return {
    tenant_id: "t1",
    entity_id: partial.entity_id || "e1",
    entity_type: partial.entity_type || "task",
    data: partial.data || {},
    ...partial,
  };
}

describe("scoreForPromotion — Property 4 (selective promotion)", () => {
  it("promotes a strategic entity (account) — strong signal", () => {
    const s = scoreForPromotion(ev({ entity_type: "account", data: { arr: 50000 } }), schema);
    expect(s.signals).toContain("strategic");
    expect(s.promote).toBe(true);
  });

  it("does NOT promote a low-signal task (below threshold)", () => {
    const s = scoreForPromotion(ev({ entity_type: "task", data: { status: "open" } }), schema);
    expect(s.promote).toBe(false);
  });

  it("does NOT promote a lone behavioral event (weak signal alone)", () => {
    const s = scoreForPromotion(ev({ entity_type: "activity", data: {} }), schema);
    expect(s.signals).toContain("behavioral");
    expect(s.promote).toBe(false);
  });

  it("promotes an exception (at_risk status) — strong signal", () => {
    const s = scoreForPromotion(ev({ entity_type: "ticket", data: { status: "at_risk" } }), schema);
    expect(s.signals).toContain("exception");
    expect(s.promote).toBe(true);
  });

  it("promotes a decision entity", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "decision", data: { decided_by: "ceo" } }),
      schema
    );
    expect(s.signals).toContain("decision");
    expect(s.promote).toBe(true);
  });
});

describe("scoreForPromotion — Property 5 (category + governance)", () => {
  it("routes a risk category to staging when requiresApproval includes it", () => {
    const s = scoreForPromotion(ev({ entity_type: "ticket", data: { status: "at_risk" } }), schema);
    // exception → risk category; risk is in requiresApproval → staging
    expect(s.category).toBe("risk");
    expect(s.governanceState).toBe("staging");
  });

  it("auto-approves a non-sensitive category when autoPromote is true", () => {
    const s = scoreForPromotion(ev({ entity_type: "account", data: { arr: 1000 } }), schema);
    expect(["approved", "staging"]).toContain(s.governanceState);
  });

  it("forces staging for every category when autoPromote is false", () => {
    const conservative: PromotionSchema = {
      memoryCategories: schema.memoryCategories,
      governanceDefaults: { autoPromote: false, requiresApproval: [] },
    };
    const s = scoreForPromotion(ev({ entity_type: "account", data: { arr: 1000 } }), conservative);
    expect(s.governanceState).toBe("staging");
  });

  it("is deterministic", () => {
    const a = scoreForPromotion(ev({ entity_type: "account", data: { arr: 50000 } }), schema);
    const b = scoreForPromotion(ev({ entity_type: "account", data: { arr: 50000 } }), schema);
    expect(a).toEqual(b);
  });
});

describe("scoreForPromotion — Flow C boundary (AI origin never auto-approves)", () => {
  it("forces staging for a high-signal AI-chat write even when autoPromote is true", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "account", source: "ai_chat", data: { arr: 50000 } }),
      schema
    );
    expect(s.promote).toBe(true);
    expect(s.governanceState).toBe("staging");
  });

  it("forces staging for a twin/agent-source write", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "decision", source: "twin:proposal", data: { decided_by: "twin" } }),
      schema
    );
    expect(s.promote).toBe(true);
    expect(s.governanceState).toBe("staging");
  });

  it("forces staging for a flow_c-tagged write regardless of source", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "account", source: "connector-x", data: { flow_type: "C" } }),
      schema
    );
    expect(s.governanceState).toBe("staging");
  });

  it("keeps auto-approve for governed (non-AI) source systems", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "account", source: "salesforce", data: { arr: 50000 } }),
      schema
    );
    expect(s.governanceState).toBe("approved");
  });

  it("treats an AI session artifact as AI origin — staging even with strong signals", () => {
    const s = scoreForPromotion(
      ev({ entity_type: "ai_session", source: "zcode-session", data: { status: "at_risk" } }),
      schema
    );
    expect(s.promote).toBe(true);
    expect(s.governanceState).toBe("staging");
  });
});

describe("translatePromotionMessage — G-42 execution_memory events", () => {
  const outcome: ExecutionMemoryEvent = {
    type: "execution_memory",
    proposal_id: "prop-1",
    handoff_id: "h-1",
    outcome_status: "verified",
    evidence: { summary: "Renewal review plan delivered" },
    source: undefined,
    tenant_id: "t1",
    emitted_at: "2026-09-16T00:00:00Z",
  };

  it("translates an execution_memory proposal into a well-formed SpineWriteEvent", () => {
    const ev2 = translatePromotionMessage(outcome);
    expect(ev2).not.toBeNull();
    expect(ev2!.tenant_id).toBe("t1");
    expect(ev2!.entity_id).toBe("prop-1");
    expect(ev2!.entity_type).toBe("execution_outcome");
    expect(ev2!.data?.handoff_id).toBe("h-1");
    expect(ev2!.data?.outcome_status).toBe("verified");
  });

  it("lands an unattributed outcome candidate in staging (AI-origin boundary)", () => {
    const translated = translatePromotionMessage(outcome)!;
    const s = scoreForPromotion(translated, schema);
    expect(s.promote).toBe(true);
    expect(s.governanceState).toBe("staging");
  });

  it("honors a governed source when one is carried (no AI-origin forcing)", () => {
    const translated = translatePromotionMessage({ ...outcome, source: "hermes" })!;
    expect(translated.source).toBe("hermes");
  });

  it("returns null for a message with no usable tenant/entity identity", () => {
    expect(translatePromotionMessage({})).toBeNull();
    expect(translatePromotionMessage({ tenant_id: "t1" })).toBeNull();
    expect(translatePromotionMessage({ entity_id: "e1" })).toBeNull();
    expect(translatePromotionMessage(null)).toBeNull();
  });

  it("passes a well-formed spine.written event through unchanged", () => {
    const w = ev({ entity_type: "account", entity_id: "a1", source: "salesforce" });
    const t = translatePromotionMessage(w);
    expect(t?.entity_id).toBe("a1");
    expect(t?.entity_type).toBe("account");
  });
});
