/**
 * Service-binding orchestration: Govern prepare → approve → Hermes execute.
 *
 * Shared by Gateway Workbench approve and Intelligence Twin act so both can
 * reach the same canonical chain without duplicating HTTP choreography.
 */

export interface GovernedDispatchActor {
  tenantId: string;
  userId: string;
  role: string;
  workspaceId?: string;
}

/** Minimal service-binding contract, independent of the Workers ambient types. */
export interface GovernedServiceBinding {
  fetch(request: Request): Promise<Response>;
}

export interface GovernedDispatchBindings {
  GOVERN?: GovernedServiceBinding;
  HERMES?: GovernedServiceBinding;
  SERVICE_SECRET?: string | { get(): Promise<string> };
}

export interface CapabilityPlanExecutionLike {
  capabilityId: string;
  activeContext: {
    entityType?: string;
    entityId?: string;
    workId?: string;
  };
  request: {
    data: Record<string, unknown>;
  };
}

export interface GovernedDispatchRequest {
  actor: GovernedDispatchActor;
  execution: CapabilityPlanExecutionLike;
  /** Idempotency / correlation anchor (workbench plan id or twin act id). */
  correlationId: string;
  salesforceAccountRef: string;
  semanticCapabilityId: string;
  workspaceId: string;
  /** Audit origin for Govern prepare (workbench | twin). */
  origin?: "workbench" | "twin";
  /** Durable coordination unit (workId / work_id). */
  workId?: string;
}

export class GovernedDispatchError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "GovernedDispatchError";
  }
}

export const GOVERNED_SALESFORCE_CAPABILITY_ID = "salesforce.account.update";
export const GOVERNED_PROOF_CAPABILITY_ID = "spine.proof.echo";
export const GOVERNED_PROOF_SEMANTIC_ID = "spine.proof.echo";

/** Workbench/Twin capabilities that must use Govern → Hermes when bindings exist. */
export const GOVERNED_WORKBENCH_CAPABILITY_IDS: ReadonlySet<string> = new Set([
  GOVERNED_SALESFORCE_CAPABILITY_ID,
  GOVERNED_PROOF_CAPABILITY_ID,
]);

export function canDispatchViaGovernedChain(
  env: GovernedDispatchBindings,
  capabilityId: string,
  serviceSecret: string
): boolean {
  return (
    GOVERNED_WORKBENCH_CAPABILITY_IDS.has(capabilityId) &&
    Boolean(env.GOVERN && env.HERMES && serviceSecret)
  );
}

export function deriveWorkspaceId(actor: GovernedDispatchActor): string {
  if (actor.workspaceId?.trim()) return actor.workspaceId.trim();
  const tenant = actor.tenantId.trim();
  if (tenant.startsWith("ten_")) return `wsp_${tenant.slice(4)}`;
  return `wsp_${tenant}`;
}

async function readSecret(
  value: GovernedDispatchBindings["SERVICE_SECRET"]
): Promise<string> {
  if (!value) return "";
  if (typeof value === "string") return value;
  try {
    return (await value.get()) || "";
  } catch {
    return "";
  }
}

/** Translate built-in identity roles to the canonical governance vocabulary. */
export function normalizeGovernanceRole(role: string): string {
  const value = role.trim();
  const known: Record<string, string> = {
    owner: "Owner", admin: "Admin", approver: "Approver", manager: "Manager", member: "Member",
  };
  return known[value.toLowerCase()] ?? (value || "Member");
}

function trustedHeaders(
  actor: GovernedDispatchActor,
  serviceSecret: string,
  workspaceId: string
): Record<string, string> {
  const role = normalizeGovernanceRole(actor.role);
  return {
    "content-type": "application/json",
    "x-service-secret": serviceSecret,
    "x-actor-id": actor.userId,
    "x-actor-type": "human",
    "x-actor-roles": role,
    "x-actor-permissions": "capability.execute,capability.approve",
    "x-tenant-id": actor.tenantId,
    "x-workspace-id": workspaceId,
  };
}

function buildPrepareBody(input: GovernedDispatchRequest): Record<string, unknown> {
  const fields = input.execution.request.data;
  const origin = input.origin ?? "workbench";
  const idempotencyPrefix = origin === "twin" ? "twin" : "wb";
  const anchor = input.salesforceAccountRef;
  const workId = input.workId ?? input.execution.activeContext.workId;

  if (input.execution.capabilityId === GOVERNED_PROOF_CAPABILITY_ID) {
    const message = String(
      (fields as Record<string, unknown>).message ?? input.correlationId
    );
    return {
      capability_id: input.semanticCapabilityId,
      input: { proofAnchor: anchor, message },
      expected_effects: [
        {
          targetId: anchor,
          description: "Spine proof echo recorded at the proof anchor",
          assertions: { message },
        },
      ],
      origin,
      work_id: workId,
      entity_id: input.execution.activeContext.entityId,
      entity_type: input.execution.activeContext.entityType,
      idempotency_key: `${idempotencyPrefix}:${input.correlationId}`,
      correlation_id: input.correlationId,
    };
  }

  return {
    capability_id: input.semanticCapabilityId,
    input: { accountId: anchor, fields },
    expected_effects: [
      {
        targetId: anchor,
        description: "The Salesforce account record reflects the approved field updates",
        assertions: fields,
      },
    ],
    origin,
    work_id: workId,
    entity_id: input.execution.activeContext.entityId,
    entity_type: input.execution.activeContext.entityType,
    idempotency_key: `${idempotencyPrefix}:${input.correlationId}`,
    correlation_id: input.correlationId,
  };
}

interface PreparedGovernedPlan {
  execution_plan: Record<string, unknown>;
  governance_decision: Record<string, unknown>;
}

async function parseJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * Runs the canonical governed chain for a Salesforce account update.
 * Returns the Hermes governed execution payload (reconciliation + evidence).
 */
export async function dispatchViaGovernedChain(
  env: GovernedDispatchBindings,
  input: GovernedDispatchRequest
): Promise<Record<string, unknown>> {
  if (!env.GOVERN || !env.HERMES) {
    throw new GovernedDispatchError(
      503,
      "governed_runtime_unavailable",
      "Governed execution bindings are not configured."
    );
  }
  const serviceSecret = await readSecret(env.SERVICE_SECRET);
  if (!serviceSecret) {
    throw new GovernedDispatchError(
      503,
      "governed_runtime_unavailable",
      "The governed execution trust boundary is not configured."
    );
  }

  const headers = trustedHeaders(input.actor, serviceSecret, input.workspaceId);
  const prepareRes = await env.GOVERN.fetch(
    new Request("http://govern/v1/capability/prepare", {
      method: "POST",
      headers,
      body: JSON.stringify(buildPrepareBody(input)),
    })
  );
  const preparedBody = await parseJson(prepareRes);
  if (!prepareRes.ok || preparedBody.success !== true) {
    throw new GovernedDispatchError(
      prepareRes.status || 502,
      "govern_prepare_failed",
      "Governance could not prepare this action for execution."
    );
  }

  const prepared: PreparedGovernedPlan = {
    execution_plan: preparedBody.execution_plan as Record<string, unknown>,
    governance_decision: preparedBody.governance_decision as Record<string, unknown>,
  };
  const plan = prepared.execution_plan;
  const decision = prepared.governance_decision;

  let approvalToken: string | undefined;
  const decisionType = decision.decision;
  if (decisionType === "approval_required") {
    const approveRes = await env.GOVERN.fetch(
      new Request("http://govern/v1/approvals", {
        method: "POST",
        headers: trustedHeaders(input.actor, serviceSecret, input.workspaceId),
        body: JSON.stringify({
          governance_decision_id: decision.id,
          execution_plan_id: plan.id,
        }),
      })
    );
    const approveBody = await parseJson(approveRes);
    if (!approveRes.ok || typeof approveBody.approval_token !== "string") {
      throw new GovernedDispatchError(
        approveRes.status || 502,
        "govern_approval_failed",
        "Governance could not issue an approval token for this action."
      );
    }
    approvalToken = approveBody.approval_token;
  } else if (decisionType !== "allowed") {
    throw new GovernedDispatchError(
      403,
      "govern_blocked",
      "Governance blocked this action."
    );
  }

  const executeBody: Record<string, unknown> = {
    execution_plan_id: plan.id,
    tenant_id: input.actor.tenantId,
    workspace_id: input.workspaceId,
    actor_id: input.actor.userId,
    governance_decision_id: decision.id,
    capability_id: plan.capabilityId,
    tool_capability_id: plan.toolCapabilityId,
    connection_id: plan.connectionId,
    idempotency_key: plan.idempotencyKey,
    normalized_input: plan.normalizedInput,
  };
  if (approvalToken) executeBody.approval_token = approvalToken;

  const executeRes = await env.HERMES.fetch(
    new Request("http://hermes/execute", {
      method: "POST",
      headers: { "content-type": "application/json", "x-tenant-id": input.actor.tenantId },
      body: JSON.stringify(executeBody),
    })
  );
  const executed = await parseJson(executeRes);
  if (!executeRes.ok) {
    throw new GovernedDispatchError(
      executeRes.status || 502,
      "hermes_execute_failed",
      "Hermes did not execute the governed command."
    );
  }
  return executed;
}
