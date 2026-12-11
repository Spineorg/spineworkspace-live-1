import { z } from "zod";
import type { MemoryClass, MemoryRef } from "./memory-contract";

/**
 * Shared Platform Intelligence Runtime contract (owner 08) consumed by the
 * shared Twin Workbench (owner 09), the Platform API and the intelligence
 * service. No slice may invent its own run, outcome, blocked-reason or
 * provenance shape: import it from here.
 */

export const RUN_STATES = [
  "accepted",
  "preparing_context",
  "model_running",
  "waiting_for_human",
  "waiting_for_tool",
  "completed",
  "failed",
  "cancelled",
  "unknown",
] as const;
export type RunState = (typeof RUN_STATES)[number];

/** Terminal outcome a user can rely on. `answered` is the only model-intelligence outcome. */
export type RunOutcome = "answered" | "insufficient_evidence" | "blocked" | "failed";

export const BLOCKED_REASONS = [
  "unauthenticated",
  "authorization_denied",
  "policy_denied",
  "no_context",
  "activation_required",
  "route_unavailable",
  "host_handoff_required",
  "credential_unavailable",
  "provider_error",
  "output_invalid",
  "unsupported_citation",
  "catalog_unavailable",
] as const;
export type BlockedReason = (typeof BLOCKED_REASONS)[number];

/** Server-derived identity. A client never supplies any field of this. */
export interface IntelligenceActor {
  principalId: string;
  tenantId: string;
  workspaceId?: string;
  /** The agent identity acting for the principal; the only key agentic memory is scoped to. */
  agentId?: string;
  profile: string;
  roles: string[];
  via: "session" | "api-key" | "service";
}

/** One item of assembled business context the model is allowed to cite. */
export interface EvidenceAnchor {
  id: string;
  label: string;
  text: string;
  /** Provenance label only; never used to route, filter or authorize. */
  source: string;
  /**
   * Set for anything that came from memory. A pointer only: the content must have been obtained
   * through a MemoryStore read, and a cached anchor must be revalidated against the store.
   */
  memory?: MemoryRef;
  observedAt?: string;
}

export interface AssembledContext {
  anchors: EvidenceAnchor[];
  /** Stable hash over anchor ids and text so a run can be tied to the exact context used. */
  version: string;
  assembledAt: string;
}

export type ProposalEffect = "read" | "write" | "destructive";

export const ProposalSchema = z.object({
  summary: z.string().min(1).max(500),
  capability: z.string().min(1).max(120),
  effect: z.enum(["read", "write", "destructive"]),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const ClaimSchema = z.object({
  text: z.string().min(1).max(1000),
  evidenceIds: z.array(z.string().min(1)).min(1),
});

/** The only shape a model reply may take; anything else is rejected, never repaired silently. */
export const TwinAnswerSchema = z.object({
  status: z.enum(["answered", "insufficient_evidence"]),
  answer: z.string().min(1).max(4000),
  claims: z.array(ClaimSchema).max(20),
  uncertainty: z.string().max(1000).default(""),
  proposals: z.array(ProposalSchema).max(10).default([]),
});
export type TwinAnswer = z.infer<typeof TwinAnswerSchema>;

export interface RunRouteProvenance {
  routeId: string;
  modelId: string;
  providerId: string;
  sourceKind: string;
  executionMode: string;
  connectionId?: string;
  policyId?: string;
  policyRevision?: string;
  catalogSource?: string;
}

export interface RunAttempt {
  attemptId: string;
  startedAt: string;
  finishedAt?: string;
  state: RunState;
  latencyMs?: number;
  /** Provider usage is recorded only when the provider reported it; otherwise "unknown". */
  usage: "unknown" | { inputTokens?: number; outputTokens?: number };
  error?: { reason: BlockedReason; message: string };
}

export interface ProposalDisposition {
  proposal: Proposal;
  disposition: "queued_for_approval" | "read_only_suggestion" | "rejected_destructive";
  note: string;
}

export interface IntelligenceRunRecord {
  runId: string;
  workId: string;
  tenantId: string;
  principalId: string;
  workspaceId?: string;
  intent: string;
  question: string;
  state: RunState;
  outcome: RunOutcome;
  blockedReason?: BlockedReason;
  message?: string;
  route?: RunRouteProvenance;
  contextVersion?: string;
  anchorIds: string[];
  /** Which memory classes contributed to the context this run used. */
  memoryClasses?: MemoryClass[];
  attempts: RunAttempt[];
  result?: TwinAnswer;
  proposals: ProposalDisposition[];
  promptVersion: string;
  policyVersion: string;
  /** "durable" only when the ledger confirmed the write to the system of record. */
  persistence: "durable" | "ephemeral";
  createdAt: string;
  completedAt?: string;
}

export type RunHistoryScope = Pick<IntelligenceActor, "tenantId" | "principalId" | "workspaceId">;

export interface RunLedger {
  readonly durable: boolean;
  save(record: IntelligenceRunRecord): Promise<void>;
  get(scope: RunHistoryScope, runId: string): Promise<IntelligenceRunRecord | null>;
  list(scope: RunHistoryScope, limit?: number, afterRunId?: string): Promise<IntelligenceRunRecord[]>;
}

export const PROMPT_VERSION = "twin-grounded-answer/1";
export const POLICY_VERSION = "intelligence-run-policy/1";

export const IntelligenceRunRequestSchema = z.object({
  question: z.string().trim().min(3).max(2000),
  intent: z.enum(["chat", "reasoning", "summarization", "extraction", "triage"]).default("chat"),
});
export type IntelligenceRunRequest = z.infer<typeof IntelligenceRunRequestSchema>;
