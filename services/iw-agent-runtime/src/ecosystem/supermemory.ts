import type { Env } from "../types";

/**
 * This legacy direct mirror has no governed participant-consent record, durable
 * provider-document index, retention policy, or verified deletion receipts.
 * Its historical sanitized/truncated tags are not an authorization boundary.
 *
 * Keep those records quarantined: no legacy read fallback, new provider writes,
 * profile reads, or broad deletion. Re-enable only behind a governed lifecycle
 * implementation with collision-resistant tenant/participant identifiers.
 * The Twin continues to use authenticated Continuity assembly and recall.
 */
export const TWIN_EXTERNAL_MEMORY_UNAVAILABLE = "governed_memory_lifecycle_required" as const;

export interface TwinMemorySearchResult {
  context: string;
  count: number;
  unavailableReason?: typeof TWIN_EXTERNAL_MEMORY_UNAVAILABLE;
}

export async function searchTwinMemories(
  _env: Env,
  _tenantId: string,
  _userId: string,
  _query: string,
  _limit = 8
): Promise<TwinMemorySearchResult> {
  return { context: "", count: 0, unavailableReason: TWIN_EXTERNAL_MEMORY_UNAVAILABLE };
}

export interface TwinProfileResult {
  staticFacts: string[];
  dynamicFacts: string[];
  context: string;
  unavailableReason?: typeof TWIN_EXTERNAL_MEMORY_UNAVAILABLE;
}

export async function getTwinProfile(
  _env: Env,
  _tenantId: string,
  _userId: string
): Promise<TwinProfileResult> {
  return {
    staticFacts: [], dynamicFacts: [], context: "",
    unavailableReason: TWIN_EXTERNAL_MEMORY_UNAVAILABLE,
  };
}

export interface TwinTurnIngestParams {
  sessionId: string;
  userMessage: string;
  assistantReply: string;
  turnId: string;
}

export async function ingestTwinTurn(
  _env: Env,
  _tenantId: string,
  _userId: string,
  _params: TwinTurnIngestParams
): Promise<{ id?: string; status?: string } | null> {
  // An API key alone never authorizes exporting participant conversation data.
  return { status: TWIN_EXTERNAL_MEMORY_UNAVAILABLE };
}
