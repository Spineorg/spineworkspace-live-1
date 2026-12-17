import { continuityHeaders } from "./continuity-auth.ts";
/**
 * Scoped Supermemory historical recall for Twin (C13).
 *
 * ADR-2026-09-30-01: Supermemory is historical/episodic only. D1 org_memory
 * via continuity assembler remains governed operational authority. Hits from
 * this module must never drive activation or be presented as canonical fact.
 */

import type { Env } from "../types.js";

const SUPERMEMORY_API_BASE = "https://api.supermemory.ai";
export const SUPERMEMORY_HISTORICAL_AUTHORITY = "historical_episodic";
const DEFAULT_CONTAINER_TAG = "iw_spine";

export interface SupermemoryRecallEnv {
  SUPERMEMORY_API_KEY?: string;
  SUPERMEMORY_CONTAINER_TAG?: string;
}

export interface SupermemoryHistoricalHit {
  text: string;
  score?: number;
  customId?: string;
  authority: typeof SUPERMEMORY_HISTORICAL_AUTHORITY;
}

export interface SupermemoryRecallOptions {
  apiKey: string;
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
  const fetchImpl = options.fetchImpl ?? fetch;
  const containerTag = options.containerTag ?? DEFAULT_CONTAINER_TAG;
  const limit = options.limit ?? 4;

  const response = await fetchImpl(`${SUPERMEMORY_API_BASE}/v3/search`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      q: options.query,
      limit,
      chunkThreshold: 0.6,
      containerTags: buildSupermemoryContainerTags(containerTag, options.tenantId, options.userId),
      filters: {
        AND: [{ key: "authority", value: SUPERMEMORY_HISTORICAL_AUTHORITY, negate: false }],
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
    if (metadata !== undefined && !isHistoricalEpisodicMetadata(metadata)) {
      continue;
    }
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

export function formatHistoricalRecallBlock(hits: SupermemoryHistoricalHit[]): string {
  if (hits.length === 0) return "";
  const lines = hits.map((hit, index) => {
    const score = hit.score !== undefined ? ` (score=${hit.score.toFixed(2)})` : "";
    return `${index + 1}. ${hit.text}${score}`;
  });
  return [
    "Historical recall (episodic — non-authoritative; D1 org_memory remains canonical):",
    ...lines,
  ].join("\n");
}

type RecallEnv = SupermemoryRecallEnv & {
  CONTINUITY?: { fetch: typeof fetch };
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
};

async function recallViaContinuityBinding(
  env: RecallEnv,
  tenantId: string,
  query: string,
  userId?: string
): Promise<SupermemoryRecallResult | null> {
  if (!env.CONTINUITY || !userId) return null;
  const headers = continuityHeaders(env, tenantId, userId);
  if (!headers) return null;
  const qs = new URLSearchParams({ q: query });
  if (userId) qs.set("user_id", userId);
  try {
    const res = await env.CONTINUITY.fetch(
      `http://internal/v1/continuity/historical-recall?${qs.toString()}`,
      {
        method: "GET",
        headers,
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as SupermemoryRecallResult;
  } catch {
    return null;
  }
}

export async function recallHistoricalContext(
  env: RecallEnv,
  tenantId: string,
  query: string,
  userId?: string
): Promise<SupermemoryRecallResult> {
  if (!query.trim()) {
    return { hits: [], skipped: true, reason: "empty query" };
  }

  const viaContinuity = await recallViaContinuityBinding(env, tenantId, query, userId);
  if (viaContinuity) {
    return viaContinuity;
  }

  // A rejected/unavailable authority must never fall through to a provider
  // key, which would bypass Continuity's participant scope checks.
  return { hits: [], skipped: true, reason: "authorized historical recall unavailable" };
}

export type RetrieveContextOptions = {
  userId?: string;
};

export async function appendHistoricalRecallToContext(
  env: Env,
  tenantId: string,
  query: string,
  context: string,
  options?: RetrieveContextOptions
): Promise<{ context: string; historicalHits: number; historicalSkipped: boolean }> {
  const recall = await recallHistoricalContext(env, tenantId, query, options?.userId);
  if (recall.hits.length === 0) {
    return { context, historicalHits: 0, historicalSkipped: recall.skipped };
  }
  const block = formatHistoricalRecallBlock(recall.hits);
  const merged = context ? `${context}\n\n${block}` : block;
  return { context: merged, historicalHits: recall.hits.length, historicalSkipped: false };
}
