/**
 * Optional Supermemory mirror for G50 org_memory grounding persistence.
 *
 * Active only when SUPERMEMORY_API_KEY is configured. D1 org_memory remains
 * authoritative; Supermemory receives historical/episodic grounding metadata
 * per ADR-2026-09-30-01 (never operational authority).
 */

import type { OrgMemoryGroundingPersistUpdate } from "./continuity-assembler.js";

const SUPERMEMORY_API_BASE = "https://api.supermemory.ai";
const DEFAULT_CONTAINER_TAG = "iw_spine";

export interface ContinuitySupermemoryEnv {
  SUPERMEMORY_API_KEY?: string;
  SUPERMEMORY_CONTAINER_TAG?: string;
}

export type SupermemoryGroundingMirror = (
  updates: OrgMemoryGroundingPersistUpdate[],
  tenantId: string
) => Promise<void>;

export interface SupermemoryGroundingMirrorOptions {
  resolveApiKey: () => string | undefined;
  containerTag?: string;
  fetchImpl?: typeof fetch;
}

export interface SupermemoryGroundingSyncResult {
  synced: number;
  skipped: number;
  errors: string[];
}

/** Stable customId for idempotent org_memory grounding mirrors (max 100 chars). */
export function buildOrgMemorySupermemoryCustomId(tenantId: string, memoryId: string): string {
  const raw = `org_mem_${tenantId}_${memoryId}`.replace(/[^a-zA-Z0-9_.-]/g, "_");
  return raw.length > 100 ? raw.slice(0, 100) : raw;
}

export function parseStaleGroundingState(contentJson: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(contentJson) as Record<string, unknown>;
    const groundingState = parsed.groundingState ?? parsed.grounding_state;
    if (groundingState && typeof groundingState === "object" && !Array.isArray(groundingState)) {
      return groundingState as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function buildGroundingDocumentContent(tenantId: string, memoryId: string): string {
  return [
    "SpineWorkspace org_memory grounding mirror (historical/episodic).",
    `tenant=${tenantId}`,
    `memory=${memoryId}`,
    "D1 org_memory remains the governed operational authority.",
  ].join(" ");
}

function buildGroundingMetadata(
  tenantId: string,
  update: OrgMemoryGroundingPersistUpdate,
  groundingState: Record<string, unknown>
): Record<string, string | number | boolean> {
  const metadata: Record<string, string | number | boolean> = {
    source: "spine_org_memory",
    tenantId,
    memoryId: update.memoryId,
    authority: "historical_episodic",
    stale: true,
    mirroredAt: new Date().toISOString(),
    groundingStateJson: JSON.stringify(groundingState),
  };
  if (update.lineageRef) {
    metadata.lineageRef = update.lineageRef;
  }
  return metadata;
}

export async function syncOrgMemoryGroundingToSupermemory(
  options: SupermemoryGroundingMirrorOptions,
  tenantId: string,
  updates: OrgMemoryGroundingPersistUpdate[]
): Promise<SupermemoryGroundingSyncResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const containerTag = options.containerTag ?? DEFAULT_CONTAINER_TAG;
  let synced = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const update of updates) {
    const groundingState = parseStaleGroundingState(update.contentJson);
    if (!groundingState) {
      skipped += 1;
      continue;
    }

    const customId = buildOrgMemorySupermemoryCustomId(tenantId, update.memoryId);
    const metadata = buildGroundingMetadata(tenantId, update, groundingState);

    try {
      const bearer = options.resolveApiKey();
      if (!bearer) return { synced, skipped, errors };
      const patched = await patchSupermemoryGroundingMetadata(fetchImpl, bearer, customId, {
        containerTag,
        metadata,
      });
      if (patched) {
        synced += 1;
        continue;
      }

      const created = await createSupermemoryGroundingDocument(fetchImpl, bearer, {
        customId,
        containerTag,
        content: buildGroundingDocumentContent(tenantId, update.memoryId),
        metadata,
      });
      if (created) {
        synced += 1;
      } else {
        errors.push(`${update.memoryId}: create failed`);
      }
    } catch (err) {
      errors.push(`${update.memoryId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { synced, skipped, errors };
}

async function patchSupermemoryGroundingMetadata(
  fetchImpl: typeof fetch,
  bearer: string,
  customId: string,
  body: { containerTag: string; metadata: Record<string, string | number | boolean> }
): Promise<boolean> {
  const response = await fetchImpl(`${SUPERMEMORY_API_BASE}/v3/documents/${customId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (response.status === 404) return false;
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`PATCH ${customId} failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }
  return true;
}

async function createSupermemoryGroundingDocument(
  fetchImpl: typeof fetch,
  bearer: string,
  body: {
    customId: string;
    containerTag: string;
    content: string;
    metadata: Record<string, string | number | boolean>;
  }
): Promise<boolean> {
  const response = await fetchImpl(`${SUPERMEMORY_API_BASE}/v3/documents`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`POST ${body.customId} failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }
  return true;
}

export function createSupermemoryGroundingMirror(
  env: ContinuitySupermemoryEnv
): SupermemoryGroundingMirror | null {
  const apiKey = env.SUPERMEMORY_API_KEY;
  if (!apiKey) return null;

  const containerTag = env.SUPERMEMORY_CONTAINER_TAG ?? DEFAULT_CONTAINER_TAG;

  return async (updates, tenantId) => {
    if (updates.length === 0) return;
    const result = await syncOrgMemoryGroundingToSupermemory(
      { resolveApiKey: () => apiKey, containerTag },
      tenantId,
      updates
    );
    if (result.errors.length > 0) {
      console.warn("[continuity] Supermemory grounding mirror partial failure", {
        tenantId,
        synced: result.synced,
        skipped: result.skipped,
        errorCount: result.errors.length,
      });
    }
  };
}
