/**
 * Governance client for the public MCP surface.
 *
 * The MCP facade never decides anything. `prepare_action` asks Governance for
 * an execution plan and a decision; `approve_action` asks Governance to issue a
 * single-use approval token. Neither the MCP server nor its callers can name a
 * provider, a tool capability, an endpoint or a credential.
 */

export interface GovernanceActor {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  actorType: "human" | "twin" | "agent" | "service";
  roles: readonly string[];
  permissions?: readonly string[];
}

export interface GovernanceBinding {
  fetch(input: Request): Promise<Response>;
}

export class GovernanceUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GovernanceUnavailableError";
  }
}

export class GovernanceRejectedError extends Error {
  constructor(
    readonly status: number,
    readonly detail: unknown,
    message: string
  ) {
    super(message);
    this.name = "GovernanceRejectedError";
  }
}

function actorHeaders(
  actor: GovernanceActor,
  correlationId?: string,
  serviceSecret?: string
): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-tenant-id": actor.tenantId,
    "x-workspace-id": actor.workspaceId,
    "x-actor-id": actor.actorId,
    "x-actor-type": actor.actorType,
    "x-actor-roles": actor.roles.join(","),
    "x-actor-permissions": (actor.permissions ?? []).join(","),
    ...(correlationId ? { "x-correlation-id": correlationId } : {}),
    ...(serviceSecret ? { "x-service-secret": serviceSecret } : {}),
  };
}

async function call(
  govern: GovernanceBinding | undefined,
  path: string,
  init: {
    method: string;
    actor: GovernanceActor;
    body?: unknown;
    correlationId?: string;
    serviceSecret?: string;
  }
): Promise<unknown> {
  if (!govern) {
    throw new GovernanceUnavailableError(
      "Governance is not reachable; no action can be prepared or approved"
    );
  }

  const res = await govern.fetch(
    new Request(`https://govern${path}`, {
      method: init.method,
      headers: actorHeaders(init.actor, init.correlationId, init.serviceSecret),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  );

  const body: unknown = await res.json().catch(() => ({}));

  if (res.status >= 500) {
    throw new GovernanceUnavailableError(`Governance returned ${res.status}`);
  }
  if (!res.ok) {
    throw new GovernanceRejectedError(res.status, body, describeRejection(body, res.status));
  }
  return body;
}

function describeRejection(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    if (typeof record.error === "string") return record.error;
    const result = record.result as { error?: { message?: string } } | undefined;
    if (result?.error?.message) return result.error.message;
  }
  return `Governance rejected the request (${status})`;
}

export interface PrepareActionRequest {
  capabilityId: string;
  input: Record<string, unknown>;
  expectedEffects: {
    description: string;
    targetId?: string;
    assertions?: Record<string, unknown>;
  }[];
  evidence?: { id: string; kind: string; capturedAt: string; summary?: string }[];
  origin: "workbench" | "twin" | "mcp" | "automation";
  workId?: string;
  entityId?: string;
  entityType?: string;
  correlationId?: string;
}

export async function listGovernedCapabilities(
  govern: GovernanceBinding | undefined,
  actor: GovernanceActor,
  serviceSecret?: string
): Promise<unknown> {
  return call(govern, "/v1/capabilities", { method: "GET", actor, serviceSecret });
}

export async function prepareGovernedAction(
  govern: GovernanceBinding | undefined,
  actor: GovernanceActor,
  request: PrepareActionRequest,
  serviceSecret?: string
): Promise<unknown> {
  return call(govern, "/v1/capability/prepare", {
    method: "POST",
    actor,
    serviceSecret,
    correlationId: request.correlationId,
    body: {
      capability_id: request.capabilityId,
      input: request.input,
      expected_effects: request.expectedEffects,
      evidence: request.evidence ?? [],
      origin: request.origin,
      work_id: request.workId,
      entity_id: request.entityId,
      entity_type: request.entityType,
      correlation_id: request.correlationId,
    },
  });
}

export async function getGovernedPlan(
  govern: GovernanceBinding | undefined,
  actor: GovernanceActor,
  executionPlanId: string,
  serviceSecret?: string
): Promise<unknown> {
  return call(govern, `/v1/capability/plans/${encodeURIComponent(executionPlanId)}`, {
    method: "GET",
    actor,
    serviceSecret,
  });
}

export async function approveGovernedAction(
  govern: GovernanceBinding | undefined,
  actor: GovernanceActor,
  request: {
    governanceDecisionId: string;
    executionPlanId: string;
    reviewNotes?: string;
  },
  serviceSecret?: string
): Promise<unknown> {
  return call(govern, "/v1/approvals", {
    method: "POST",
    actor,
    serviceSecret,
    body: {
      governance_decision_id: request.governanceDecisionId,
      execution_plan_id: request.executionPlanId,
      review_notes: request.reviewNotes,
    },
  });
}
