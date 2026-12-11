/**
 * Scoped Supermemory historical recall (C13) — continuity service authority.
 *
 * ADR-2026-09-30-01: Supermemory is historical/episodic only. D1 org_memory
 * remains governed operational authority via continuity assembler.
 */

import type { ContinuitySupermemoryEnv } from "./supermemory-grounding-bridge.js";

const SUPERMEMORY_API_BASE = "https://api.supermemory.ai";
export const SUPERMEMORY_HISTORICAL_AUTHORITY = "historical_episodic";
const DEFAULT_CONTAINER_TAG = "iw_spine";

export interface SupermemoryHistoricalHit {
  text: string;
  score?: number;
  customId?: string;
  authority: typeof SUPERMEMORY_HISTORICAL_AUTHORITY;
}

export interface SupermemoryRecallOptions {
  resolveApiKey: () => string | undefined;
  containerTag?: string;
  tenantId: string;
  userId?: string;
  query: string;
  limit?: number;
  fetchImpl?: typeof fetch;
}

export interface SupermemoryRecallResult {
  hits: SupermemoryHistoricalHit[];
  skipped: boolean;
  reason?: string;
}

function sanitizeContainerTag(value: string): string {
  const raw = value.replace(/[^a-zA-Z0-9_:-]/g, "_");
  return raw.length > 100 ? raw.slice(0, 100) : raw;
}

export function buildSupermemoryContainerTags(
  containerTag: string,
  tenantId: string,
  userId?: string
): string[] {
  const tags = [sanitizeContainerTag(containerTag), sanitizeContainerTag(`tenant_${tenantId}`)];
  if (userId) {
    tags.push(sanitizeContainerTag(`user_${userId}`));
  }
  return [...new Set(tags)];
}

function extractHitText(entry: Record<string, unknown>): string | null {
  const chunk = entry.chunk;
  if (typeof chunk === "string" && chunk.trim()) return chunk.trim();
  if (chunk && typeof chunk === "object" && !Array.isArray(chunk)) {
    const text = (chunk as Record<string, unknown>).text ?? (chunk as Record<string, unknown>).content;
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  const memory = entry.memory;
  if (typeof memory === "string" && memory.trim()) return memory.trim();
  if (memory && typeof memory === "object" && !Array.isArray(memory)) {
    const text = (memory as Record<string, unknown>).content ?? (memory as Record<string, unknown>).text;
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  const content = entry.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  return null;
}

function extractHitScore(entry: Record<string, unknown>): number | undefined {
  const score = entry.similarity ?? entry.score;
  return typeof score === "number" ? score : undefined;
}

function extractCustomId(entry: Record<string, unknown>): string | undefined {
  const doc = entry.document;
  if (doc && typeof doc === "object" && !Array.isArray(doc)) {
    const customId = (doc as Record<string, unknown>).customId ?? (doc as Record<string, unknown>).custom_id;
    if (typeof customId === "string") return customId;
  }
  const customId = entry.customId ?? entry.custom_id ?? entry.docId ?? entry.doc_id;
  return typeof customId === "string" ? customId : undefined;
}

function isHistoricalEpisodicMetadata(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const authority = (metadata as Record<string, unknown>).authority;
  return authority === SUPERMEMORY_HISTORICAL_AUTHORITY;
}

export async function searchSupermemoryHistorical(
  options: SupermemoryRecallOptions
): Promise<SupermemoryRecallResult> {
  if (!options.tenantId.trim() || !options.userId?.trim()) {
    return { hits: [], skipped: true, reason: "Historical recall requires a participant" };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const containerTag = options.containerTag ?? DEFAULT_CONTAINER_TAG;
  const limit = options.limit ?? 4;

  const response = await fetchImpl(`${SUPERMEMORY_API_BASE}/v3/search`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.resolveApiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q: options.query,
      limit,
      chunkThreshold: 0.6,
      containerTags: buildSupermemoryContainerTags(containerTag, options.tenantId, options.userId),
      filters: {
        AND: [
          { key: "authority", value: SUPERMEMORY_HISTORICAL_AUTHORITY, negate: false },
          { key: "tenantId", value: options.tenantId, negate: false },
          { key: "userId", value: options.userId, negate: false },
        ],
      },
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Supermemory search failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    );
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const rawResults = Array.isArray(payload.results)
    ? payload.results
    : Array.isArray(payload.chunks)
      ? payload.chunks
      : [];

  const hits: SupermemoryHistoricalHit[] = [];
  for (const entry of rawResults) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const metadata = record.metadata ?? record.documentMetadata ?? record.docMetadata;
    // Tags may have provider-specific OR semantics and sanitization collisions.
    // Exact metadata is the identity fence both in the query and in its result.
    if (!isHistoricalEpisodicMetadata(metadata)) continue;
    const scope = metadata as Record<string, unknown>;
    if (scope.tenantId !== options.tenantId || scope.userId !== options.userId) continue;
    const text = extractHitText(record);
    if (!text) continue;
    hits.push({
      text,
      score: extractHitScore(record),
      customId: extractCustomId(record),
      authority: SUPERMEMORY_HISTORICAL_AUTHORITY,
    });
  }

  return { hits, skipped: false };
}

export async function recallHistoricalContext(
  env: ContinuitySupermemoryEnv,
  tenantId: string,
  query: string,
  userId?: string
): Promise<SupermemoryRecallResult> {
  const apiKey = env.SUPERMEMORY_API_KEY;
  if (!apiKey) {
    return { hits: [], skipped: true, reason: "SUPERMEMORY_API_KEY not configured" };
  }
  if (!query.trim()) {
    return { hits: [], skipped: true, reason: "empty query" };
  }

  try {
    return await searchSupermemoryHistorical({
      resolveApiKey: () => apiKey,
      containerTag: env.SUPERMEMORY_CONTAINER_TAG,
      tenantId,
      userId,
      query,
    });
  } catch (err) {
    return {
      hits: [],
      skipped: true,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
