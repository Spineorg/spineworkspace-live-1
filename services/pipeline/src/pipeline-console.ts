import { drainHeldPipelineIntake } from "./pipeline-intake-hold";
import {
  isPipelineRunId, isPipelineStage, parsePipelineConsoleEvidence,
  type PipelineConsoleEvidence, type PipelineObservation, type PipelineWorkflowControl,
} from "@spineworkspace/contracts";
import type { PipelineMessage } from "./normalizer/index";

export interface PipelineConsoleScope { tenantId: string; workspaceId: string; principalId: string }
export interface PipelineConsoleEnv { CACHE_DB?: D1Database; SERVICE_SECRET?: string; PIPELINE_QUEUE?: Pick<Queue, "send"> }
type WorkflowRow = { revision: number; enabled: number; updated_at: string | null; updated_by: string | null; request_key: string | null };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const bounded = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 240;

/** Workspace provenance is issued by admitted ingress, never copied out of the business payload. */
export function pipelineObservationScope(message: PipelineMessage): { tenantId: string; workspaceId: string; bindingId: string | null } | null {
  if (!["loader_creamy", "loader_delta", "loader_full", "connector_sync", "webhook", "manual"].includes(message.source_type)) return null;
  const workspaceId = message.metadata.workspace_hydration?.workspaceId ?? message.metadata.workspace_id;
  if (!bounded(message.tenant_id) || !bounded(workspaceId) || !bounded(message.metadata.trace_id) || !isPipelineStage(message.stage)) return null;
  if (message.metadata.identity && message.metadata.identity.tenant_id !== message.tenant_id) return null;
  const bindingId = message.metadata.workspace_hydration?.bindingId ?? message.metadata.binding_id ?? null;
  if (bindingId !== null && !bounded(bindingId)) return null;
  return { tenantId: message.tenant_id, workspaceId, bindingId };
}
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}
export async function readPipelineWorkflow(db: D1Database, tenantId: string, workspaceId: string): Promise<PipelineWorkflowControl> {
  const row = await db.prepare(`SELECT revision, enabled, updated_at, updated_by FROM pipeline_workflow_controls
    WHERE tenant_id = ? AND workspace_id = ?`).bind(tenantId, workspaceId).first<WorkflowRow>();
  const pending = await db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN last_error_code = 'delivery_unconfirmed' THEN 1 ELSE 0 END), 0) AS unconfirmed FROM pipeline_paused_intake WHERE tenant_id = ? AND workspace_id = ?`)
    .bind(tenantId, workspaceId).first<{ n: number; unconfirmed: number }>();
  if (!pending || !Number.isSafeInteger(pending.n) || pending.n < 0 || !Number.isSafeInteger(pending.unconfirmed) || pending.unconfirmed < 0 || pending.unconfirmed > pending.n || row &&
      (!Number.isSafeInteger(row.revision) || row.revision < 0 || ![0, 1].includes(row.enabled) ||
       (row.revision === 0 ? row.enabled !== 1 || row.updated_at !== null || row.updated_by !== null
         : !bounded(row.updated_by) || !Number.isFinite(Date.parse(row.updated_at ?? "")))))
    throw new Error("pipeline_workflow_evidence_invalid");
  // No override means the existing built-in normalization workflow accepts intake.
  return { id: "normalization", revision: row?.revision ?? 0, enabled: row ? row.enabled === 1 : true, pendingIntakeCount: pending.n, deliveryUnconfirmedCount: pending.unconfirmed,
    updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
}

/** Observability writes never turn a lost checkpoint acknowledgement into a repeated provider/canonical effect. */
export async function recordPipelineObservation(db: D1Database | undefined, message: PipelineMessage,
  delivery: { id: string; attempts: number }, observation: PipelineObservation, durationMs: number | null): Promise<void> {
  const scope = pipelineObservationScope(message);
  if (!scope || !db) return;
  const identity = message.metadata.identity;
  const recordIdentity = identity ? [identity.provider, identity.provider_account_id, identity.entity_type, identity.provider_record_id, identity.content_hash]
    : [message.source, message.payload._entity_type ?? null, message.payload._source_id ?? message.payload.source_id ?? null];
  // Missing per-record identity must not collapse several records sharing a loader trace.
  if (!identity && !recordIdentity[2]) return;
  const runId = `pr_${await digest(JSON.stringify([scope.tenantId, scope.workspaceId, message.metadata.trace_id, recordIdentity]))}`;
  const id = await digest(JSON.stringify([delivery.id, delivery.attempts, observation]));
  const now = new Date().toISOString();
  const results = await db.batch([
    db.prepare(`INSERT INTO pipeline_console_steps
      (tenant_id, workspace_id, id, run_id, stage, attempt, observation, observed_at, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, workspace_id, id) DO NOTHING`)
      .bind(scope.tenantId, scope.workspaceId, id, runId, message.stage, delivery.attempts, observation, now,
        durationMs === null ? null : Math.max(0, Math.round(durationMs))),
    db.prepare(`INSERT INTO pipeline_console_runs
      (tenant_id, workspace_id, id, trace_id, source, source_type, runs_as, binding_id, first_observed_at, last_observed_at, latest_step_sequence, latest_stage, latest_observation)
      SELECT tenant_id, workspace_id, run_id, ?, ?, ?, ?, ?, observed_at, observed_at, rowid, stage, observation
      FROM pipeline_console_steps WHERE tenant_id = ? AND workspace_id = ? AND id = ?
      ON CONFLICT(tenant_id, workspace_id, id) DO UPDATE SET last_observed_at = excluded.last_observed_at,
        latest_step_sequence = excluded.latest_step_sequence, latest_stage = excluded.latest_stage, latest_observation = excluded.latest_observation
      WHERE excluded.latest_step_sequence > pipeline_console_runs.latest_step_sequence`)
      .bind(message.metadata.trace_id, message.source, message.source_type,
        bounded(message.metadata.actor_id) ? message.metadata.actor_id : null, scope.bindingId, scope.tenantId, scope.workspaceId, id),
  ]);
  if (results.some(result => !result.success)) throw new Error("pipeline_observation_write_failed");
}

export async function readPipelineConsole(db: D1Database, scope: PipelineConsoleScope, runId?: string): Promise<PipelineConsoleEvidence> {
  const workflow = await readPipelineWorkflow(db, scope.tenantId, scope.workspaceId);
  const query = db.prepare(`SELECT r.id, r.trace_id AS traceId, r.source, r.source_type AS sourceType,
      r.runs_as AS runsAs, r.binding_id AS bindingId, r.first_observed_at AS firstObservedAt, r.last_observed_at AS lastObservedAt,
      r.latest_stage AS latestStage, r.latest_observation AS latestObservation,
      (SELECT COUNT(*) FROM pipeline_console_steps s WHERE s.tenant_id = r.tenant_id AND s.workspace_id = r.workspace_id AND s.run_id = r.id
        AND s.observation = 'processed') AS checkpointCount,
      (SELECT COUNT(*) FROM pipeline_console_steps s WHERE s.tenant_id = r.tenant_id AND s.workspace_id = r.workspace_id AND s.run_id = r.id
        AND s.observation IN ('failed', 'retrying', 'quarantined')) AS errorCount
    FROM pipeline_console_runs r WHERE r.tenant_id = ? AND r.workspace_id = ? ${runId ? "AND r.id = ?" : ""}
    ORDER BY r.last_observed_at DESC, r.id LIMIT 101`);
  const runs = await (runId ? query.bind(scope.tenantId, scope.workspaceId, runId) : query.bind(scope.tenantId, scope.workspaceId)).all();
  const steps = runId ? await db.prepare(`SELECT id, run_id AS runId, stage, attempt, observation, observed_at AS observedAt, duration_ms AS durationMs
    FROM pipeline_console_steps WHERE tenant_id = ? AND workspace_id = ? AND run_id = ? ORDER BY observed_at, id LIMIT 501`)
    .bind(scope.tenantId, scope.workspaceId, runId).all() : { success: true, results: [] };
  if (!runs.success || !steps.success) throw new Error("pipeline_console_read_failed");
  const parsed = parsePipelineConsoleEvidence({ version: "pipeline-console.v1", scope, workflow,
    observedAt: new Date().toISOString(), runs: runs.results.slice(0, 100), steps: steps.results.slice(0, 500),
    truncated: runs.results.length > 100 || steps.results.length > 500 }, scope);
  if (!parsed) throw new Error("pipeline_console_invalid_evidence");
  return parsed;
}

async function setWorkflow(request: Request, db: D1Database, scope: PipelineConsoleScope, queue?: Pick<Queue, "send">): Promise<Response> {
  const raw = await request.text();
  if (raw.length > 1500) return reply({ error: "invalid_workflow_change" }, 400);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply({ error: "invalid_workflow_change" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "invalid_workflow_change" }, 400);
  const fields = body as Record<string, unknown>;
  if (Object.keys(fields).some(key => !["revision", "enabled", "requestKey"].includes(key)) ||
      typeof fields.revision !== "number" || !Number.isSafeInteger(fields.revision) || fields.revision < 0 ||
      typeof fields.enabled !== "boolean" || !bounded(fields.requestKey)) return reply({ error: "invalid_workflow_change" }, 400);
  if (fields.enabled && !queue) return reply({ error: "pipeline_queue_unavailable" }, 503);
  const now = new Date().toISOString(), enabled = fields.enabled ? 1 : 0;
  const results = await db.batch([
    db.prepare(`INSERT INTO pipeline_workflow_controls (tenant_id, workspace_id, revision, enabled) VALUES (?, ?, 0, 1)
      ON CONFLICT(tenant_id, workspace_id) DO NOTHING`).bind(scope.tenantId, scope.workspaceId),
    db.prepare(`INSERT INTO pipeline_workflow_changes (tenant_id, workspace_id, request_key, expected_revision, enabled, actor_id, created_at)
      SELECT tenant_id, workspace_id, ?, revision, ?, ?, ? FROM pipeline_workflow_controls
      WHERE tenant_id = ? AND workspace_id = ? AND revision = ?
      ON CONFLICT(tenant_id, workspace_id, request_key) DO NOTHING`)
      .bind(fields.requestKey, enabled, scope.principalId, now, scope.tenantId, scope.workspaceId, fields.revision),
    db.prepare(`UPDATE pipeline_workflow_controls SET enabled = ?, revision = revision + 1, updated_at = ?, updated_by = ?, request_key = ?
      WHERE tenant_id = ? AND workspace_id = ? AND revision = ? AND EXISTS (
        SELECT 1 FROM pipeline_workflow_changes c WHERE c.tenant_id = pipeline_workflow_controls.tenant_id
          AND c.workspace_id = pipeline_workflow_controls.workspace_id AND c.request_key = ?
          AND c.expected_revision = ? AND c.enabled = ? AND c.actor_id = ?)`)
      .bind(enabled, now, scope.principalId, fields.requestKey, scope.tenantId, scope.workspaceId, fields.revision,
        fields.requestKey, fields.revision, enabled, scope.principalId),
  ]);
  if (results.some(result => !result.success)) throw new Error("workflow_write_failed");
  const row = await db.prepare(`SELECT revision, enabled, request_key, updated_by FROM pipeline_workflow_controls WHERE tenant_id = ? AND workspace_id = ?`)
    .bind(scope.tenantId, scope.workspaceId).first<WorkflowRow>();
  if (!row || row.revision !== fields.revision + 1 || row.enabled !== enabled || row.request_key !== fields.requestKey || row.updated_by !== scope.principalId)
    return reply({ error: "workflow_revision_conflict" }, 409);
  if (enabled && queue) {
    try { await drainHeldPipelineIntake(db, queue, scope); }
    catch { /* The durable hold remains for the scheduled drain; no resumed-work claim. */ }
  }
  // A second, independently authenticated GET is required in the Console before displaying success.
  return reply({ accepted: true, revision: row.revision });
}

export async function handlePipelineConsole(request: Request, env: PipelineConsoleEnv): Promise<Response> {
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) return reply({ error: "forbidden" }, 403);
  const scope = { tenantId: request.headers.get("x-tenant-id") ?? "", workspaceId: request.headers.get("x-workspace-id") ?? "",
    principalId: request.headers.get("x-actor-id") ?? "" };
  const role = request.headers.get("x-actor-role") ?? "";
  if (!Object.values(scope).every(bounded) || !["owner", "admin", "member", "manager", "analyst", "operator"].includes(role)) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url), prefix = "/internal/console/pipelines", suffix = url.pathname.slice(prefix.length);
  if (!url.pathname.startsWith(prefix) || url.search || !["", "/runs", "/workflow"].includes(suffix) && !/^\/runs\/pr_[a-f0-9]{64}$/.test(suffix))
    return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "PUT" && suffix === "/workflow")) return reply({ error: "method_not_allowed" }, 405);
  if (request.method === "PUT" && !["owner", "admin"].includes(role)) return reply({ error: "forbidden" }, 403);
  if (!env.CACHE_DB) return reply({ error: "pipeline_console_unavailable" }, 503);
  try {
    if (request.method === "PUT") return await setWorkflow(request, env.CACHE_DB, scope, env.PIPELINE_QUEUE);
    const runId = suffix.startsWith("/runs/") ? suffix.slice(6) : undefined;
    if (runId !== undefined && !isPipelineRunId(runId)) return reply({ error: "route_not_found" }, 404);
    const result = await readPipelineConsole(env.CACHE_DB, scope, runId);
    return runId && !result.runs.length ? reply({ error: "run_not_found" }, 404) : reply(result);
  } catch {
    return reply({ error: "pipeline_console_unavailable" }, 503);
  }
}
