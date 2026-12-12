import { z } from "zod";

/**
 * Canonical Three-Plane Memory Architecture (ADR-2026-08-31-02, Founder Canon R1, Doc 38).
 *
 * 1. `personal_memory`: Owned by the human user; holds private preferences, notes, and layout custody. Never leaks into org memory.
 * 2. `ai_continuity`: Owned by the AI Twin / Spine Agents; holds reasoning traces, working hypotheses, and OODA scratchpads.
 * 3. `org_memory`: Owned by the organization; authoritative D1 store governed by the 7 Promotion Signals via Staging.
 */
export const MemoryPlaneScopeSchema = z.enum([
  "personal_memory",
  "ai_continuity",
  "org_memory",
]);
export type MemoryPlaneScope = z.infer<typeof MemoryPlaneScopeSchema>;

/**
 * The 7 Canonical Promotion Signals (Phase 5 Memory Promotion Engine).
 * Pure, deterministic criteria used to score candidate entities into Organizational Memory.
 */
export const PromotionSignalSchema = z.enum([
  "important",
  "repeated",
  "strategic",
  "behavioral",
  "decision",
  "preference",
  "exception",
]);
export type PromotionSignal = z.infer<typeof PromotionSignalSchema>;

/**
 * Signal weights for deterministic memory promotion scoring.
 */
export const PROMOTION_SIGNAL_WEIGHTS: Readonly<Record<PromotionSignal, number>> = {
  strategic: 2,
  decision: 2,
  exception: 2,
  important: 1,
  repeated: 1,
  behavioral: 1,
  preference: 1,
};

/**
 * Minimum score required to be eligible for promotion to organizational memory.
 */
export const PROMOTION_THRESHOLD = 2;

/**
 * Memory Governance & Staging Lifecycle States.
 */
export const MemoryGovernanceStateSchema = z.enum([
  "staging",
  "approved",
  "rejected",
  "expired",
]);
export type MemoryGovernanceState = z.infer<typeof MemoryGovernanceStateSchema>;

/**
 * Canonical Memory Envelope asserting plane isolation, governance, and provenance.
 */
export const MemoryEnvelopeSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().min(1),
  scope: MemoryPlaneScopeSchema,
  owner_id: z.string().min(1), // user_id for personal_memory, agent_id for ai_continuity, tenant_id for org_memory
  category: z.string().min(1),
  topic: z.string().min(1).max(200),
  content: z.union([z.string(), z.record(z.string(), z.unknown())]),
  governance_state: MemoryGovernanceStateSchema,
  confidence: z.number().min(0).max(1),
  signals: z.array(PromotionSignalSchema).default([]),
  lineage_ref: z.string().nullable().optional(),
  evidence_refs: z.array(z.string()).default([]),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
});
export type MemoryEnvelope = z.infer<typeof MemoryEnvelopeSchema>;

/**
 * Asserts that a value is a valid canonical MemoryPlaneScope.
 * Throws a ZodError if invalid.
 */
export function assertMemoryPlaneScope(scope: unknown): asserts scope is MemoryPlaneScope {
  MemoryPlaneScopeSchema.parse(scope);
}

/**
 * Type guard for MemoryPlaneScope.
 */
export function isMemoryPlaneScope(scope: unknown): scope is MemoryPlaneScope {
  return MemoryPlaneScopeSchema.safeParse(scope).success;
}

/**
 * Calculate the composite promotion score for a set of promotion signals.
 */
export function calculatePromotionScore(signals: readonly PromotionSignal[]): number {
  return signals.reduce((total, sig) => total + (PROMOTION_SIGNAL_WEIGHTS[sig] ?? 0), 0);
}

/**
 * Determine whether a set of promotion signals meets or exceeds the promotion threshold.
 */
export function isEligibleForPromotion(signals: readonly PromotionSignal[]): boolean {
  return calculatePromotionScore(signals) >= PROMOTION_THRESHOLD;
}

/**
 * Canonical Five-Scope Memory Ladder (04_ORG_MEMORY_CANONICAL_MODEL, Rule 23).
 *
 * 1. `personal`: Human user custody, strictly private notes and layout preferences.
 * 2. `conversational`: Ephemeral thread/session context.
 * 3. `agent`: Twin/agent working memory and OODA scratchpads.
 * 4. `org_staging`: Candidate organizational memory pending governance/review.
 * 5. `org_published`: Approved organizational truth, indexed for AI Search.
 */
export const FiveScopeMemoryScopeSchema = z.enum([
  "personal",
  "conversational",
  "agent",
  "org_staging",
  "org_published",
]);
export type FiveScopeMemoryScope = z.infer<typeof FiveScopeMemoryScopeSchema>;

/**
 * Physical Table Mapping for the 5-Scope Model.
 */
export interface PhysicalMemoryStoreMapping {
  table: "personal_memory" | "agent_memory" | "org_memory";
  governanceState?: MemoryGovernanceState;
  isEphemeral?: boolean;
}

/**
 * Maps the 5-scope logical hierarchy to physical D1 database placement.
 */
export function mapFiveScopeToPhysicalStore(scope: FiveScopeMemoryScope): PhysicalMemoryStoreMapping {
  switch (scope) {
    case "personal":
      return { table: "personal_memory" };
    case "conversational":
      return { table: "agent_memory", isEphemeral: true };
    case "agent":
      return { table: "agent_memory", isEphemeral: false };
    case "org_staging":
      return { table: "org_memory", governanceState: "staging" };
    case "org_published":
      return { table: "org_memory", governanceState: "approved" };
  }
}

/**
 * Sources forbidden from auto-promoting to organizational truth.
 * AI-generated memory must unconditionally land in staging (Rule 23, Rule 24).
 */
export const ZERO_AUTO_PROMOTE_SOURCES = [
  "ai",
  "twin",
  "agent",
  "mcp",
  "chat",
  "session",
  "triage",
  "triage_bot",
] as const;

/**
 * Zero Auto-Promote Guard.
 * Evaluates whether an incoming memory candidate source is permitted to auto-promote.
 * Returns false if the source is an AI agent, twin, or intake filter.
 */
export function isAutoPromoteAllowed(source: string): boolean {
  const normalized = source.trim().toLowerCase();
  for (const blocked of ZERO_AUTO_PROMOTE_SOURCES) {
    if (normalized === blocked || normalized.startsWith(`${blocked}:`) || normalized.startsWith(`${blocked}-`)) {
      return false;
    }
  }
  return true;
}
