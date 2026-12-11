import { D1AuthorityStore, PERSONAL_HUBSPOT_UPDATE_TOOL, verifyPlanIntegrity, type ActorContext, type D1Like } from "@spineworkspace/capability";
import { currentReviewer, ReviewDenied } from "./human-decisions";
import { readDecisionOutcome } from "./decision-outcome";
import { changeConsolePolicy, readConsolePolicy } from "./console-policy";

const views = new Set(["activity", "executions", "audit", "traces", "observability", "policies"]);
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** A projection of actual Govern authority, not a second execution engine. */
export async function handleGovernanceConsole(request: Request, deps: {
  db?: D1Like; connectionsDb?: D1Like; actor: ActorContext | null; trusted: boolean;
}): Promise<Response> {
  if (!deps.trusted) return reply({ error: "forbidden" }, 403);
  if (!deps.actor) return reply({ error: "authentication_required" }, 401);
  if (!deps.db || !deps.connectionsDb) return reply({ error: "governance_console_unavailable" }, 503);
  const { db, connectionsDb } = deps;
  const url = new URL(request.url), view = url.pathname.split("/").at(-1) ?? "";
  if (!views.has(view) || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "PUT" && view === "policies")) return reply({ error: "method_not_allowed" }, 405);
  try {
    const actor = await currentReviewer(connectionsDb, deps.actor);
    const administrator = actor.roles.some(role => role === "Owner" || role === "Admin");
    if (view !== "activity" && !administrator) return reply({ error: "governance_admin_required" }, 403);
    if (request.method === "PUT") {
      const text = await request.text();
      if (text.length > 24_000) return reply({ error: "invalid_policy_change" }, 400);
      return reply(await changeConsolePolicy(db, actor, JSON.parse(text)));
    }
    const scope = { tenantId: actor.tenantId, workspaceId: actor.workspaceId, principalId: actor.actorId };
    const rows = [];
    let truncated = false;
    let policy, policyChanges;
    if (view === "policies") {
      policy = (await readConsolePolicy(db, actor.tenantId)).publicPolicy;
      const changes = await db.prepare(`SELECT id, policy_id AS policyId, previous_policy_id AS previousPolicyId,
        version, changed_by AS changedBy, changed_at AS changedAt, reason FROM governance_policy_changes
        WHERE tenant_id = ? ORDER BY revision DESC LIMIT 51`).bind(actor.tenantId).all();
      if (!changes.results) throw new Error("policy_history_unavailable");
      policyChanges = changes.results.slice(0, 50);
      truncated = changes.results.length > 50;
    } else {
      // A personal grant's plan metadata is visible only to its actual owner.
      // Activity is always the current person's activity, including for admins.
      const selected = await db.prepare(`SELECT id FROM execution_plans p
        WHERE p.tenant_id = ? AND p.workspace_id = ?
          AND (p.tool_capability_id != ? OR p.actor_id = ?)
          AND (? != 'activity' OR p.actor_id = ?)
          AND (? != 'executions' OR EXISTS (SELECT 1 FROM execution_idempotency i
            WHERE i.tenant_id = p.tenant_id AND i.idempotency_key = p.idempotency_key))
        ORDER BY p.created_at DESC, p.id DESC LIMIT 51`)
        .bind(actor.tenantId, actor.workspaceId, PERSONAL_HUBSPOT_UPDATE_TOOL, actor.actorId, view, actor.actorId, view)
        .all<{ id: string }>();
      if (!selected.results) throw new Error("ledger_read_unavailable");
      truncated = selected.results.length > 50;
      const store = new D1AuthorityStore(db);
      for (const selectedPlan of selected.results.slice(0, 50)) {
        const plan = await store.getExecutionPlan(actor.tenantId, selectedPlan.id);
        if (!plan || plan.tenantId !== actor.tenantId || plan.workspaceId !== actor.workspaceId ||
          (view === "activity" && plan.actorId !== actor.actorId) ||
          (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL && plan.actorId !== actor.actorId) ||
          !(await verifyPlanIntegrity(plan))) throw new Error("ledger_plan_invalid");
        const decisions = await db.prepare(`SELECT id FROM governance_decisions WHERE tenant_id = ? AND execution_plan_id = ? LIMIT 2`)
          .bind(actor.tenantId, plan.id).all<{ id: string }>();
        if (decisions.results?.length !== 1) throw new Error("ledger_decision_ambiguous");
        const decision = await store.getGovernanceDecision(actor.tenantId, decisions.results[0].id);
        if (!decision || decision.tenantId !== actor.tenantId || decision.workspaceId !== actor.workspaceId || decision.planHash !== plan.planHash ||
          decision.actorId !== plan.actorId || decision.executionPlanId !== plan.id) throw new Error("ledger_decision_invalid");
        const outcome = await readDecisionOutcome(db, plan, decision);
        rows.push({ planId: plan.id, capabilityId: plan.capabilityId, risk: plan.riskClass,
          requestedAt: plan.createdAt, correlationId: plan.correlationId, policyDecision: decision.decision,
          policySnapshotId: decision.policySnapshotId, outcome });
      }
    }
    // These are counts of this bounded, independently checked page only. The UI
    // states its sample size and truncation, never presents this as fleet health.
    const counts = { sampleSize: rows.length,
      policyBlocked: rows.filter(row => row.policyDecision === "blocked").length,
      awaitingReview: rows.filter(row => row.policyDecision === "approval_required" && !row.outcome.decision && !row.outcome.execution).length,
      approved: rows.filter(row => row.outcome.decision?.decision === "approve").length,
      rejected: rows.filter(row => row.outcome.decision?.decision === "reject").length,
      claimed: rows.filter(row => row.outcome.execution !== null).length,
      receipts: rows.filter(row => (row.outcome.execution?.receipt || row.outcome.execution?.refusal)).length,
      unreceiptedClaims: rows.filter(row => row.outcome.execution && !row.outcome.execution.receipt && !row.outcome.execution.refusal).length,
      independentlyVerified: rows.filter(row => row.outcome.complete).length };
    return reply({ version: "governance-console.v1", scope, view, asOf: new Date().toISOString(), rows, truncated,
      ...(policy ? { policy, policyChanges } : {}), counts });
  } catch (error) {
    if (error instanceof ReviewDenied) return reply({ error: error.code }, error.status);
    if (error instanceof SyntaxError && request.method === "PUT") return reply({ error: "invalid_policy_change" }, 400);
    return reply({ error: "governance_console_unavailable" }, 503);
  }
}
