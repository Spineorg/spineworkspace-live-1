import type { BusinessContextEnvelope, MemoryLevel, MemoryRecord } from "./types";

export interface RememberInput {
  record: Omit<MemoryRecord, "id" | "createdAt" | "status"> & { id?: string; createdAt?: string };
}

export interface RetrieveInput {
  tenantId: string;
  /** Contextual retrieval — the business chain, not isolated sentences. */
  businessContext?: BusinessContextEnvelope;
  entityRefs?: string[];
  workId?: string;
  episodeId?: string;
  levels?: readonly MemoryLevel[];
  limit?: number;
}

export interface SearchInput {
  tenantId: string;
  query: string;
  businessContext?: BusinessContextEnvelope;
  levels?: readonly MemoryLevel[];
  limit?: number;
}

export interface RelateInput {
  tenantId: string;
  fromRecordId: string;
  toRecordId: string;
  relation: string;
}

export interface ForgetRequest {
  tenantId: string;
  recordId: string;
  /** Governance: mass or sensitive forgetting requires an approved actor. */
  approvedBy?: string;
  reason?: string;
}

export interface MemoryRelation {
  fromRecordId: string;
  toRecordId: string;
  relation: string;
}

export interface ProviderHealth {
  providerId: string;
  healthy: boolean;
  detail?: string;
  observedAt: string;
}

/**
 * The only sanctioned access path to provider-backed memory (ADR-2026-09-03-03).
 * Adapters: Mem0 · Zep · Graphiti · Letta · NativeSpine. Callers never know
 * which is active; providers may hold contextual copies but never become the
 * authoritative business-state database.
 */
export interface MemoryProvider {
  readonly id: string;
  readonly levels: readonly MemoryLevel[];
  remember(input: RememberInput): Promise<{ ref: string; record: MemoryRecord }>;
  retrieve(input: RetrieveInput): Promise<MemoryRecord[]>;
  search(input: SearchInput): Promise<MemoryRecord[]>;
  relate(input: RelateInput): Promise<MemoryRelation>;
  forget(input: ForgetRequest): Promise<void>;
  health(): Promise<ProviderHealth>;
}
