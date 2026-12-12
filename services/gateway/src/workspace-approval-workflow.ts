import { executableDomainAccess } from "@spineworkspace/workbench-config";
import { assertPlanDomainAuthority, PlanDomainAuthorityDenied } from "@spineworkspace/capability";
import { parseApprovalOutcome, reviewableActionInput, type ApprovalOutcome } from "@spineworkspace/contracts";
import { z } from "zod";
import { approvalReviewProjection, loadWorkspaceApprovalPlan, type ApprovalReviewDeps, type ApprovalReviewScope } from "./workspace-approval-review";
import { readApprovalWorkResumption } from "./approval-work-resumption";

interface WorkflowDeps extends ApprovalReviewDeps {
  db?: D1Database;
  pipeline?: { fetch(request: Request): Promise<Response> };
  hermes?: { fetch(request: Request): Promise<Response> };
}
const decisionInput = z.object({
  decision: z.enum(["approve", "reject"]), plan_hash: z.string().regex(/^[a-f0-9]{64}$/),
  governance_decision_id: z.string().min(1).max(240), idempotency_key: z.string().min(1).max(240),
  reason: z.string().max(4_000).default(""),
}).strict();
const commandPlan = z.object({
  actorType: z.literal("human"), actorId: z.string().min(1).max(240),
  connectionId: z.string().min(1).max(240), idempotencyKey: z.string().min(1).max(1_000),
  normalizedInput: z.record(z.string(), z.unknown()), route: z.enum(["connector", "mcp_pool"]),
  expectedEffects: z.array(z.object({ assertions: z.record(z.string(), z.unknown()).optional() })),
});
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
class OutcomeReadDenied extends Error {
  constructor(readonly status: 403 | 404) { super("Approval outcome access denied"); }
}

/** Product identity comes from Gateway, decisions/claims/receipts from Govern. */
export async function handleWorkspaceApprovalWorkflow(request: Request, scope: ApprovalReviewScope, deps: WorkflowDeps): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId)
    return reply({ error: "product_session_required" }, 401);
  const url = new URL(request.url);
  const match = /^\/api\/v1\/govern\/approvals\/(xpl_[\w-]{1,150})\/(workflow|decide|outcome|resume)$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "invalid_approval_workflow_request" }, 400);
  const [, planId, action] = match;
  const roles = action === "resume" ? ["owner", "admin", "member", "manager", "analyst", "operator"] : ["owner", "admin"];
  if (!roles.includes(scope.membershipRole.toLowerCase())) return reply({ error: "workspace_approval_forbidden" }, 403);
  if (request.method !== (action === "decide" ? "POST" : "GET")) return reply({ error: "method_not_allowed" }, 405);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  if (!deps.govern || !deps.serviceSecret) return reply({ error: "approval_workflow_unavailable" }, 503);
  const govern = deps.govern;
  const headers = { "x-service-secret": deps.serviceSecret, "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId,
    "x-actor-id": scope.actorId, "x-actor-type": "human", "x-actor-roles": scope.membershipRole, "content-type": "application/json" };
  try {
    const loaded = await loadWorkspaceApprovalPlan(planId, scope, deps);
    if (loaded instanceof Response) return loaded;
    const { plan, raw } = loaded;
    const expected = { tenantId: scope.tenantId, workspaceId: scope.workspaceId, planId, planHash: plan.planHash };
    const readOutcome = async (): Promise<ApprovalOutcome | null> => {
      const response = await govern.fetch(new Request(`https://govern/v1/approvals/${planId}/outcome`, {
        headers, redirect: "manual", signal: AbortSignal.timeout(8_000),
      }));
      if (response.status === 403 || response.status === 404) throw new OutcomeReadDenied(response.status);
      return response.ok ? parseApprovalOutcome(await response.json(), expected) : null;
    };
    // This read also verifies current membership and policy review authority at the owner.
    const outcome = await readOutcome();
    if (!outcome) return reply({ error: "approval_outcome_unavailable" }, 503);
    if (action === "outcome") return reply({ outcome });
    if (action === "resume") return readApprovalWorkResumption(outcome, plan.actorId, scope, deps);
    const command = commandPlan.safeParse(raw);
    const actionInput = command.success ? reviewableActionInput({
      input: command.data.normalizedInput,
      effectAssertions: command.data.expectedEffects.map((effect) => effect.assertions ?? {}),
    }) : undefined;
    if (action === "workflow") return reply({ ...approvalReviewProjection(plan, scope), outcome,
      inputReview: actionInput === undefined ? { available: false } : { available: true, value: actionInput } });
    const rawBody = await request.text();
    if (rawBody.length > 6_000) return reply({ error: "invalid_decision_request" }, 400);
    const parsed = decisionInput.safeParse(JSON.parse(rawBody));
    if (!parsed.success) return reply({ error: "invalid_decision_request" }, 400);
    if (parsed.data.plan_hash !== plan.planHash || parsed.data.governance_decision_id !== outcome.governance_decision_id)
      return reply({ error: "reviewed_plan_changed" }, 409);
    if (parsed.data.decision === "approve" && (!command.success || actionInput === undefined))
      return reply({ error: "complete_action_review_required" }, 409);
    if (parsed.data.decision === "approve" && !deps.hermes) return reply({ error: "execution_service_unavailable" }, 503);
    if (!deps.db) return reply({ error: "domain_authority_unavailable" }, 503);
    await assertPlanDomainAuthority(deps.db, plan, scope.actorId, executableDomainAccess);
    const decision = await govern.fetch(new Request(`https://govern/v1/approvals/${planId}/decide`, {
      method: "POST", headers, body: JSON.stringify(parsed.data), redirect: "manual", signal: AbortSignal.timeout(10_000),
    }));
    if (!decision.ok) {
      const denied: unknown = await decision.json().catch(() => null);
      const code = denied && typeof denied === "object" && "error" in denied ? denied.error : null;
      const domainCode = (decision.status === 409 && (code === "plan_domain_context_required" || code === "plan_domain_changed")) ||
        (decision.status === 403 && (code === "domain_policy_invalid" || code === "domain_membership_required" || code === "domain_contributor_required"));
      // A failed later read cannot erase the owner's definite refusal. Return
      // no evidence when that read is denied/unavailable; never reuse prior data.
      const currentOutcome = domainCode ? await readOutcome().catch(() => null) : await readOutcome();
      return reply({ error: domainCode ? code : "decision_not_recorded", outcome: currentOutcome },
        [400, 403, 404, 409].includes(decision.status) ? decision.status : 503);
    }
    const ownerReply: unknown = await decision.json();
    const saved = parseApprovalOutcome(ownerReply, expected);
    if (!saved || saved.decision?.decision !== parsed.data.decision) return reply({ error: "decision_readback_unavailable" }, 503);
    // Only the immutable owner plan supplies command arguments. Browser values never become execution input.
    let dispatchFailure: "execution_authority_denied" | "execution_service_unavailable" | null = null;
    if (parsed.data.decision === "approve" && !saved.execution && command.success && deps.hermes) {
      const token = ownerReply && typeof ownerReply === "object" && "approval_token" in ownerReply ? ownerReply.approval_token : undefined;
      if (typeof token !== "string" || !token) return reply({ error: "approval_handoff_unavailable", outcome: await readOutcome() }, 503);
      await assertPlanDomainAuthority(deps.db, plan, scope.actorId, executableDomainAccess);
      try {
        const dispatch = await deps.hermes.fetch(new Request("https://hermes/execute", {
          method: "POST", headers, redirect: "manual", signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({ tenant_id: scope.tenantId, workspace_id: scope.workspaceId,
            actor_id: command.data.actorId, execution_plan_id: plan.id,
            governance_decision_id: outcome.governance_decision_id, capability_id: plan.capabilityId,
            tool_capability_id: plan.toolCapabilityId, connection_id: command.data.connectionId,
            idempotency_key: command.data.idempotencyKey, normalized_input: command.data.normalizedInput, approval_token: token }),
        }));
        if (!dispatch.ok) dispatchFailure = dispatch.status < 500 ? "execution_authority_denied" : "execution_service_unavailable";
      } catch {
        // Transport failure cannot establish whether dispatch happened. Never replay here.
      }
    }
    const verified = await readOutcome();
    if (!verified) return reply({ error: "decision_readback_unavailable" }, 503);
    if (dispatchFailure && !verified.execution?.receipt) return reply({ error: dispatchFailure, outcome: verified },
      dispatchFailure === "execution_authority_denied" ? 409 : 503);
    return reply({ outcome: verified }, verified.complete || verified.decision?.decision === "reject" ? 200 : 202);
  } catch (error) {
    if (error instanceof PlanDomainAuthorityDenied) return reply({ error: error.code }, error.status);
    if (error instanceof OutcomeReadDenied) return reply({ error: error.status === 403 ? "workspace_approval_forbidden" : "approval_plan_not_found" }, error.status);
    return reply({ error: error instanceof SyntaxError ? "invalid_decision_request" : "approval_workflow_unavailable" }, error instanceof SyntaxError ? 400 : 503);
  }
}
