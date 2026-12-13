/** L1–L8 memory levels by kind (ADR-2026-09-03-03). Planes, not storage locations. */
export type MemoryLevel = "L1" | "L2" | "L3" | "L4" | "L5" | "L6" | "L7" | "L8";

/** Provider-served levels (non-authoritative). */
export const PROVIDER_LEVELS: readonly MemoryLevel[] = ["L1", "L2", "L3", "L4"];
/** Spine-governed memory levels. */
export const GOVERNED_LEVELS: readonly MemoryLevel[] = ["L5", "L6"];
/** Spine-Core-native levels. */
export const NATIVE_LEVELS: readonly MemoryLevel[] = ["L7", "L8"];

export type MemoryKind =
  | "interaction"
  | "working"
  | "episodic"
  | "semantic"
  | "evidence"
  | "knowledge"
  | "risk"
  | "signal"
  | "forecast"
  | "kpi";

/** Canonical business context that travels WITH every memory. */
export interface BusinessContextEnvelope {
  type: string;
  entityId?: string;
  objectiveId?: string;
  kpiId?: string;
  workId?: string;
  processId?: string;
}

export type MemorySensitivity = "public" | "internal" | "confidential" | "restricted";

export interface MemoryRecord {
  id: string;
  tenantId: string;
  workspaceId?: string;
  level: MemoryLevel;
  kind: MemoryKind;
  content: string;
  businessContext?: BusinessContextEnvelope;
  entityRefs: string[];
  workId?: string;
  objectiveId?: string;
  kpiRefs: string[];
  evidenceRefs: string[];
  why?: string;
  impact?: { description?: string; arrAtRisk?: number; currency?: string };
  confidence?: number;
  importance?: number;
  sensitivity?: MemorySensitivity;
  temporal?: { validFrom?: string; validUntil?: string };
  governance?: { requiredApproval: boolean; policyRefs: string[]; approvedBy?: string };
  nextAction?: string;
  ownerRef?: string;
  source: string;
  generatedBy: string;
  episodeId?: string;
  status: "active" | "superseded" | "expired" | "rejected" | "corrected" | "promoted";
  createdAt: string;
  updatedAt?: string;
}

/** The four OODA phases — the unit that generates and links memories. */
export type OodaPhase = "observe" | "orient" | "decide" | "act";

/**
 * An OODA episode: one Observe → Orient → Decide → Act pass that generated
 * or consumed memories. Records carry `episodeId` so recall can reconstruct
 * the decision context, not just the sentence.
 */
export interface OodaEpisode {
  id: string;
  tenantId: string;
  workId?: string;
  businessContext?: BusinessContextEnvelope;
  phase: OodaPhase;
  /** What triggered this episode: signal, user action, schedule, agent run. */
  trigger: string;
  startedAt: string;
  endedAt?: string;
  outcomeRef?: string;
  /** L0–L5 twin intervention level for this episode (see contract 05). */
  interventionLevel?: 0 | 1 | 2 | 3 | 4 | 5;
}
