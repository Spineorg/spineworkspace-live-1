import type { MemoryItem } from "@spineworkspace/context-contracts";

export interface ApprovedOrgMemoryRow {
  id: string;
  topic?: string | null;
  category?: string | null;
  content?: string | null;
  confidence?: number | null;
  lineage_ref?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  updated_at?: string | null;
}

/** Internal Pipeline read: governed org_memory rows in `approved` state (Orient bundle). */
export async function fetchApprovedOrgMemoryFromPipeline(
  pipeline: Fetcher | undefined,
  tenantId: string,
  options?: { entitySpineId?: string; limit?: number }
): Promise<ApprovedOrgMemoryRow[]> {
  if (!pipeline) return [];
  const limit = Math.min(Math.max(options?.limit ?? 80, 1), 200);
  const params = new URLSearchParams({ limit: String(limit) });
  if (options?.entitySpineId) {
    params.set("entity_id", options.entitySpineId);
  }
  const response = await pipeline.fetch(
    new Request(`https://pipeline.internal/v1/memory/promotion/approved?${params}`, {
      method: "GET",
      headers: {
        "x-tenant-id": tenantId,
        "cf-worker": "spineworkspace-context-fetch",
      },
    })
  );
  if (!response.ok) return [];
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    data?: ApprovedOrgMemoryRow[];
  } | null;
  if (!body?.success || !Array.isArray(body.data)) return [];
  return body.data;
}

export function approvedOrgMemoryToMemoryItems(rows: ApprovedOrgMemoryRow[]): MemoryItem[] {
  return rows.map((row) => {
    const summary =
      (typeof row.topic === "string" && row.topic.trim()) ||
      (typeof row.content === "string" ? row.content.slice(0, 280) : "") ||
      row.id;
    const observedAt =
      (typeof row.approved_at === "string" && row.approved_at) ||
      (typeof row.updated_at === "string" && row.updated_at) ||
      new Date(0).toISOString();
    const sourceRefs: string[] = [];
    if (row.lineage_ref) sourceRefs.push(`spine:${row.lineage_ref}`);
    sourceRefs.push(`org_memory:${row.id}`);
    return {
      memoryId: row.id,
      summary,
      sourceRefs,
      observedAt,
      ...(typeof row.confidence === "number" ? { confidence: row.confidence } : {}),
      authority: "canonical",
      role: "approved_memory",
      governanceState: "approved",
      writeAuthority: "pipeline-org-memory",
    };
  });
}
