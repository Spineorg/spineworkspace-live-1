import { readPersonalWorkDomainTarget } from "./personal-work-domain";
import { executableDomainAccess } from "@spineworkspace/workbench-config";
import { readWorkDomainAuthority, workDomainTarget, domainResolutionIdentity, sameDomainResolution, assertCurrentWorkDomain, type WorkDomainOwner } from "./work-domain-authority";
import { ExecutionRefusalSchema, recordExecutionRefusal, getExecutionRefusal } from "./execution-refusals";
/**
 * SpineWorkspace Governance Service — one decision engine.
 *
 * Governance Law: confidence never grants authority. Every proposed action
 * resolves deterministically to exactly one of allowed | approval_required |
 * blocked, and no other component may reinterpret policy.
 *
 * This worker owns:
 *   - capability resolution → immutable execution plan → governance decision
 *   - approval token issuance
 *   - the authority record Hermes reads before it will execute anything
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

import {
  ApprovalError,
  BINDING_AUTHORIZATION,
  loadPersonalHubSpotGrant,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
  CapabilityFabric,
  D1ApprovalReplayStore,
  D1AuthorityStore,
  D1ConnectionLookup,
  D1PolicySource,
  D1ResolutionBoundaryLookup,
  D1SpineCacheLookup,
  HostCapabilitySourceProvider,
  IWNativeCapabilitySourceProvider,
  ManagedCapabilitySourceProvider,
  RegistrySpineCanonicalLookup,
  SpineCacheSourceProvider,
  SpineCanonicalSourceProvider,
  createCanonicalRegistry,
  isHealthy,
  issueApprovalToken,
  assertPlanDomainAuthority,
  PlanDomainAuthorityDenied,
  policySnapshot,
  type ActorContext,
  type CapabilityRouteLookup,
  type ConnectionBindingLookup,
  type ConnectionSourceClassifier,
  type D1Like,
  type ExpectedEffectDraft,
  type EvidenceReference,
  type ExecutionContext,
  type PolicySnapshot,
} from "@spineworkspace/capability";
import { readWorkspaceApprovalQueue } from "./approval-queue";
import { assertHumanDecision, assertReviewable, claimReviewedExecution, currentReviewer, loadReview,
  recordHumanDecision, ReviewDenied } from "./human-decisions";
import { DurableReconciliationSchema, readDecisionOutcome, recordDurableReconciliation } from "./decision-outcome";
import { assertFreshExecutionAuthority, ExecutionPreflightDenied } from "./execution-preflight";
import { IntegrationManagementRegistryClient } from "./integration-management-client";
import { handleGovernanceConsole } from "./console-ledger";

export interface Env {
  DB?: D1Like;
  /**
   * F-V18 repair: single home for `tenant_connections` on the shared edge
   * database (spine-cache) — same database as connector (writer) and
   * loader (reader) bound to EDGE_DB. Governance authority records (plans,
   * decisions, policy snapshots) stay in this service's own DB; connection
   * bindings are shared infrastructure and must not be duplicated per-service.
   */
  CONNECTIONS_DB: D1Like;
  ENVIRONMENT?: string;
  // Secrets Store bindings resolve asynchronously — accept either the raw
  // string (tests/plain secrets) or the SecretsStoreSecret handle.
  SERVICE_SECRET: string | { get(): Promise<string> };
  APPROVAL_SIGNING_SECRET: string | { get(): Promise<string> };
  /** Internal service binding to the durable capability metadata authority. */
  INTEGRATION_MANAGEMENT?: Fetcher;
  SPINE?: WorkDomainOwner;
  PIPELINE?: WorkDomainOwner;
}

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors());

app.on(["GET", "PUT"], "/v1/console/:view", async (c) => {
  try {
    return await handleGovernanceConsole(c.req.raw, { db: c.env.DB, connectionsDb: c.env.CONNECTIONS_DB,
      actor: resolveActor(c.req.raw.headers), trusted: await isTrustedService(c.req.raw.headers, c.env) });
  } catch { return c.json({ error: "governance_console_unavailable" }, 503); }
});

// ── Actor resolution ────────────────────────────────────────────────────────
// Identity is resolved at the trust boundary (One Auth via the Gateway) and
// forwarded as trusted headers. A browser can never assert its own tenant.

const ACTOR_TYPES = ["human", "twin", "agent", "service"] as const;

function resolveActor(headers: Headers): ActorContext | null {
  const actorId = headers.get("x-actor-id") || headers.get("x-user-id");
  const tenantId = headers.get("x-tenant-id");
  const workspaceId = headers.get("x-workspace-id");
  if (!actorId || !tenantId || !workspaceId) return null;

  const rawType = headers.get("x-actor-type") || "human";
  const actorType = (ACTOR_TYPES as readonly string[]).includes(rawType)
    ? (rawType as ActorContext["actorType"])
    : "service";

  return {
    actorId,
    actorType,
    tenantId,
    workspaceId,
    roles: splitList(headers.get("x-actor-roles")),
    permissions: splitList(headers.get("x-actor-permissions")),
  };
}

function splitList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Unwrap a secret binding: plain string or Secrets Store handle. */
async function secretString(
  raw: string | { get(): Promise<string> } | undefined
): Promise<string | null> {
  if (!raw) return null;
  if (typeof raw === "string") return raw;
  if (typeof raw.get === "function") return raw.get();
  return null;
}

/** Only a trusted service binding may read raw authority records. */
async function isTrustedService(headers: Headers, env: Env): Promise<boolean> {
  const secret = await secretString(env.SERVICE_SECRET);
  if (!secret) return false;
  return headers.get("x-service-secret") === secret;
}

function hasCapabilityRegistry(env: Env): boolean {
  // Unit tests intentionally keep the static registry as a deterministic fixture.
  // Runtime environments must bind Integration Management and may never silently
  // resurrect the process-local registry as execution authority.
  return Boolean(env.INTEGRATION_MANAGEMENT || env.ENVIRONMENT === "test");
}

/**
 * Production capability composition.
 *
 * Runtime metadata always comes from Integration Management's durable registry.
 * The in-memory canonical registry is retained only as an explicit unit-test
 * fixture; production/staging fail closed when the service binding is absent.
 */
function fabricFor(
  db: D1Like,
  connectionsDb?: D1Like,
  env?: Env,
  serviceSecret?: string | null
): CapabilityFabric | null {
  const connections = new D1ConnectionLookup(connectionsDb ?? db);

  const durableRegistry = env?.INTEGRATION_MANAGEMENT
    ? new IntegrationManagementRegistryClient({
        fetcher: env.INTEGRATION_MANAGEMENT,
        serviceSecret: serviceSecret ?? undefined,
      })
    : null;

  const registry =
    durableRegistry ?? (env?.ENVIRONMENT === "test" ? createCanonicalRegistry() : null);
  if (!registry) return null;

  const hostBindings: ConnectionBindingLookup = durableRegistry ?? {
    async listBindings() {
      return [];
    },
  };
  const hostRoutes: CapabilityRouteLookup = durableRegistry ?? {
    async listRoutes() {
      return [];
    },
  };

  // Transitional compatibility for operational tenant_connections. Durable
  // ToolCapability.sourceKind takes precedence inside source providers; this
  // classifier is used only by older catalog entries without source metadata.
  const classifyConnection: ConnectionSourceClassifier = (connection) =>
    connection.connectionType === "pipedream_connect" ? "managed" : "iw-native";

  return new CapabilityFabric(registry, connections, new D1PolicySource(db), {
    providers: [
      new HostCapabilitySourceProvider(registry, hostBindings, hostRoutes),
      // Canonical reads: the durable registry declares which semantic reads the
      // tenant's Spine canonical plane serves — no external binding required.
      new SpineCanonicalSourceProvider(registry, new RegistrySpineCanonicalLookup(registry)),
      new ManagedCapabilitySourceProvider(registry, connections, classifyConnection),
      new IWNativeCapabilitySourceProvider(registry, connections, classifyConnection),
      // Cache reads: CONNECTIONS_DB is bound to spineworkspace-spine-cache —
      // the designated cache plane. The d1/021 anchor stamps freshness;
      // absent/stale anchors never resolve.
      new SpineCacheSourceProvider(
        registry,
        new D1SpineCacheLookup(connectionsDb ?? db),
        SPINE_CACHE_POLICY
      ),
    ],
    authorizationChecker: BINDING_AUTHORIZATION,
  });
}

/**
 * Cache-plane freshness contract (d1/021 `spine_read_cache`). A materialized
 * read may serve resolution only while stamped within this budget and marked
 * complete; per-call `requirements.maxStalenessMs` can tighten it.
 */
const SPINE_CACHE_POLICY = {
  maxStalenessMs: 15 * 60 * 1000,
  allowPartial: false,
} as const;

// ── Schemas ─────────────────────────────────────────────────────────────────

/**
 * Callers describe the effect they expect; they do not name it. The effect's
 * kind, operation and target type are stamped from the resolved tool
 * capability, so a plan cannot claim an effect the capability does not produce.
 */
const ExpectedEffectSchema = z.object({
  targetId: z.string().max(240).optional(),
  description: z.string().min(1).max(2_000),
  assertions: z.record(z.string(), z.unknown()).optional(),
});

const EvidenceSchema = z.object({
  id: z.string().min(1).max(240),
  kind: z.enum([
    "source_record",
    "spine_entity",
    "projection",
    "twin_reasoning",
    "document",
    "signal",
    "prior_execution",
  ]),
  uri: z.string().max(2_000).optional(),
  capturedAt: z.string().min(1).max(64),
  summary: z.string().max(2_000).optional(),
});

const PrepareSchema = z.object({
  capability_id: z.string().min(1).max(160),
  input: z.record(z.string(), z.unknown()).default({}),
  connection_id: z.string().max(240).optional(),
  preferred_provider: z.string().max(120).optional(),
  expected_effects: z.array(ExpectedEffectSchema).min(1).max(25),
  evidence: z.array(EvidenceSchema).max(50).default([]),
  correlation_id: z.string().max(120).optional(),
  origin: z.enum(["workbench", "twin", "mcp", "automation"]).default("workbench"),
  work_id: z.string().max(240).optional(),
  entity_id: z.string().max(240).optional(),
  entity_type: z.string().max(120).optional(),
  idempotency_key: z.string().max(240).optional(),
});

const ApproveSchema = z.object({
  governance_decision_id: z.string().min(1).max(240),
  execution_plan_id: z.string().min(1).max(240),
  review_notes: z.string().max(4_000).optional(),
  ttl_seconds: z.number().int().min(30).max(3_600).optional(),
});

// ── Health & policy ─────────────────────────────────────────────────────────

app.get("/health", (c) => {
  const reason = !c.env?.DB
    ? "governance_storage_unavailable"
    : !hasCapabilityRegistry(c.env)
      ? "capability_registry_unavailable"
      : undefined;

  return c.json({
    service: "govern",
    status: reason ? "degraded" : "healthy",
    reason,
    environment: c.env?.ENVIRONMENT || "production",
    decision_engine: "capability-fabric/1",
    timestamp: new Date().toISOString(),
  });
});

app.get("/v1/policies", async (c) => {
  // Tenant-scoped policy data: only trusted internal services may resolve a
  // tenant from a forwarded header on this public-reachable worker.
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const snapshot = await new D1PolicySource(c.env.DB).snapshotFor(tenantId);
  return c.json({ success: true, policy_snapshot: publicPolicy(snapshot) });
});

function publicPolicy(snapshot: PolicySnapshot) {
  return {
    id: snapshot.id,
    version: snapshot.version,
    approval_risk_threshold: snapshot.approvalRiskThreshold,
    approval_reversibilities: snapshot.approvalReversibilities,
    blocked_capability_ids: snapshot.blockedCapabilityIds,
    blocked_risk_threshold: snapshot.blockedRiskThreshold,
    approver_roles: snapshot.approverRoles,
    decision_ttl_seconds: snapshot.decisionTtlSeconds,
    evidence_requirements: snapshot.evidenceRequirements,
  };
}

// ── The available capability surface for the current work ───────────────────

app.get("/v1/capabilities", async (c) => {
  // Actor headers are asserted, not authenticated: only a trusted internal
  // service may resolve an actor from forwarded identity headers.
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const fabric = fabricFor(
    c.env.DB,
    c.env.CONNECTIONS_DB,
    c.env,
    await secretString(c.env.SERVICE_SECRET)
  );
  if (!fabric) return c.json({ error: "capability_registry_unavailable" }, 503);

  const boundary = await new D1ResolutionBoundaryLookup(
    c.env.CONNECTIONS_DB ?? c.env.DB
  ).boundaryFor({ tenantId: actor.tenantId });
  const surface = await fabric.describeAvailableActions(actor, { boundary });
  return c.json({ success: true, capabilities: surface });
});

// ── Prepare: intent → capability → connection → plan → decision ─────────────

app.post("/v1/capability/prepare", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const parsed = PrepareSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "invalid_prepare_request", details: parsed.error.flatten() }, 400);
  }
  const body = parsed.data;

  const context: ExecutionContext = {
    correlationId: body.correlation_id || c.req.header("x-correlation-id") || crypto.randomUUID(),
    origin: body.origin,
    workId: body.work_id,
    entityId: body.entity_id,
    entityType: body.entity_type,
  };

  const fabric = fabricFor(
    c.env.DB,
    c.env.CONNECTIONS_DB,
    c.env,
    await secretString(c.env.SERVICE_SECRET)
  );
  if (!fabric) return c.json({ error: "capability_registry_unavailable" }, 503);

  // One Access boundary facet: connection/projection state bounds route
  // eligibility before authority is even evaluated.
  const boundary = await new D1ResolutionBoundaryLookup(
    c.env.CONNECTIONS_DB ?? c.env.DB
  ).boundaryFor({ tenantId: actor.tenantId });
  let prepared = await fabric.prepareAction({
    intent: {
      capabilityId: body.capability_id,
      input: body.input,
      connectionId: body.connection_id,
      preferredProvider: body.preferred_provider,
    },
    actor,
    context,
    expectedEffects: body.expected_effects as readonly ExpectedEffectDraft[],
    evidenceContext: body.evidence as readonly EvidenceReference[],
    idempotencyKey: body.idempotency_key,
    boundary,
  });

  if (!isHealthy(prepared)) {
    // Resolution failures are reported as they are. There is no fallback that
    // fabricates a usable plan.
    const status = prepared.state === "failed" ? 409 : 503;
    return c.json({ success: false, result: prepared }, status);
  }

  // Resolve without persisting first: callers cannot choose the provider identity used by the canonical owner.
  const first = prepared.data;
  let target = workDomainTarget(first.plan, first.resolved.toolCapability.provider);
  if (first.resolved.toolCapability.provider === "hubspot") {
    // Preserve the retained personal lane for actors without explicit domain policy.
    // An explicit policy requires the canonical Work/record relation; never invent it.
    try { await assertPlanDomainAuthority(c.env.CONNECTIONS_DB, first.plan, undefined, executableDomainAccess); }
    catch(error) {
      if (!(error instanceof PlanDomainAuthorityDenied) || error.code !== "plan_domain_context_required") return reviewError(c,error);
      try { target = await readPersonalWorkDomainTarget(first.plan,{db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)}); }
      catch(error) { return reviewError(c,error); }
    }
  }
  if (body.work_id && target && (c.env.SPINE || c.env.ENVIRONMENT !== "test")) {
    try {
      const domainAuthority = await readWorkDomainAuthority(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), {
        tenantId: actor.tenantId, workspaceId: actor.workspaceId, actorId: actor.actorId, workId: body.work_id,
      }, target);
      // Each fabric instance memoizes connection reads; the second pass needs fresh owners.
      const refreshedFabric = fabricFor(c.env.DB, c.env.CONNECTIONS_DB, c.env, await secretString(c.env.SERVICE_SECRET));
      if (!refreshedFabric) return c.json({ error: "capability_registry_unavailable" }, 503);
      const refreshedBoundary = await new D1ResolutionBoundaryLookup(c.env.CONNECTIONS_DB ?? c.env.DB).boundaryFor({ tenantId: actor.tenantId });
      prepared = await refreshedFabric.prepareAction({
        intent: { capabilityId: body.capability_id, input: body.input, connectionId: body.connection_id, preferredProvider: body.preferred_provider },
        actor, context: { ...context, domainAuthority },
        expectedEffects: body.expected_effects as readonly ExpectedEffectDraft[],
        evidenceContext: body.evidence as readonly EvidenceReference[], idempotencyKey: body.idempotency_key, boundary: refreshedBoundary,
      });
      if (!isHealthy(prepared)) return c.json({ error: "execution_binding_changed" }, 409);
      if (domainResolutionIdentity(prepared.data.plan) !== domainResolutionIdentity(first.plan) ||
        !sameDomainResolution(prepared.data.resolved, first.resolved) ||
        prepared.data.decision.decision !== first.decision.decision ||
        prepared.data.decision.policySnapshotId !== first.decision.policySnapshotId ||
        prepared.data.decision.policySnapshotHash !== first.decision.policySnapshotHash)
        return c.json({ error: "execution_binding_changed" }, 409);
    } catch (error) { return reviewError(c, error); }
  }

  const { plan, decision, resolved, binding, resolution } = prepared.data;

  if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL) {
    if (!c.env.CONNECTIONS_DB) return c.json({ error: "connection_store_unavailable" }, 503);
    const grant = await loadPersonalHubSpotGrant(c.env.CONNECTIONS_DB, actor, plan.connectionId);
    if (!grant?.allow_update || grant.company_id !== plan.normalizedInput.accountId ||
        !plan.workId || plan.expectedEffects.length !== 1 ||
        plan.expectedEffects[0].targetId !== grant.company_id ||
        JSON.stringify(plan.expectedEffects[0].assertions) !== JSON.stringify(plan.normalizedInput.fields)) {
      return c.json({ error: "company_grant_required" }, 403);
    }
  }
  {
    try {
      await assertPlanDomainAuthority(c.env.CONNECTIONS_DB, plan, undefined, executableDomainAccess);
      await assertCurrentWorkDomain(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), plan, {db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)});
    } catch (error) { return reviewError(c, error); }
  }
  const store = new D1AuthorityStore(c.env.DB);
  await store.putExecutionPlan(plan);
  await store.putGovernanceDecision(decision);

  return c.json(
    {
      success: true,
      execution_plan: plan,
      governance_decision: decision,
      // Provider/source identity is provenance for the reviewer, never a control.
      provenance: {
        capability: resolved.semanticCapability.id,
        tool_capability: resolved.toolCapability.id,
        source: resolution.source,
        provider: resolution.provider ?? resolved.toolCapability.provider,
        binding_kind: binding.kind,
        connection_id: binding.id,
        connection_health:
          binding.kind === "spine_native"
            ? binding.plane
            : binding.kind === "operational_connection"
              ? binding.status
              : binding.health,
        terminal_state: resolution.terminalState,
        risk_class: resolved.toolCapability.riskClass,
        reversibility: resolved.toolCapability.reversibility,
      },
      correlation_id: context.correlationId,
    },
    201
  );
});

// Human approval is durable authority; tokens are short-lived execution handoffs.
const DecideSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  plan_hash: z.string().regex(/^[a-f0-9]{64}$/),
  governance_decision_id: z.string().min(1).max(240),
  idempotency_key: z.string().min(1).max(240),
  reason: z.string().max(4_000).default(""),
}).strict();

function reviewError(c: import("hono").Context<{ Bindings: Env }>, error: unknown) {
  if (error instanceof ReviewDenied || error instanceof PlanDomainAuthorityDenied) return c.json({ error: error.code }, error.status);
  if (error instanceof ApprovalError) return c.json({ error: error.code }, error.code === "approver_not_authorized" ? 403 : 409);
  return c.json({ error: "governance_authority_unavailable" }, 503);
}

async function decide(c: import("hono").Context<{ Bindings: Env }>, input: {
  planId: string; decisionId: string; planHash?: string; requestId?: string;
  action: "approve" | "reject"; reason: string; ttlSeconds?: number;
}) {
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB || !c.env.CONNECTIONS_DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  try {
    const review = await loadReview({ db: c.env.DB, connectionsDb: c.env.CONNECTIONS_DB, actor,
      planId: input.planId, decisionId: input.decisionId });
    if (input.planHash && input.planHash !== review.plan.planHash) throw new ReviewDenied("reviewed_plan_changed");
    await assertReviewable(review);
    let secret: string | null = null;
    if (input.action === "approve") {
      await currentReviewer(c.env.CONNECTIONS_DB, { ...actor, actorId: review.plan.actorId });
      secret = await secretString(c.env.APPROVAL_SIGNING_SECRET);
      if (!secret) return c.json({ error: "approval_signing_unavailable" }, 503);
    }
    await assertCurrentWorkDomain(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), review.plan, {db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)});
    await assertPlanDomainAuthority(c.env.CONNECTIONS_DB, review.plan, actor.actorId, executableDomainAccess);
    await recordHumanDecision({ db: c.env.DB, ...review, action: input.action, reason: input.reason,
      requestId: input.requestId ?? `legacy:${input.decisionId}:${actor.actorId}` });
    await assertCurrentWorkDomain(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), review.plan, {db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)});
    await assertPlanDomainAuthority(c.env.CONNECTIONS_DB, review.plan, actor.actorId, executableDomainAccess);
    const outcome = await readDecisionOutcome(c.env.DB, review.plan, review.decision);
    if (outcome.decision?.decision !== "approve" || outcome.execution || !secret)
      return c.json({ success: true, ...outcome });
    // A replay cannot resurrect a rejected/dispatched plan. Only the recorded
    // approver can obtain a token, and Hermes rechecks current authority again.
    if (outcome.decision.decided_by !== actor.actorId) throw new ReviewDenied("approval_owner_changed", 403);
    await assertCurrentWorkDomain(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), review.plan, {db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)});
    await assertPlanDomainAuthority(c.env.CONNECTIONS_DB, review.plan, actor.actorId, executableDomainAccess);
    const approval = await issueApprovalToken({ decision: review.decision, approver: review.reviewer,
      policy: review.policy, connectionId: review.plan.connectionId, secret, ttlSeconds: input.ttlSeconds });
    return c.json({ success: true, ...outcome, approval_token: approval.token,
      expires_at: approval.claims.expiresAt, approved_by: approval.claims.approvedBy }, 201);
  } catch (error) { return reviewError(c, error); }
}

app.post("/v1/approvals", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const parsed = ApproveSchema.strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_approval_request" }, 400);
  return decide(c, { planId: parsed.data.execution_plan_id, decisionId: parsed.data.governance_decision_id,
    action: "approve", reason: parsed.data.review_notes ?? "", ttlSeconds: parsed.data.ttl_seconds });
});

app.get("/v1/approvals/workspace-queue", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (actor.actorType !== "human" || !actor.roles.some((role) => ["owner", "admin"].includes(role.toLowerCase()))) {
    return c.json({ error: "workspace_approval_read_forbidden" }, 403);
  }
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  try {
    return c.json(await readWorkspaceApprovalQueue(c.env.DB, actor));
  } catch {
    return c.json({ error: "workspace_approval_queue_unavailable" }, 503);
  }
});

app.get("/v1/approvals", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const status = c.req.query("status") || "pending";
  const targetDecision =
    status === "pending"
      ? "approval_required"
      : status === "allowed" || status === "allow"
        ? "allowed"
        : status === "blocked" || status === "deny"
          ? "blocked"
          : status;

  try {
    const { results } = await c.env.DB.prepare(
      `SELECT d.id as decision_id, d.execution_plan_id, d.decision, d.reason_codes, d.issued_at, d.expires_at,
              p.capability_id, p.tool_capability_id, p.connection_id, p.risk_class, p.reversibility, p.created_at
       FROM governance_decisions d
       JOIN execution_plans p ON d.execution_plan_id = p.id AND d.tenant_id = p.tenant_id
         AND d.workspace_id = p.workspace_id AND d.actor_id = p.actor_id AND d.plan_hash = p.plan_hash
       WHERE d.tenant_id = ? AND d.workspace_id = ? AND d.decision = ?
         AND (p.tool_capability_id <> ? OR p.actor_id = ?)
       ORDER BY d.issued_at DESC
       LIMIT 50`
    )
      .bind(actor.tenantId, actor.workspaceId, targetDecision, PERSONAL_HUBSPOT_UPDATE_TOOL, actor.actorId)
      .all();

    return c.json({ approvals: results ?? [] });
  } catch (_error) {
    return c.json({ approvals: [] });
  }
});

app.post("/v1/approvals/:approvalId/decide", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  if (!resolveActor(c.req.raw.headers)) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  const parsed = DecideSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_decision_request" }, 400);
  return decide(c, { planId: c.req.param("approvalId"), decisionId: parsed.data.governance_decision_id,
    planHash: parsed.data.plan_hash, requestId: parsed.data.idempotency_key,
    action: parsed.data.decision, reason: parsed.data.reason });
});

app.get("/v1/approvals/:planId/outcome", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB || !c.env.CONNECTIONS_DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  if (new URL(c.req.url).search) return c.json({ error: "invalid_outcome_request" }, 400);
  try {
    const { plan, decision } = await loadReview({ db: c.env.DB, connectionsDb: c.env.CONNECTIONS_DB,
      actor, planId: c.req.param("planId"), allowOwnerRead: true });
    return c.json(await readDecisionOutcome(c.env.DB, plan, decision));
  } catch (error) { return reviewError(c, error); }
});

// ── Actor-facing plan read ──────────────────────────────────────────────────
// A reviewer must be able to see exactly what they are approving.

app.get("/v1/capability/plans/:planId", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const actor = resolveActor(c.req.raw.headers);
  if (!actor) return c.json({ error: "unauthorized" }, 401);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const store = new D1AuthorityStore(c.env.DB);
  const plan = await store.getExecutionPlan(actor.tenantId, c.req.param("planId"));
  if (!plan) return c.json({ found: false, plan: null }, 404);

  if (plan.workspaceId !== actor.workspaceId) {
    return c.json({ found: false, plan: null }, 404);
  }

  if (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL) {
    if (plan.actorId !== actor.actorId) return c.json({ found: false }, 404);
    const receipt = await c.env.DB.prepare(
      `SELECT id, state, execution_id, reconciled_at FROM execution_reconciliations
       WHERE tenant_id = ? AND workspace_id = ? AND execution_plan_id = ?
       ORDER BY reconciled_at DESC, id DESC LIMIT 1`
    ).bind(plan.tenantId, plan.workspaceId, plan.id).first();
    return c.json({ found: true, plan, receipt });
  }
  return c.json({ found: true, plan });
});

// This internal check consumes persisted authority, never a caller-authored plan.
app.post("/v1/authority/execution-preflight", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const tenantId = c.req.header("x-tenant-id");
  const parsed = z.object({ execution_plan_id: z.string().min(1), governance_decision_id: z.string().min(1), approved_by: z.string().min(1).optional() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!tenantId || !parsed.success) return c.json({ error: "invalid_preflight_request" }, 400);
  if (!c.env.DB || !c.env.CONNECTIONS_DB) return c.json({ error: "execution_authority_unavailable" }, 503);
  try {
    const store = new D1AuthorityStore(c.env.DB);
    const plan = await store.getExecutionPlan(tenantId, parsed.data.execution_plan_id);
    const decision = await store.getGovernanceDecision(tenantId, parsed.data.governance_decision_id);
    if (!plan || !decision) return c.json({ error: "execution_authority_missing" }, 403);
    const fabric = fabricFor(c.env.DB, c.env.CONNECTIONS_DB, c.env, await secretString(c.env.SERVICE_SECRET));
    if (!fabric) return c.json({ error: "capability_registry_unavailable" }, 503);
    await assertHumanDecision(c.env.DB, plan, decision, parsed.data.approved_by);
    await assertFreshExecutionAuthority({ db: c.env.DB, connectionsDb: c.env.CONNECTIONS_DB, fabric, plan, decision, approvedBy: parsed.data.approved_by,
      assertWorkDomain: async plan => assertCurrentWorkDomain(c.env.SPINE, await secretString(c.env.SERVICE_SECRET), plan, {db:c.env.CONNECTIONS_DB,pipeline:c.env.PIPELINE,secret:await secretString(c.env.SERVICE_SECRET)}) });
    return c.json({ allowed: true, plan_hash: plan.planHash, decision_id: decision.id });
  } catch (error) {
    if (error instanceof ReviewDenied || error instanceof PlanDomainAuthorityDenied) return c.json({ error: error.code }, error.status);
    if (error instanceof ExecutionPreflightDenied) return c.json({ error: error.message }, 403);
    return c.json({ error: "execution_authority_unavailable" }, 503);
  }
});

// ── Authority records (trusted service binding only) ────────────────────────
// Hermes reads the plan and decision from here. They are not public.

app.get("/v1/authority/plans/:planId", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const plan = await new D1AuthorityStore(c.env.DB).getExecutionPlan(
    tenantId,
    c.req.param("planId")
  );
  if (!plan) return c.json({ error: "execution_plan_not_found" }, 404);
  return c.json({ execution_plan: plan });
});

app.get("/v1/authority/decisions/:decisionId", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const decision = await new D1AuthorityStore(c.env.DB).getGovernanceDecision(
    tenantId,
    c.req.param("decisionId")
  );
  if (!decision) return c.json({ error: "governance_decision_not_found" }, 404);
  return c.json({ governance_decision: decision });
});

/** Replay guard, exposed so Hermes consumes tokens against one shared store. */
app.post("/v1/authority/approvals/consume", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const body = (await c.req.json().catch(() => ({}))) as {
    jti?: string;
    expires_at_ms?: number;
  };
  if (!body.jti || typeof body.expires_at_ms !== "number") {
    return c.json({ error: "jti and expires_at_ms required" }, 400);
  }

  const consumed = await new D1ApprovalReplayStore(c.env.DB).consume(body.jti, body.expires_at_ms);
  return c.json({ consumed }, consumed ? 200 : 409);
});

/** Execution idempotency, owned here so one dispatch means one dispatch. */
app.post("/v1/authority/idempotency/claim", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const parsed = z.object({ tenant_id: z.string().min(1).max(240), idempotency_key: z.string().min(1).max(240),
    execution_id: z.string().min(1).max(240) }).strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: "tenant_id, idempotency_key and execution_id required" }, 400);
  }
  const body = parsed.data;
  if (c.req.header("x-tenant-id") !== body.tenant_id) return c.json({ error: "tenant_mismatch" }, 403);
  try {
    const result = await claimReviewedExecution(c.env.DB, body.tenant_id, body.idempotency_key, body.execution_id);
    return c.json(result, result.claimed ? 200 : 409);
  } catch (error) { return reviewError(c, error); }
});

app.get("/v1/authority/refusals/:executionId", async c => {
  c.header("Cache-Control", "private, no-store");
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "tenant_required" }, 400);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  try {
    const refusal = await getExecutionRefusal(c.env.DB, tenantId, c.req.param("executionId"));
    return refusal ? c.json({ refusal }) : c.json({ error: "refusal_not_found" }, 404);
  } catch (error) { return reviewError(c, error); }
});

/** Only the trusted runtime records a stop before dispatch; never releases the claim. */
app.post("/v1/authority/refusals", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);
  const parsed = ExecutionRefusalSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_refusal" }, 400);
  if (c.req.header("x-tenant-id") !== parsed.data.tenantId) return c.json({ error: "tenant_mismatch" }, 403);
  try { return c.json({ recorded: true, refusal: await recordExecutionRefusal(c.env.DB, parsed.data) }, 201); }
  catch (error) { return reviewError(c, error); }
});

/** Reconciliation results, recorded as evidence before promotion. */
app.post("/v1/authority/reconciliations", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) return c.json({ error: "forbidden" }, 403);
  if (!c.env.DB) return c.json({ error: "governance_storage_unavailable" }, 503);

  const parsed = DurableReconciliationSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "invalid_reconciliation", details: parsed.error.flatten() }, 400);
  }

  if (c.req.header("x-tenant-id") !== parsed.data.tenantId) return c.json({ error: "tenant_mismatch" }, 403);
  try {
    const acknowledgement = await recordDurableReconciliation(c.env.DB, parsed.data);
    return c.json({ recorded: true, reconciliation_id: parsed.data.id, ...acknowledgement }, 201);
  } catch (error) { return reviewError(c, error); }
});

// ── Pre-flight advisory ─────────────────────────────────────────────────────
// Retained for callers that ask "would this be permitted?" before building a
// plan. It is explicitly NOT an authorization: Hermes refuses anything without
// a governance decision id, so this cannot be mistaken for one.

const CheckActionSchema = z.object({
  action_type: z.string(),
  capability_id: z.string().optional(),
  priority: z.string().optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  entity_id: z.string().optional(),
  tenant_id: z.string().optional(),
});

const ROOT_PROHIBITED_ACTIONS = new Set([
  "db_drop",
  "truncate_all",
  "delete_tenant",
  "hard_delete_all",
]);

app.post("/v1/check", async (c) => {
  if (!(await isTrustedService(c.req.raw.headers, c.env))) {
    return c.json({ error: "forbidden" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();
  const parsed = CheckActionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid action check payload", details: parsed.error.issues }, 400);
  }

  const tenantId = c.req.header("x-tenant-id") || parsed.data.tenant_id || "default";
  const snapshot = c.env.DB
    ? await new D1PolicySource(c.env.DB).snapshotFor(tenantId)
    : policySnapshot(tenantId);

  const { action_type, capability_id } = parsed.data;

  if (
    ROOT_PROHIBITED_ACTIONS.has(action_type) ||
    (capability_id && snapshot.blockedCapabilityIds.includes(capability_id))
  ) {
    return c.json(
      {
        success: false,
        data: {
          allowed: false,
          reason: `Action ${action_type} is prohibited by tenant policy`,
          requires_hitl: true,
          authoritative: false,
          requires_execution_plan: true,
        },
        correlation_id: correlationId,
      },
      403
    );
  }

  // Anything that is not an explicit read is treated as requiring approval at
  // pre-flight. The binding decision is still made on an execution plan.
  const isRead = action_type.startsWith("read_") || action_type.startsWith("get_");

  return c.json({
    success: true,
    data: {
      allowed: true,
      requires_hitl: !isRead,
      action_type,
      tenant_id: tenantId,
      policy_snapshot_id: snapshot.id,
      authoritative: false,
      requires_execution_plan: true,
      message:
        "Pre-flight advisory only. Execution requires a governance decision issued against an immutable execution plan.",
    },
    correlation_id: correlationId,
  });
});

app.notFound((c) => c.json({ error: "not_found", path: c.req.path }, 404));

export default app;
