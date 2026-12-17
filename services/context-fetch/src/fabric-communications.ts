import type { EvidenceItem } from "@spineworkspace/context-contracts";

/** Spine service binding. Transport only — not a tool API. */
export interface SpineEntitiesFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Recent tool rows the normalizer published into Spine Fabric.
 * Mail, calendar, and every other adapter use this same read.
 * These are evidence for the twin. They are not a second copy of the tool.
 */
export function communicationsToEvidence(
  rows: unknown[],
  observedAt: string
): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  for (const raw of rows) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.canonical_id) ?? asString(raw.id);
    const data = isRecord(raw.data) ? raw.data : {};
    const nested = isRecord(data.data) ? data.data : {};
    const entityType = asString(raw.entity_type) ?? "entity";
    const summary =
      asString(data.summary) ??
      asString(nested.summary) ??
      asString(data.subject) ??
      asString(data.title) ??
      asString(data.preview) ??
      asString(data.description) ??
      asString(raw.name);
    if (!id || !summary) continue;
    items.push({
      evidenceId: `fabric:${id}`,
      sourceRef: `spine://entity/${entityType.toLowerCase()}/${id}`,
      observedAt,
      freshness: "recent",
      authority: "canonical",
      summary,
      redacted: false,
      role: "evidence_artifact",
    });
  }
  return items;
}

export async function loadFabricCommunications(
  spine: SpineEntitiesFetcher | undefined,
  tenantId: string,
  observedAt: string
): Promise<EvidenceItem[]> {
  if (!spine || !tenantId) return [];
  try {
    const response = await spine.fetch(
      "https://spine.internal/api/v1/spine/entities?limit=40",
      { headers: { "x-tenant-id": tenantId } }
    );
    if (!response.ok) return [];
    const body: unknown = await response.json();
    const rows = isRecord(body) && Array.isArray(body.data) ? body.data : [];
    return communicationsToEvidence(rows, observedAt);
  } catch {
    return [];
  }
}
