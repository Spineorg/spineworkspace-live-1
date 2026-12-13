import type { ApprovalOutcome } from "@spineworkspace/contracts";
import { readOwnedWork } from "./owned-work";
import type { ApprovalReviewScope } from "./workspace-approval-review";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

export async function readApprovalWorkResumption(outcome: ApprovalOutcome, planActor: string, scope: ApprovalReviewScope, deps: {
  db?: D1Database; pipeline?: { fetch(request: Request): Promise<Response> }; serviceSecret: string;
}): Promise<Response> {
  if (planActor !== scope.actorId || !outcome.work_id) return reply({ error: "owned_work_required" }, 403);
  if (!deps.db || !deps.pipeline || !deps.serviceSecret) return reply({ error: "work_resumption_unavailable" }, 503);
  try {
    const work = await readOwnedWork(deps.db, scope, outcome.work_id);
    if (!work || work.id !== outcome.work_id || typeof work.title !== "string" || work.title.length > 1_000 || typeof work.state !== "string")
      return reply({ error: "owned_work_not_found" }, 404);
    const context = { scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actorId: scope.actorId },
      planId: outcome.execution_plan_id, planHash: outcome.plan_hash,
      work: { id: work.id, title: work.title, state: work.state }, outcome };
    if (!outcome.complete || !outcome.execution?.receipt) return reply({ ...context, continuity: { state: "pending", runId: null } });
    const { execution } = outcome;
    const receipt = execution.receipt;
    if (!receipt) return reply({ error: "work_resumption_unavailable" }, 503);
    const target = new URL("https://pipeline/v1/continuity-resume");
    for (const [key, value] of Object.entries({ work_id: work.id, plan_id: outcome.execution_plan_id,
      plan_hash: outcome.plan_hash, execution_id: execution.id, receipt_id: receipt.id })) target.searchParams.set(key, value);
    const response = await deps.pipeline.fetch(new Request(target, { headers: {
      "x-service-secret": deps.serviceSecret, "x-tenant-id": scope.tenantId,
      "x-workspace-id": scope.workspaceId, "x-actor-id": scope.actorId,
    }, redirect: "manual", signal: AbortSignal.timeout(8_000) }));
    if (!response.ok) return reply({ error: "work_resumption_unavailable" }, 503);
    const raw: unknown = await response.json();
    if (!raw || typeof raw !== "object" || !("scope" in raw) || !raw.scope || typeof raw.scope !== "object" ||
      !("tenantId" in raw.scope) || raw.scope.tenantId !== scope.tenantId ||
      !("workspaceId" in raw.scope) || raw.scope.workspaceId !== scope.workspaceId ||
      !("actorId" in raw.scope) || raw.scope.actorId !== scope.actorId ||
      !("workId" in raw) || raw.workId !== work.id || !("planId" in raw) || raw.planId !== outcome.execution_plan_id ||
      !("planHash" in raw) || raw.planHash !== outcome.plan_hash || !("executionId" in raw) || raw.executionId !== execution.id ||
      !("receiptId" in raw) || raw.receiptId !== receipt.id || !("state" in raw) || !("continuityRunId" in raw) ||
      !(raw.state === "ready" ? typeof raw.continuityRunId === "string" && raw.continuityRunId.length > 0 && raw.continuityRunId.length <= 240
        : raw.state === "pending" && raw.continuityRunId === null)) return reply({ error: "work_resumption_readback_invalid" }, 503);
    return reply({ ...context, continuity: { state: raw.state, runId: raw.continuityRunId } });
  } catch { return reply({ error: "work_resumption_unavailable" }, 503); }
}
