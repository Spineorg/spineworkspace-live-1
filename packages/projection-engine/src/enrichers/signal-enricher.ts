import type { LegacyProjectionRequest, Signal, SpineEntity } from "../types";

/**
 * Signal Enricher — Augments entities with operational signals.
 *
 * Two lanes, merged honestly:
 *
 *   canonical — `env.SPINE` → /api/v1/spine/signals: durable KPI conditions
 *   persisted through the Pipeline canonical writer (spine.signal_records)
 *   joined to their linked Work (kpi_signal_links → work_records). These carry
 *   lifecycle, coverage, quality, confidence, and freshness metadata — the
 *   full evidence-to-action chain.
 *
 *   legacy — `env.INTELLIGENCE` → /v1/signals: operational signals from the
 *   Intelligence service's own store. Kept as a fallback so non-KPI signals
 *   still surface where the canonical lane has no rows yet.
 *
 * Canonical rows win on id collision; when the SPINE binding is absent the
 * lane degrades to legacy-only rather than failing the compose.
 */
export class SignalEnricher {
  constructor(private env: any = {}) {}

  /**
   * Canonical KPI signals for the composed entities, plus their linked Work
   * shaped as work entities so the Workbench's task surface can render the
   * accountable item without a second fetch.
   */
  async enrichCanonical(
    entities: any[],
    request: LegacyProjectionRequest
  ): Promise<{ signals: Signal[]; work: SpineEntity[] }> {
    if (!this.env?.SPINE) {
      return { signals: [], work: [] };
    }
    const entityIds = entities.map((e) => e.id).filter(Boolean);
    if (entityIds.length === 0) return { signals: [], work: [] };

    try {
      const res = await this.env.SPINE.fetch("http://spine/api/v1/spine/signals", {
        method: "POST",
        headers: buildHeaders(request),
        body: JSON.stringify({ entity_ids: entityIds, limit: 100 }),
      });
      if (!res.ok) {
        console.warn("[SignalEnricher] Canonical signal read failed:", res.status);
        return { signals: [], work: [] };
      }
      const data = (await res.json().catch(() => ({ signals: [] }))) as {
        signals?: CanonicalSignalRow[];
      };
      return {
        signals: (data.signals ?? []).map((s) => toCanonicalSignal(s, request.tenant_id)),
        work: (data.signals ?? [])
          .filter((s) => s.work)
          .map((s) => toWorkEntity(s, request.tenant_id)),
      };
    } catch (error) {
      console.error("[SignalEnricher] Canonical signal read error:", error);
      return { signals: [], work: [] };
    }
  }

  async enrich(entities: any[], request: LegacyProjectionRequest): Promise<Signal[]> {
    if (!this.env?.INTELLIGENCE) {
      console.warn("[SignalEnricher] INTELLIGENCE binding not available");
      return [];
    }

    try {
      const entityIds = entities.map((e) => e.id);
      if (entityIds.length === 0) return [];

      const headers = buildHeaders(request);
      const res = await this.env.INTELLIGENCE.fetch("http://internal/v1/signals", {
        method: "POST",
        headers,
        body: JSON.stringify({ entity_ids: entityIds, limit: 50 }),
      });

      if (!res.ok) {
        console.warn("[SignalEnricher] Failed to fetch signals:", res.status);
        return [];
      }

      const data = await res.json().catch(() => ({ signals: [] }));
      return Array.isArray(data) ? data : data.signals || [];
    } catch (error) {
      console.error("[SignalEnricher] Failed to enrich signals:", error);
      return [];
    }
  }
}

/** The joined canonical row served by /api/v1/spine/signals. */
interface CanonicalSignalRow {
  signal_id: string;
  entity_id: string;
  entity_type?: string;
  kpi_id?: string;
  condition?: string;
  severity?: string;
  lifecycle?: string;
  observed_value?: unknown;
  baseline_value?: unknown;
  delta?: unknown;
  delta_percent?: unknown;
  explanation?: string | null;
  confidence?: number | null;
  coverage?: string | null;
  quality?: string | null;
  source_freshness?: Record<string, string> | null;
  valid_until?: string | null;
  evidence?: unknown[];
  recommended_work?: { templateId?: string; objective?: string } | null;
  first_seen_at?: string;
  last_seen_at?: string;
  resolved_at?: string | null;
  resolution?: string | null;
  work?: {
    work_id: string;
    chain_state?: string;
    title?: string;
    status?: string;
    priority?: string;
    owner_id?: string;
    next_action?: string;
    due_at?: string;
    verification_state?: string;
    reconciliation_state?: string;
  } | null;
}

const SIGNAL_SEVERITIES = new Set(["critical", "high", "medium", "low"]);

function toCanonicalSignal(row: CanonicalSignalRow, tenantId: string): Signal {
  const lifecycle = row.lifecycle ?? "detected";
  const timestamp = row.last_seen_at ?? row.first_seen_at ?? new Date().toISOString();
  const acknowledged =
    lifecycle === "acknowledged" || lifecycle === "in_progress" || lifecycle === "resolved";
  // The wire Signal severity enum has four levels; anything outside (e.g.
  // "info" probe signals) projects as "low" with the raw value preserved.
  const severity = (
    row.severity && SIGNAL_SEVERITIES.has(row.severity) ? row.severity : "low"
  ) as Signal["severity"];
  return {
    id: row.signal_id,
    type: "kpi_condition",
    entity_id: row.entity_id,
    entity_type: row.entity_type ?? "account",
    category: "kpi_condition",
    severity,
    title: row.recommended_work?.objective ?? row.condition ?? "KPI condition",
    description: row.explanation ?? "",
    source: "canonical-kpi",
    timestamp,
    read: acknowledged,
    data: {
      kpi_id: row.kpi_id,
      lifecycle,
      raw_severity: row.severity ?? null,
      condition: row.condition ?? null,
      observed_value: row.observed_value ?? null,
      baseline_value: row.baseline_value ?? null,
      delta: row.delta ?? null,
      delta_percent: row.delta_percent ?? null,
    },
    created_at: row.first_seen_at ?? timestamp,
    acknowledged,
    metadata: {
      kpi_id: row.kpi_id,
      work_id: row.work?.work_id,
      lifecycle,
      coverage: row.coverage,
      quality: row.quality,
      confidence: row.confidence,
      source_freshness: row.source_freshness,
      valid_until: row.valid_until,
      evidence: row.evidence,
      resolved_at: row.resolved_at,
      resolution: row.resolution,
      tenant_id: tenantId,
      work: row.work ?? undefined,
    },
  };
}

/**
 * Canonical Work projected as a task-shaped entity so it flows through the
 * Workbench's existing work surface (extractWorkFromEntities → mapWork) —
 * carrying its signal linkage and verification state in metadata.
 */
function toWorkEntity(row: CanonicalSignalRow, tenantId: string): SpineEntity {
  const w = row.work!;
  return {
    id: w.work_id,
    entity_type: "work",
    name: w.title ?? "Signal work",
    status: w.status ?? "open",
    tenant_id: tenantId,
    created_at: row.first_seen_at ?? new Date().toISOString(),
    updated_at: row.last_seen_at ?? new Date().toISOString(),
    due_date: w.due_at,
    metadata: {
      signal_id: row.signal_id,
      kpi_id: row.kpi_id,
      owner: w.owner_id,
      chain_state: w.chain_state,
      priority: w.priority,
      next_action: w.next_action,
      verification_state: w.verification_state,
      reconciliation_state: w.reconciliation_state,
      source: "canonical-kpi-signal",
    },
  } as SpineEntity;
}

function buildHeaders(request: LegacyProjectionRequest): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-tenant-id": request.tenant_id,
    "x-user-id": request.user_id || "",
  };
}
