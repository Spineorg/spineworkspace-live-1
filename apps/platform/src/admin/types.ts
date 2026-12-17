/**
 * Recovered Platform Admin surface model. Each payload carries explicit state
 * and evidence so an empty or unavailable source cannot look like a healthy zero.
 * Operator-specific Next.js authority types are intentionally not imported here.
 */

export type SurfaceState = "ok" | "partial" | "empty" | "not-configured" | "unavailable";
export type NoticeTone = "info" | "success" | "warning" | "destructive" | "policy";
export type MetricTone = "success" | "warning" | "danger" | "info" | "neutral";

export interface SurfaceNotice {
  tone: NoticeTone;
  title: string;
  body?: string;
}

export interface SurfaceMetric {
  label: string;
  value: string;
  tone?: MetricTone;
  hint?: string;
}

export interface SurfaceColumn {
  key: string;
  label: string;
  mono?: boolean;
}

export type SurfaceCell = string | number | boolean | null;

export interface SurfaceTable {
  title: string;
  description?: string;
  columns: SurfaceColumn[];
  rows: Record<string, SurfaceCell>[];
  emptyMessage: string;
  state?: SurfaceState;
}

export interface SurfaceFieldGroup {
  title: string;
  fields: { label: string; value: string; mono?: boolean }[];
}

export interface SurfaceEvidence {
  source: string;
  timestamp?: string;
  detail?: string;
}

export interface SurfacePayload {
  id: string;
  title: string;
  description: string;
  state: SurfaceState;
  observedAt: string;
  notices: SurfaceNotice[];
  metrics: SurfaceMetric[];
  tables: SurfaceTable[];
  fieldGroups: SurfaceFieldGroup[];
  evidence: SurfaceEvidence[];
}

export interface SurfaceContext {
  /** The caller's own verified credential, forwarded only by an API adapter. */
  authorization?: string;
}

export interface SurfaceDefinition {
  id: string;
  path: string;
  title: string;
  description: string;
  group: string;
  scope: string;
  load: (context: SurfaceContext) => Promise<SurfacePayload>;
}

export function emptyPayload(
  definition: Pick<SurfaceDefinition, "id" | "title" | "description">,
  state: SurfaceState,
): SurfacePayload {
  return {
    id: definition.id,
    title: definition.title,
    description: definition.description,
    state,
    observedAt: new Date().toISOString(),
    notices: [],
    metrics: [],
    tables: [],
    fieldGroups: [],
    evidence: [],
  };
}
