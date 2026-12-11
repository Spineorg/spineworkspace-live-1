/** Workspace-scoped observations from Pipeline; a processed checkpoint is not source readback proof. */
export const PIPELINE_STAGES = ["analyze", "classify", "filter", "refine", "extract", "validate", "sanity", "sectorize"] as const;
export type PipelineStage = typeof PIPELINE_STAGES[number];
export const PIPELINE_OBSERVATIONS = ["started", "processed", "filtered", "quarantined", "retrying", "failed", "paused"] as const;
export type PipelineObservation = typeof PIPELINE_OBSERVATIONS[number];
export interface PipelineWorkflowControl {
  id: "normalization";
  revision: number;
  enabled: boolean;
  pendingIntakeCount: number;
  deliveryUnconfirmedCount: number;
  updatedAt: string | null;
  updatedBy: string | null;
}
export interface PipelineRunObservation {
  id: string;
  traceId: string;
  source: string;
  sourceType: string;
  runsAs: string | null;
  bindingId: string | null;
  firstObservedAt: string;
  lastObservedAt: string;
  latestStage: PipelineStage;
  latestObservation: PipelineObservation;
  checkpointCount: number;
  errorCount: number;
}
export interface PipelineStepObservation {
  id: string;
  runId: string;
  stage: PipelineStage;
  attempt: number;
  observation: PipelineObservation;
  observedAt: string;
  durationMs: number | null;
}
export interface PipelineConsoleEvidence {
  version: "pipeline-console.v1";
  scope: { tenantId: string; workspaceId: string; principalId: string };
  observedAt: string;
  workflow: PipelineWorkflowControl;
  runs: PipelineRunObservation[];
  steps: PipelineStepObservation[];
  truncated: boolean;
}
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 240;
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const isPipelineRunId = (value: unknown): value is string => typeof value === "string" && /^pr_[a-f0-9]{64}$/.test(value);
export const isPipelineStage = (value: unknown): value is PipelineStage => PIPELINE_STAGES.some(stage => stage === value);
export const isPipelineObservation = (value: unknown): value is PipelineObservation => PIPELINE_OBSERVATIONS.some(state => state === value);
export function parsePipelineConsoleEvidence(value: unknown, expected: PipelineConsoleEvidence["scope"]): PipelineConsoleEvidence | null {
  const body = object(value), scope = object(body?.scope), workflow = object(body?.workflow);
  if (!body || body.version !== "pipeline-console.v1" || !scope || !workflow ||
      scope.tenantId !== expected.tenantId || scope.workspaceId !== expected.workspaceId || scope.principalId !== expected.principalId ||
      !instant(body.observedAt) || workflow.id !== "normalization" || !count(workflow.revision) || typeof workflow.enabled !== "boolean" || !count(workflow.pendingIntakeCount) || !count(workflow.deliveryUnconfirmedCount) || workflow.deliveryUnconfirmedCount > workflow.pendingIntakeCount ||
      !(workflow.updatedAt === null || instant(workflow.updatedAt)) || !(workflow.updatedBy === null || text(workflow.updatedBy)) ||
      !Array.isArray(body.runs) || body.runs.length > 100 || !Array.isArray(body.steps) || body.steps.length > 500 || typeof body.truncated !== "boolean") return null;
  const runs: PipelineRunObservation[] = [], steps: PipelineStepObservation[] = [];
  const ids = new Set<string>();
  for (const value of body.runs) {
    const row = object(value);
    if (!row || !isPipelineRunId(row.id) || ids.has(row.id) || !text(row.traceId) || !text(row.source) || !text(row.sourceType) ||
        !(row.runsAs === null || text(row.runsAs)) || !(row.bindingId === null || text(row.bindingId)) ||
        !instant(row.firstObservedAt) || !instant(row.lastObservedAt) || Date.parse(row.lastObservedAt) < Date.parse(row.firstObservedAt) ||
        !isPipelineStage(row.latestStage) || !isPipelineObservation(row.latestObservation) || !count(row.checkpointCount) || !count(row.errorCount)) return null;
    ids.add(row.id);
    runs.push({ id: row.id, traceId: row.traceId, source: row.source, sourceType: row.sourceType,
      runsAs: typeof row.runsAs === "string" ? row.runsAs : null, bindingId: typeof row.bindingId === "string" ? row.bindingId : null, firstObservedAt: row.firstObservedAt, lastObservedAt: row.lastObservedAt,
      latestStage: row.latestStage, latestObservation: row.latestObservation, checkpointCount: row.checkpointCount, errorCount: row.errorCount });
  }
  const stepIds = new Set<string>();
  for (const value of body.steps) {
    const row = object(value);
    if (!row || !text(row.id) || stepIds.has(row.id) || !isPipelineRunId(row.runId) || !ids.has(row.runId) || !isPipelineStage(row.stage) ||
        !count(row.attempt) || !isPipelineObservation(row.observation) || !instant(row.observedAt) || !(row.durationMs === null || count(row.durationMs))) return null;
    stepIds.add(row.id);
    steps.push({ id: row.id, runId: row.runId, stage: row.stage, attempt: row.attempt,
      observation: row.observation, observedAt: row.observedAt, durationMs: typeof row.durationMs === "number" ? row.durationMs : null });
  }
  return { version: "pipeline-console.v1", scope: { ...expected }, observedAt: body.observedAt,
    workflow: { id: "normalization", revision: workflow.revision, enabled: workflow.enabled, pendingIntakeCount: workflow.pendingIntakeCount, deliveryUnconfirmedCount: workflow.deliveryUnconfirmedCount, updatedAt: typeof workflow.updatedAt === "string" ? workflow.updatedAt : null, updatedBy: typeof workflow.updatedBy === "string" ? workflow.updatedBy : null },
    runs, steps, truncated: body.truncated };
}
