import {
  deriveWorkspaceId,
  dispatchViaGovernedChain,
  GovernedDispatchError,
  type GovernedDispatchBindings,
  extractSalesforceUpdateFields,
  resolveSalesforceAccountRef,
  resolveTwinGovernedCapability,
  twinCanUseGovernedChain,
} from "@spineworkspace/capability";

export interface TwinActGovernedBindings extends GovernedDispatchBindings {
  /** Canonical Govern worker (`/v1/capability/prepare`), not the in-process check-only govern shim. */
  CAPABILITY_GOVERN?: Fetcher;
}

export interface TwinActExecuteInput {
  tenantId: string;
  workspaceId?: string;
  userId: string;
  role: string;
  actionKey: string;
  entityType?: string;
  entityId?: string;
  parameters: Record<string, unknown>;
  correlationId: string;
}

function governedEnv(bindings: TwinActGovernedBindings): GovernedDispatchBindings {
  return {
    GOVERN: bindings.CAPABILITY_GOVERN,
    HERMES: bindings.HERMES,
    SERVICE_SECRET: bindings.SERVICE_SECRET,
  };
}

export function twinActCanUseHermesChain(
  bindings: TwinActGovernedBindings,
  actionKey: string,
  serviceSecret: string
): boolean {
  if (!bindings.CAPABILITY_GOVERN || !bindings.HERMES) return false;
  return twinCanUseGovernedChain(governedEnv(bindings), actionKey, serviceSecret);
}

export async function executeTwinActViaGovernedChain(
  bindings: TwinActGovernedBindings,
  input: TwinActExecuteInput
): Promise<Record<string, unknown>> {
  const mapping = resolveTwinGovernedCapability(input.actionKey);
  if (!mapping) {
    throw new GovernedDispatchError(400, "unsupported_governed_action", "Action is not governed.");
  }
  const salesforceAccountRef = resolveSalesforceAccountRef(input.entityId, input.parameters);
  if (!salesforceAccountRef) {
    throw new GovernedDispatchError(
      409,
      "missing_salesforce_account",
      "A Salesforce accountId (or Salesforce entity_id) is required for this action."
    );
  }
  const actor = {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    userId: input.userId,
    role: input.role || "Member",
  };
  return dispatchViaGovernedChain(governedEnv(bindings), {
    actor,
    correlationId: input.correlationId,
    origin: "twin",
    workspaceId: deriveWorkspaceId(actor),
    salesforceAccountRef,
    semanticCapabilityId: mapping.semanticCapabilityId,
    execution: {
      capabilityId: mapping.capabilityId,
      activeContext: {
        entityType: input.entityType,
        entityId: input.entityId,
      },
      request: {
        data: extractSalesforceUpdateFields(input.parameters),
      },
    },
  });
}

/**
 * Twin execution uses the canonical Govern → Hermes chain.
 * The in-process /v1/check advisory and the ACT worker are not execution authority.
 */

const TWIN_ACTION_CAPABILITY: Record<string, string> = {
  draft_retention_email: "email.send",
  send_payment_reminder: "email.send",
  create_task: "crm.task.create",
  update_account: "crm.account.update",
};

const DIRECT_CAPABILITIES = new Set(["crm.account.update", "email.send", "crm.task.create"]);

export interface TwinActEnv {
  CANONICAL_GOVERN?: { fetch(request: Request): Promise<Response> };
  HERMES?: { fetch(request: Request): Promise<Response> };
  SERVICE_SECRET?: string;
  GOVERN_SERVICE_SECRET?: string;
  WORKSPACE_ID?: string;
}

export interface TwinActRequest {
  tenantId: string;
  userId: string;
  role: string;
  workspaceId?: string;
  actionKey: string;
  entityType?: string;
  entityId?: string;
  parameters: Record<string, unknown>;
}

export interface TwinActResult {
  status: number;
  body: Record<string, unknown>;
}

export function resolveTwinCapability(actionKey: string): string | null {
  if (DIRECT_CAPABILITIES.has(actionKey)) return actionKey;
  return TWIN_ACTION_CAPABILITY[actionKey] ?? null;
}

function governRole(role: string): string {
  const trimmed = role.trim();
  if (!trimmed) return "Member";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

export function semanticInputForTwinAct(request: TwinActRequest, capabilityId: string): Record<string, unknown> | null {
  const parameters = request.parameters;
  if (capabilityId === "crm.account.update") {
    const accountId =
      typeof parameters.accountId === "string"
        ? parameters.accountId
        : request.entityType === "account" && request.entityId
          ? request.entityId
          : "";
    const fields = parameters.fields;
    if (!accountId || !fields || typeof fields !== "object" || Array.isArray(fields)) return null;
    return { accountId, fields };
  }
  if (capabilityId === "email.send") {
    const to = parameters.to;
    const subject = parameters.subject;
    const body = parameters.body;
    if (!Array.isArray(to) || typeof subject !== "string" || typeof body !== "string") return null;
    const input: Record<string, unknown> = { to, subject, body };
    if (Array.isArray(parameters.cc)) input.cc = parameters.cc;
    return input;
  }
  if (capabilityId === "crm.task.create") {
    const accountId = typeof parameters.accountId === "string" ? parameters.accountId : request.entityId;
    const subject = parameters.subject;
    const dueDate = parameters.dueDate;
    if (typeof accountId !== "string" || typeof subject !== "string" || typeof dueDate !== "string") return null;
    const input: Record<string, unknown> = { accountId, subject, dueDate };
    if (typeof parameters.body === "string") input.body = parameters.body;
    return input;
  }
  return null;
}

export async function executeTwinGovernedAct(env: TwinActEnv, request: TwinActRequest): Promise<TwinActResult> {
  const capabilityId = resolveTwinCapability(request.actionKey);
  if (!capabilityId) {
    return {
      status: 409,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "capability_not_on_governed_chain",
        action_key: request.actionKey,
      },
    };
  }
  const input = semanticInputForTwinAct(request, capabilityId);
  if (!input) {
    return {
      status: 409,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "governed_input_unavailable",
        action_key: request.actionKey,
        capability_id: capabilityId,
      },
    };
  }
  const secret = env.SERVICE_SECRET || env.GOVERN_SERVICE_SECRET;
  if (!env.CANONICAL_GOVERN || !env.HERMES || !secret) {
    return {
      status: 503,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "governed_execution_unavailable",
        action_key: request.actionKey,
      },
    };
  }

  const workspaceId = request.workspaceId || env.WORKSPACE_ID || request.tenantId;
  const headers = {
    "content-type": "application/json",
    "x-service-secret": secret,
    "x-actor-id": request.userId,
    "x-actor-type": "human",
    "x-actor-roles": governRole(request.role),
    "x-actor-permissions": "capability.execute",
    "x-tenant-id": request.tenantId,
    "x-workspace-id": workspaceId,
  };
  const accountId = typeof input.accountId === "string" ? input.accountId : request.entityId || request.actionKey;
  const fields =
    input.fields && typeof input.fields === "object" ? (input.fields as Record<string, unknown>) : {};
  const prepareResponse = await env.CANONICAL_GOVERN?.fetch(
    new Request("https://govern.internal/v1/capability/prepare", {
      method: "POST",
      headers,
      body: JSON.stringify({
        capability_id: capabilityId,
        input,
        origin: "twin",
        entity_id: request.entityId,
        entity_type: request.entityType,
        idempotency_key: `twin:${request.actionKey}:${accountId}`,
        expected_effects: [
          {
            targetId: accountId,
            description: `Apply the Twin ${capabilityId} action`,
            assertions: fields,
          },
        ],
        evidence: [
          {
            id: `ev_twin_${accountId}`,
            kind: "twin_reasoning",
            uri: request.entityId ? `spine://${request.entityType || "entity"}/${request.entityId}` : undefined,
            capturedAt: new Date().toISOString(),
            summary: "Twin requested governed execution",
          },
        ],
      }),
    })
  );
  const prepared = (await prepareResponse.json().catch(() => null)) as {
    success?: boolean;
    execution_plan?: {
      id?: string;
      capabilityId?: string;
      toolCapabilityId?: string;
      connectionId?: string;
      idempotencyKey?: string;
      normalizedInput?: Record<string, unknown>;
    };
    governance_decision?: { id?: string; decision?: string };
  } | null;
  if (!prepareResponse.ok || !prepared?.success || !prepared.execution_plan?.id || !prepared.governance_decision?.id) {
    return {
      status: 409,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "governed_prepare_refused",
        action_key: request.actionKey,
        capability_id: capabilityId,
      },
    };
  }

  let approvalToken: string | undefined;
  if (prepared.governance_decision.decision === "approval_required") {
    const approvalResponse = await env.CANONICAL_GOVERN?.fetch(
      new Request("https://govern.internal/v1/approvals", {
        method: "POST",
        headers,
        body: JSON.stringify({
          governance_decision_id: prepared.governance_decision.id,
          execution_plan_id: prepared.execution_plan.id,
        }),
      })
    );
    const approval = (await approvalResponse.json().catch(() => null)) as { approval_token?: string } | null;
    if (!approvalResponse.ok || !approval?.approval_token) {
      return {
        status: 403,
        body: {
          tenant_id: request.tenantId,
          executed: false,
          reason: "approval_not_issued",
          action_key: request.actionKey,
          capability_id: capabilityId,
          execution_plan_id: prepared.execution_plan.id,
          governance_decision_id: prepared.governance_decision.id,
        },
      };
    }
    approvalToken = approval.approval_token;
  } else if (prepared.governance_decision.decision !== "allowed") {
    return {
      status: 403,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "governed_decision_blocked",
        action_key: request.actionKey,
      },
    };
  }

  const plan = prepared.execution_plan;
  const executeResponse = await env.HERMES.fetch(
    new Request("https://hermes.internal/execute", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": request.tenantId,
      },
      body: JSON.stringify({
        execution_plan_id: plan.id,
        tenant_id: request.tenantId,
        workspace_id: workspaceId,
        actor_id: request.userId,
        governance_decision_id: prepared.governance_decision.id,
        ...(approvalToken ? { approval_token: approvalToken } : {}),
        capability_id: plan.capabilityId,
        tool_capability_id: plan.toolCapabilityId,
        connection_id: plan.connectionId,
        idempotency_key: plan.idempotencyKey,
        normalized_input: plan.normalizedInput,
      }),
    })
  );
  const executed = (await executeResponse.json().catch(() => null)) as {
    complete?: boolean;
    reconciliation?: { state?: string };
    execution_plan_id?: string;
    governance_decision_id?: string;
  } | null;
  if (!executeResponse.ok || executed?.complete !== true) {
    return {
      status: 502,
      body: {
        tenant_id: request.tenantId,
        executed: false,
        reason: "hermes_execution_failed",
        action_key: request.actionKey,
        capability_id: capabilityId,
      },
    };
  }

  return {
    status: 200,
    body: {
      tenant_id: request.tenantId,
      executed: true,
      action_key: request.actionKey,
      capability_id: capabilityId,
      entity_type: request.entityType,
      entity_id: request.entityId,
      governed: {
        execution_plan_id: executed.execution_plan_id || plan.id,
        governance_decision_id: executed.governance_decision_id || prepared.governance_decision.id,
        reconciliation_state: executed.reconciliation?.state || "unknown",
        complete: true,
      },
    },
  };
}
