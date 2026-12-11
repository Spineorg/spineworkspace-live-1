import { describe, it, expect } from "vitest";
import {
  MemoryPlaneScopeSchema,
  PromotionSignalSchema,
  PROMOTION_SIGNAL_WEIGHTS,
  PROMOTION_THRESHOLD,
  MemoryGovernanceStateSchema,
  MemoryEnvelopeSchema,
  assertMemoryPlaneScope,
  isMemoryPlaneScope,
  calculatePromotionScore,
  isEligibleForPromotion,
  FiveScopeMemoryScopeSchema,
  mapFiveScopeToPhysicalStore,
  isAutoPromoteAllowed,
} from "./memory-planes";

describe("Three-Plane Memory Architecture (@spineworkspace/types)", () => {
  describe("MemoryPlaneScopeSchema", () => {
    it("accepts canonical three-plane scopes", () => {
      expect(MemoryPlaneScopeSchema.parse("personal_memory")).toBe("personal_memory");
      expect(MemoryPlaneScopeSchema.parse("ai_continuity")).toBe("ai_continuity");
      expect(MemoryPlaneScopeSchema.parse("org_memory")).toBe("org_memory");
    });

    it("rejects legacy or non-canonical memory scopes", () => {
      const invalidScopes = [
        "personal",
        "org",
        "ai",
        "conversational",
        "working_state",
        "user",
        "team",
        "role",
        "",
        null,
        undefined,
      ];

      for (const invalid of invalidScopes) {
        expect(() => MemoryPlaneScopeSchema.parse(invalid)).toThrow();
        expect(isMemoryPlaneScope(invalid)).toBe(false);
      }
    });

    it("assertMemoryPlaneScope correctly asserts valid scopes and throws on invalid", () => {
      expect(() => assertMemoryPlaneScope("personal_memory")).not.toThrow();
      expect(() => assertMemoryPlaneScope("ai_continuity")).not.toThrow();
      expect(() => assertMemoryPlaneScope("org_memory")).not.toThrow();

      expect(() => assertMemoryPlaneScope("unauthorized_scope")).toThrow();
    });

    it("isMemoryPlaneScope returns true for valid scopes and false for invalid", () => {
      expect(isMemoryPlaneScope("personal_memory")).toBe(true);
      expect(isMemoryPlaneScope("ai_continuity")).toBe(true);
      expect(isMemoryPlaneScope("org_memory")).toBe(true);

      expect(isMemoryPlaneScope("invalid")).toBe(false);
      expect(isMemoryPlaneScope(123)).toBe(false);
      expect(isMemoryPlaneScope({})).toBe(false);
    });
  });

  describe("Promotion Signals and Scoring", () => {
    it("accepts all 7 canonical promotion signals", () => {
      const validSignals = [
        "important",
        "repeated",
        "strategic",
        "behavioral",
        "decision",
        "preference",
        "exception",
      ] as const;

      for (const sig of validSignals) {
        expect(PromotionSignalSchema.parse(sig)).toBe(sig);
      }
    });

    it("rejects invalid promotion signals", () => {
      expect(() => PromotionSignalSchema.parse("urgent")).toThrow();
      expect(() => PromotionSignalSchema.parse("critical")).toThrow();
      expect(() => PromotionSignalSchema.parse("random")).toThrow();
    });

    it("weights match the canonical specification", () => {
      expect(PROMOTION_SIGNAL_WEIGHTS.strategic).toBe(2);
      expect(PROMOTION_SIGNAL_WEIGHTS.decision).toBe(2);
      expect(PROMOTION_SIGNAL_WEIGHTS.exception).toBe(2);
      expect(PROMOTION_SIGNAL_WEIGHTS.important).toBe(1);
      expect(PROMOTION_SIGNAL_WEIGHTS.repeated).toBe(1);
      expect(PROMOTION_SIGNAL_WEIGHTS.behavioral).toBe(1);
      expect(PROMOTION_SIGNAL_WEIGHTS.preference).toBe(1);
      expect(PROMOTION_THRESHOLD).toBe(2);
    });

    it("calculates promotion scores accurately", () => {
      expect(calculatePromotionScore([])).toBe(0);
      expect(calculatePromotionScore(["important"])).toBe(1);
      expect(calculatePromotionScore(["strategic"])).toBe(2);
      expect(calculatePromotionScore(["decision"])).toBe(2);
      expect(calculatePromotionScore(["exception"])).toBe(2);
      expect(calculatePromotionScore(["important", "repeated"])).toBe(2);
      expect(calculatePromotionScore(["strategic", "decision", "exception"])).toBe(6);
    });

    it("evaluates promotion eligibility against threshold of 2", () => {
      expect(isEligibleForPromotion([])).toBe(false);
      expect(isEligibleForPromotion(["important"])).toBe(false);
      expect(isEligibleForPromotion(["preference"])).toBe(false);
      expect(isEligibleForPromotion(["behavioral"])).toBe(false);
      expect(isEligibleForPromotion(["repeated"])).toBe(false);

      expect(isEligibleForPromotion(["strategic"])).toBe(true);
      expect(isEligibleForPromotion(["decision"])).toBe(true);
      expect(isEligibleForPromotion(["exception"])).toBe(true);
      expect(isEligibleForPromotion(["important", "repeated"])).toBe(true);
      expect(isEligibleForPromotion(["preference", "behavioral"])).toBe(true);
    });
  });

  describe("MemoryGovernanceStateSchema", () => {
    it("accepts valid lifecycle states", () => {
      expect(MemoryGovernanceStateSchema.parse("staging")).toBe("staging");
      expect(MemoryGovernanceStateSchema.parse("approved")).toBe("approved");
      expect(MemoryGovernanceStateSchema.parse("rejected")).toBe("rejected");
      expect(MemoryGovernanceStateSchema.parse("expired")).toBe("expired");
    });

    it("rejects invalid lifecycle states", () => {
      expect(() => MemoryGovernanceStateSchema.parse("pending")).toThrow();
      expect(() => MemoryGovernanceStateSchema.parse("active")).toThrow();
      expect(() => MemoryGovernanceStateSchema.parse("promoted")).toThrow();
    });
  });

  describe("MemoryEnvelopeSchema", () => {
    it("validates a compliant personal_memory envelope", () => {
      const envelope = {
        id: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
        tenant_id: "tenant_acme",
        scope: "personal_memory",
        owner_id: "user_123",
        category: "preference",
        topic: "Morning Briefing Dashboard Layout",
        content: "User prefers KPI metrics ordered by ARR variance.",
        governance_state: "approved",
        confidence: 0.95,
        signals: ["preference", "behavioral"],
        lineage_ref: null,
        evidence_refs: ["ev_1", "ev_2"],
        created_at: "2026-10-21T12:00:00.000Z",
        updated_at: "2026-10-21T12:00:00.000Z",
      };

      const parsed = MemoryEnvelopeSchema.parse(envelope);
      expect(parsed.scope).toBe("personal_memory");
      expect(parsed.owner_id).toBe("user_123");
      expect(parsed.signals).toEqual(["preference", "behavioral"]);
    });

    it("validates a compliant ai_continuity envelope", () => {
      const envelope = {
        id: "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e",
        tenant_id: "tenant_acme",
        scope: "ai_continuity",
        owner_id: "agent_renewal_forecaster",
        category: "reasoning_trace",
        topic: "Renewal Risk Hypothesis for Acme Corp",
        content: {
          hypothesis: "CSAT dropped below 4.0; support tickets surged 40%.",
          working_steps: ["fetch_tickets", "evaluate_health"],
        },
        governance_state: "staging",
        confidence: 0.88,
        signals: [],
        created_at: "2026-10-21T12:05:00.000Z",
        updated_at: "2026-10-21T12:05:00.000Z",
      };

      const parsed = MemoryEnvelopeSchema.parse(envelope);
      expect(parsed.scope).toBe("ai_continuity");
      expect(parsed.owner_id).toBe("agent_renewal_forecaster");
      expect(typeof parsed.content).toBe("object");
    });

    it("validates a compliant org_memory envelope", () => {
      const envelope = {
        id: "c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f",
        tenant_id: "tenant_acme",
        scope: "org_memory",
        owner_id: "tenant_acme",
        category: "architecture_decision",
        topic: "ADR-2026-09-28-01 Spine Identity and Brand Canon",
        content: "Spine InnovTech is parent company; SpineWorkspace is product identity.",
        governance_state: "approved",
        confidence: 1.0,
        signals: ["strategic", "decision"],
        evidence_refs: ["git_sha_123"],
        created_at: "2026-10-21T12:10:00.000Z",
        updated_at: "2026-10-21T12:10:00.000Z",
      };

      const parsed = MemoryEnvelopeSchema.parse(envelope);
      expect(parsed.scope).toBe("org_memory");
      expect(parsed.governance_state).toBe("approved");
    });

    it("rejects envelopes with invalid UUID, missing tenant, or invalid scope", () => {
      const invalid = {
        id: "not-a-uuid",
        tenant_id: "",
        scope: "legacy_scope",
        owner_id: "owner",
        category: "cat",
        topic: "top",
        content: "cnt",
        governance_state: "staging",
        confidence: 1.5, // exceeds 1
        created_at: "invalid-date",
        updated_at: "invalid-date",
      };

      expect(() => MemoryEnvelopeSchema.parse(invalid)).toThrow();
    });
  });

  describe("Five-Scope Memory Ladder (04_ORG_MEMORY_CANONICAL_MODEL, Rule 23)", () => {
    it("accepts all 5 canonical logical scopes", () => {
      const valid = ["personal", "conversational", "agent", "org_staging", "org_published"] as const;
      for (const s of valid) {
        expect(FiveScopeMemoryScopeSchema.parse(s)).toBe(s);
      }
    });

    it("rejects invalid logical scopes", () => {
      expect(() => FiveScopeMemoryScopeSchema.parse("team")).toThrow();
      expect(() => FiveScopeMemoryScopeSchema.parse("global")).toThrow();
    });

    it("maps 5 logical scopes to physical D1 database placement", () => {
      expect(mapFiveScopeToPhysicalStore("personal")).toEqual({ table: "personal_memory" });
      expect(mapFiveScopeToPhysicalStore("conversational")).toEqual({ table: "agent_memory", isEphemeral: true });
      expect(mapFiveScopeToPhysicalStore("agent")).toEqual({ table: "agent_memory", isEphemeral: false });
      expect(mapFiveScopeToPhysicalStore("org_staging")).toEqual({ table: "org_memory", governanceState: "staging" });
      expect(mapFiveScopeToPhysicalStore("org_published")).toEqual({ table: "org_memory", governanceState: "approved" });
    });

    it("enforces the Zero Auto-Promote Guard on AI-derived memories", () => {
      expect(isAutoPromoteAllowed("ai")).toBe(false);
      expect(isAutoPromoteAllowed("twin")).toBe(false);
      expect(isAutoPromoteAllowed("agent:renewal_forecaster")).toBe(false);
      expect(isAutoPromoteAllowed("chat")).toBe(false);
      expect(isAutoPromoteAllowed("session")).toBe(false);
      expect(isAutoPromoteAllowed("triage")).toBe(false);
      expect(isAutoPromoteAllowed("triage_bot")).toBe(false);

      expect(isAutoPromoteAllowed("human_operator")).toBe(true);
      expect(isAutoPromoteAllowed("admin")).toBe(true);
      expect(isAutoPromoteAllowed("system_migration")).toBe(true);
    });
  });
});
