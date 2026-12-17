/**
 * Surface model for the Platform Console.
 *
 * A surface is one operator screen. It declares the scope it needs and a loader
 * that returns a normalised payload. The payload always carries an explicit
 * state and its evidence, so the UI can never render a blank panel that looks
 * like a healthy zero.
 */

import type { OperatorActor } from "@spineworkspace/operator-auth/authority";
import type { SupportAccessState } from "@spineworkspace/operator-auth/support-access";
import type { OperatorScope } from "@spineworkspace/operator-auth/roles";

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
  actor: OperatorActor;
  support: SupportAccessState;
  /** The caller's own verified credential, forwarded to the gateway. */
  authorization?: string;
}

export interface SurfaceDefinition {
  id: string;
  path: string;
  title: string;
  description: string;
  group: string;
  scope: OperatorScope;
  load: (context: SurfaceContext) => Promise<SurfacePayload>;
}

export function emptyPayload(
  definition: Pick<SurfaceDefinition, "id" | "title" | "description">,
  state: SurfaceState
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
