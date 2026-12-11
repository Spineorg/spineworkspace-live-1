/**
 * Governance stub for Hermes tests.
 *
 * It serves real artefacts produced by the capability fabric — an actual
 * execution plan, an actual governance decision, an actual signed approval
 * token — so the tests exercise the real verification path rather than a
 * loosened one.
 */

import {
  CapabilityFabric,
  CapabilityRegistry,
  InMemoryIdempotencyStore,
  InMemoryReplayStore,
  StaticConnectionLookup,
  StaticPolicySource,
  buildAuthorizedCommand,
  createCanonicalRegistry,
  isHealthy,
  SEMANTIC_CAPABILITIES,
  TOOL_CAPABILITIES,
  issueApprovalToken,
  policySnapshot,
  type ActorContext,
  type Connection,
  type ExecutionPlan,
  type GovernanceDecision,
  type ObservedEffect,
  type ReconciliationResult,
} from "@spineworkspace/capability";

export const TENANT = "ten_acme";
export const WORKSPACE = "wsp_revenue";
export const SERVICE_SECRET = "svc-secret";
export const APPROVAL_SIGNING_SECRET = "approval-secret";

export const gmailConnection: Connection = {
  id: "con_gmail_acme",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  connectorId: "cnr_google_workspace",
  connectionType: "google_workspace",
  provider: "gmail",
  grantedScopes: ["https://www.googleapis.com/auth/gmail.send"],
  status: "healthy",
};

export const humanActor: ActorContext = {
  actorId: "act_rep",
  actorType: "human",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  roles: ["Member"],
  permissions: ["capability.execute"],
};

export const approverActor: ActorContext = {
  ...humanActor,
  actorId: "act_manager",
  roles: ["Manager"],
};

const policy = policySnapshot(TENANT);

export interface Authority {
  plan: ExecutionPlan;
  decision: GovernanceDecision;
  approvalToken: string;
  command: ReturnType<typeof buildAuthorizedCommand>;
}

export async function buildAuthority(
  overrides: {
    subject?: string;
    withApproval?: boolean;
    /** "mcp_pool" registers a higher-version mcp_pool-routed tool so the
     *  fabric's deterministic preference resolves the Pool route at prepare
     *  time — plan, decision and approval token all bind to that route. */
    route?: "connector" | "mcp_pool";
  } = {}
): Promise<Authority> {
  const registry =
    overrides.route === "mcp_pool"
      ? new CapabilityRegistry(SEMANTIC_CAPABILITIES, [
          ...TOOL_CAPABILITIES,
          {
            ...TOOL_CAPABILITIES.find((t) => t.id === "gmail.email.send@2")!,
            id: "gmail.email.send.mcp@3",
            version: "3",
            route: "mcp_pool",
          },
        ])
      : createCanonicalRegistry();

  const fabric = new CapabilityFabric(
    registry,
    new StaticConnectionLookup([gmailConnection]),
    new StaticPolicySource(policy)
  );

  const prepared = await fabric.prepareAction({
    intent: {
      capabilityId: "email.send",
      input: {
        to: ["dana@customer.example"],
        subject: overrides.subject ?? "Renewal follow-up",
        body: "Summarising the renewal.",
      },
    },
    actor: humanActor,
    context: { correlationId: crypto.randomUUID(), origin: "workbench" },
    expectedEffects: [{ description: "Send the follow-up email.", assertions: { status: "SENT" } }],
  });
  if (!isHealthy(prepared)) throw new Error("prepare failed");

  const { plan, decision } = prepared.data;
  const approval = await issueApprovalToken({
    decision,
    approver: approverActor,
    policy,
    connectionId: plan.connectionId,
    secret: APPROVAL_SIGNING_SECRET,
  });

  return {
    plan,
    decision,
    approvalToken: approval.token,
    command: buildAuthorizedCommand(
      plan,
      decision,
      overrides.withApproval === false ? undefined : approval.token
    ),
  };
}

/** A Governance worker stand-in that serves the authority records. */
export class GovernStub {
  readonly consumedJtis = new Set<string>();
  preflightStatus = 200;
  readonly #replay = new InMemoryReplayStore();
  readonly #idempotency = new InMemoryIdempotencyStore();
  readonly #plans = new Map<string, ExecutionPlan>();
  readonly #decisions = new Map<string, GovernanceDecision>();

  constructor(
    private readonly serviceSecret: string = SERVICE_SECRET,
    private readonly options: { unavailable?: boolean } = {}
  ) {}

  add(authority: { plan: ExecutionPlan; decision: GovernanceDecision }): void {
    this.#plans.set(`${authority.plan.tenantId}:${authority.plan.id}`, authority.plan);
    this.#decisions.set(
      `${authority.decision.tenantId}:${authority.decision.id}`,
      authority.decision
    );
  }

  setDecision(decision: GovernanceDecision): void {
    this.#decisions.set(`${decision.tenantId}:${decision.id}`, decision);
  }

  fetch = async (request: Request): Promise<Response> => {
    if (this.options.unavailable) return json({ error: "unavailable" }, 503);
    if (request.headers.get("x-service-secret") !== this.serviceSecret) {
      return json({ error: "forbidden" }, 403);
    }

    const url = new URL(request.url);
    const tenantId = request.headers.get("x-tenant-id") ?? "";

    const planMatch = url.pathname.match(/^\/v1\/authority\/plans\/(.+)$/);
    if (planMatch) {
      const plan = this.#plans.get(`${tenantId}:${decodeURIComponent(planMatch[1])}`);
      return plan ? json({ execution_plan: plan }) : json({ error: "not_found" }, 404);
    }

    const decisionMatch = url.pathname.match(/^\/v1\/authority\/decisions\/(.+)$/);
    if (decisionMatch) {
      const decision = this.#decisions.get(`${tenantId}:${decodeURIComponent(decisionMatch[1])}`);
      return decision ? json({ governance_decision: decision }) : json({ error: "not_found" }, 404);
    }

    // Explicit fixture for the independently tested fresh authority service.
    if (url.pathname === "/v1/authority/execution-preflight") {
      if (this.preflightStatus !== 200) return json({error:"current_authority_denied"},this.preflightStatus);
      const body = await request.json() as { execution_plan_id: string; governance_decision_id: string };
      const plan = this.#plans.get(`${tenantId}:${body.execution_plan_id}`);
      const decision = this.#decisions.get(`${tenantId}:${body.governance_decision_id}`);
      if (!plan || !decision || decision.planHash !== plan.planHash) return json({ error: "authority_missing" }, 403);
      return json({ allowed: true, plan_hash: plan.planHash, decision_id: decision.id });
    }

    if (url.pathname === "/v1/authority/approvals/consume") {
      const body = (await request.json()) as { jti: string; expires_at_ms: number };
      this.consumedJtis.add(body.jti);
      const ok = await this.#replay.consume(body.jti, body.expires_at_ms);
      return json({ consumed: ok }, ok ? 200 : 409);
    }

    if (url.pathname === "/v1/authority/idempotency/claim") {
      const body = (await request.json()) as {
        tenant_id: string;
        idempotency_key: string;
        execution_id: string;
      };
      const ok = await this.#idempotency.claim(
        body.tenant_id,
        body.idempotency_key,
        body.execution_id
      );
      const owner = await this.#idempotency.lookup(body.tenant_id, body.idempotency_key);
      return json({ claimed: ok, execution_id: owner }, ok ? 200 : 409);
    }

    if (url.pathname === "/v1/authority/reconciliations") {
      const result = await request.json() as ReconciliationResult;
      const verified = result.state === "reconciled" && result.matches.length > 0 && result.matches.every((match) =>
        match.matched && ["provider_read_back", "provider_event"].includes(match.observed?.source ?? ""));
      const state = result.state === "reconciled" && !verified ? "provider_acknowledged" : result.state;
      return json({ recorded: true, reconciliation_id: result.id, independently_verified: verified, state }, 201);
    }

    return json({ error: "not_found" }, 404);
  };
}

/** A Connector worker stand-in. Records dispatches; observation is separate. */
export class ConnectorStub {
  readonly dispatches: Record<string, unknown>[] = [];
  readonly sent = new Set<string>();

  constructor(private readonly behaviour: "sends" | "acknowledges_only" | "rejects" = "sends") {}

  fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    if (url.pathname === "/internal/capability/dispatch") {
      const body = (await request.json()) as Record<string, unknown>;
      this.dispatches.push(body);

      if (this.behaviour === "rejects") {
        return json({
          error: { code: "provider_rejected", message: "Gmail refused", retryable: false },
        });
      }
      if (this.behaviour === "sends") {
        this.sent.add(String(body.idempotency_key));
      }
      return json({ acknowledged: true, provider_reference: "gmail_msg_1" });
    }

    if (url.pathname === "/internal/capability/observe") {
      const body = (await request.json()) as { idempotency_key: string };
      if (!this.sent.has(body.idempotency_key)) return json({ observed_effects: [] });

      const effect: ObservedEffect = {
        kind: "email_message",
        operation: "send",
        targetType: "gmail_message",
        targetId: "gmail_msg_1",
        observedAt: new Date().toISOString(),
        source: "provider_read_back",
        attributes: { status: "SENT" },
      };
      return json({ observed_effects: [effect] });
    }

    return json({ error: "not_found" }, 404);
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function commandBody(command: ReturnType<typeof buildAuthorizedCommand>) {
  return {
    execution_plan_id: command.executionPlanId,
    tenant_id: command.tenantId,
    workspace_id: command.workspaceId,
    actor_id: command.actorId,
    governance_decision_id: command.governanceDecisionId,
    approval_token: command.approvalToken,
    capability_id: command.capabilityId,
    tool_capability_id: command.toolCapabilityId,
    connection_id: command.connectionId,
    idempotency_key: command.idempotencyKey,
    normalized_input: command.normalizedInput,
  };
}
