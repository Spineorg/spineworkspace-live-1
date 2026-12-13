/**
 * Host Execution — governed action dispatch to a host plane (Devin first).
 *
 * A managed connection is connectivity evidence, not an executable route.
 * Execution requires a Host Execution Route:
 *
 *   managed connection (tenant_integrations, managed: ref)
 *   + authorized host executor (registry metadata.host, itself connected)
 *   + capability the host actually supports (activated managed route)
 *   + policy (read-class capabilities auto-approve; write-class need approval)
 *   = executable host route
 *
 * This module serves the canonical handoff contract the intelligence worker
 * owns when deployed: `handoff_packages` + `handoff_state_log` +
 * `outcome_events` in the same D1. The state machine and outcome semantics
 * mirror services/intelligence/src/handoff — one contract, one store, so the
 * return loop is identical whichever worker serves it.
 *
 *   POST /api/v1/handoff/prepare    — resolve host route, create package
 *   POST /api/v1/handoff/:id/approve — human approves/rejects write-class
 *   GET  /api/v1/handoff/pending    — host pull surface (approved work)
 *   POST /api/v1/handoff/:id/claim  — host marks EXECUTING
 *   POST /api/v1/handoff/outcome    — host reports result + evidence
 *   GET  /api/v1/handoff/:id/state  — reconciliation view (state + history)
 */

import {
  getActivatedWorkbenchRuntimeEvidence,
  workbenchCapabilitySurface,
  type ActivatedWorkbenchRuntimeEvidence,
} from "./workbench-capabilities";
import {
  isReadCapabilityId,
  resolveGatewayCapability,
} from "./canonical-resolution";
import { safeParseJson } from "@spineworkspace/types";
import { createCanonicalSpineWriter, type HyperdriveLike } from "./spine-postgres";
import { verifyOutcome, type OutcomeVerification } from "@spineworkspace/capability";
import { claimHostExecution, ownedHostClaim, hostClaimOwner } from "./host-execution-claim";

export interface HostExecutionActor {
  tenantId: string;
  userId: string;
  role: string;
  /** Minted adapter identity for host-class actors (customClaims.host_adapter). */
  hostAdapter?: string;
}

export interface HostExecutionEnv {
  DB?: D1Database;
  /** Pooled Neon Business Context Spine — canonical write authority. */
  HYPERDRIVE?: HyperdriveLike;
}

type HandoffState =
  | "PROPOSED"
  | "APPROVED"
  | "EXECUTING"
  | "AWAITING_OUTCOME"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

const ALLOWED: Record<HandoffState, HandoffState[]> = {
  PROPOSED: ["APPROVED", "CANCELLED"],
  APPROVED: ["EXECUTING", "CANCELLED"],
  EXECUTING: ["AWAITING_OUTCOME", "COMPLETED", "FAILED", "CANCELLED"],
  AWAITING_OUTCOME: ["COMPLETED", "FAILED", "CANCELLED"],
  // Only a replay whose fresh verification no longer closes the outcome may reopen it.
  COMPLETED: ["AWAITING_OUTCOME"],
  FAILED: [],
  CANCELLED: [],
};

function isVerifiedOutcome(verification: OutcomeVerification): boolean {
  return verification.state === "reconciled" || verification.state === "promoted";
}

/** Read-class capabilities carry no provider-side mutation: auto-approvable. */
const READ_CAPABILITY = /(?:^|[._])(read|get|list|inspect|discover|query|search|describe)(?:[._]|$)/i;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isReadClass(capabilityId: string): boolean {
  return READ_CAPABILITY.test(capabilityId) || isReadCapabilityId(capabilityId);
}

interface ResolvedHostRoute {
  capabilityId: string;
  provider: string;
  adapter: string;
  providerConfigKey: string;
  /** The host plane that reported this connection (e.g. devin). */
  host: string | null;
}

/**
 * Resolve each requested capability through the ONE canonical capability
 * fabric (packages/capability), then pin the host executor recorded in the
 * reporting row's metadata. The activated manifest is evidence input to the
 * boundary, not a resolver. Fails closed: unresolved capability, non-host
 * resolution source, missing host identity, or disagreement between routes
 * about which host executes all reject the package.
 */
async function resolveHostExecutionRoutes(
  runtime: ActivatedWorkbenchRuntimeEvidence,
  db: D1Database,
  actor: HostExecutionActor,
  capabilityIds: string[]
): Promise<{ routes: ResolvedHostRoute[]; host: string } | { error: string; detail: string }> {
  const routes: ResolvedHostRoute[] = [];
  const hosts = new Set<string>();
  const surface = await workbenchCapabilitySurface(db, actor.tenantId);

  for (const capabilityId of capabilityIds) {
    const resolution = await resolveGatewayCapability({
      db,
      actor: {
        actorId: actor.userId,
        tenantId: actor.tenantId,
        roles: [actor.role],
      },
      capabilityId,
      surface,
      manifestBindings: runtime.manifest.bindings.map((b) => ({
        providerConfigKey: b.providerConfigKey,
        capabilityId: b.capabilityId,
        adapter: b.adapter,
      })),
    });
    if (!resolution.resolved) {
      return {
        error:
          resolution.terminalState === "activation_required"
            ? "capability_not_activated"
            : "capability_unavailable",
        detail:
          resolution.detail ||
          `${capabilityId} does not resolve an executable route (${resolution.reason}).`,
      };
    }
    if (resolution.terminalState !== "resolved_host") {
      return {
        error: "capability_not_host_executable",
        detail: `${capabilityId} resolves via ${resolution.source} (${resolution.terminalState}), not a host-managed connection.`,
      };
    }
    // The host binding's connection id is the managed: ref reported by the
    // host plane — `managed:<provider_config_key>:<instance>`.
    const connectionRef = resolution.resolved.connectionId;
    const providerConfigKey = connectionRef.startsWith("managed:")
      ? connectionRef.split(":")[1] || ""
      : "";
    if (!providerConfigKey) {
      return {
        error: "host_executor_unknown",
        detail: `Host binding ${connectionRef} is not a managed connection reference.`,
      };
    }
    const row = await db
      .prepare(
        `SELECT metadata FROM tenant_integrations
          WHERE tenant_id = ? AND provider_config_key = ?`
      )
      .bind(actor.tenantId, providerConfigKey)
      .first<{ metadata?: string | null }>();
    const host = String(safeParseJson(row?.metadata).host || "").trim() || null;
    if (!host) {
      return {
        error: "host_executor_unknown",
        detail: `No host executor recorded for ${resolution.provider || providerConfigKey}.`,
      };
    }
    hosts.add(host);
    routes.push({
      capabilityId,
      provider: resolution.provider || providerConfigKey,
      adapter: "managed",
      providerConfigKey,
      host,
    });
  }

  if (hosts.size !== 1) {
    return {
      error: "host_executor_ambiguous",
      detail: `Capabilities resolve to different host planes: ${[...hosts].join(", ")}.`,
    };
  }
  return { routes, host: [...hosts][0] };
}

async function transition(
  db: D1Database,
  packageId: string,
  tenantId: string,
  to: HandoffState,
  actor: string,
  reason: string
): Promise<{ ok: boolean; from?: string; error?: string }> {
  const pkg = await db
    .prepare("SELECT state FROM handoff_packages WHERE package_id = ? AND tenant_id = ?")
    .bind(packageId, tenantId)
    .first<{ state: string }>();
  if (!pkg) return { ok: false, error: "package_not_found" };
  const from = pkg.state as HandoffState;
  if (!ALLOWED[from]?.includes(to) && !(from === "AWAITING_OUTCOME" && to === "AWAITING_OUTCOME")) {
    return { ok: false, from, error: `invalid_transition:${from}->${to}` };
  }
  const now = new Date().toISOString();
  const results = await db.batch([
    db
      .prepare("UPDATE handoff_packages SET state = ?, updated_at = ? WHERE package_id = ? AND tenant_id = ? AND state = ?")
      .bind(to, now, packageId, tenantId, from),
    db
      .prepare(
        "INSERT INTO handoff_state_log (id, package_id, from_state, to_state, actor, reason, occurred_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1"
      )
      .bind(crypto.randomUUID(), packageId, from, to, actor, reason, now),
  ]);
  if (results[0]?.meta?.changes !== 1) return { ok: false, from, error: "handoff_transition_conflict" };
  return { ok: true, from };
}

async function handlePrepare(
  env: HostExecutionEnv,
  actor: HostExecutionActor,
  request: Request
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);

  const body = (await request.json().catch(() => null)) as {
    capabilities?: string[];
    action?: { kind?: string; target?: string; params?: Record<string, unknown> };
    work?: { id?: string; title?: string };
    context_refs?: string[];
    success_criteria?: string[];
  } | null;
  const capabilities = (body?.capabilities || [])
    .map((c) => String(c || "").trim())
    .filter(Boolean)
    .slice(0, 10);
  const kind = String(body?.action?.kind || "").trim();
  const target = String(body?.action?.target || "").trim();
  if (capabilities.length === 0 || !kind || !target) {
    return json({ error: "capabilities[] + action.kind + action.target are required" }, 400);
  }

  // Work-context binding: a proposal that names a Work entity pulls its real
  // Spine context into the package — Twin proposes from Work, the governed
  // seam carries the bound context to the host.
  let workContext: Record<string, unknown> | null = null;
  const workRef = String(body?.work?.id || "").trim();
  if (workRef) {
    const entity = await db
      .prepare(
        `SELECT id, name, status, data FROM spine_entities
          WHERE tenant_id = ? AND entity_type = 'work' AND (id = ? OR source_id = ?)`
      )
      .bind(actor.tenantId, workRef, workRef)
      .first<{ id?: string; name?: string; status?: string; data?: string }>();
    if (!entity) {
      return json({ error: "work_not_found", detail: workRef }, 404);
    }
    workContext = {
      id: entity.id,
      title: entity.name,
      status: entity.status,
      context: safeParseJson(entity.data),
    };
  }

  const runtime = await getActivatedWorkbenchRuntimeEvidence(db, actor.tenantId);
  const resolved = await resolveHostExecutionRoutes(runtime, db, actor, capabilities);
  if ("error" in resolved) {
    return json({ error: resolved.error, detail: resolved.detail }, 409);
  }

  // Host executor must itself be an active managed connection for the tenant —
  // the host's own projected row is the authorization for it to execute here.
  const executorRow = await db
    .prepare(
      `SELECT status FROM tenant_integrations
        WHERE tenant_id = ? AND provider_config_key = ?`
    )
    .bind(actor.tenantId, resolved.host)
    .first<{ status?: string | null }>();
  if (
    !executorRow ||
    !["active", "connected"].includes((executorRow.status || "").toLowerCase())
  ) {
    return json({ error: "host_executor_not_connected", detail: resolved.host }, 409);
  }

  // Policy: every capability read-class ⇒ auto-approved; any write-class ⇒
  // the package stays PROPOSED until a human approves it.
  const autoApproved = capabilities.every(isReadClass);
  const packageId = crypto.randomUUID();
  const now = new Date().toISOString();
  const initialState: HandoffState = autoApproved ? "APPROVED" : "PROPOSED";

  const payload = {
    action: { kind, target, params: body?.action?.params || {} },
    work: workContext
      ? workContext
      : workRef
        ? { id: workRef, title: body?.work?.title || null }
        : body?.work?.title
          ? { title: body.work.title }
          : null,
    context_refs: (body?.context_refs || []).map(String).slice(0, 20),
    resolved_routes: resolved.routes.map((r) => ({
      capabilityId: r.capabilityId,
      provider: r.provider,
      adapter: r.adapter,
    })),
    executor: { host: resolved.host },
    evidence: [],
    success_criteria: (body?.success_criteria || []).map((description, i) => ({
      id: `sc-${i + 1}`,
      description,
      verifiable: true,
    })),
  };

  await db
    .prepare(
      `INSERT INTO handoff_packages
         (package_id, proposal_id, tenant_id, tenant_class, adapter_target, payload_json, state, idempotency_key, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, 'customer_zero', ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      packageId,
      crypto.randomUUID(),
      actor.tenantId,
      `host:${resolved.host}`,
      JSON.stringify(payload),
      initialState,
      `idem_${packageId}`,
      now,
      now,
      new Date(Date.now() + 3600_000).toISOString()
    )
    .run();
  await db
    .prepare(
      `INSERT INTO handoff_state_log (id, package_id, from_state, to_state, actor, reason, occurred_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      packageId,
      initialState,
      autoApproved ? "governance:auto_read" : `principal:${actor.userId}`,
      autoApproved
        ? `host-execution prepare: read-class capabilities auto-approved → host:${resolved.host}`
        : `host-execution prepare: write-class capability requires approval`,
      now
    )
    .run();

  try {
    await db
      .prepare(
        `INSERT INTO governance_audit_log
           (id, tenant_id, action_id, user_id, decision, reason, action_type, metadata, correlation_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'handoff.prepare', ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        actor.tenantId,
        packageId,
        actor.userId,
        autoApproved ? "auto_approved" : "allowed",
        autoApproved
          ? "read-class host capabilities auto-approved"
          : "host execution package proposed; write-class capability requires approval",
        JSON.stringify({ host: resolved.host, capabilities, state: initialState }),
        packageId,
        now
      )
      .run();
  } catch {
    // governance audit is best-effort; the state log is the canonical trail
  }

  return json(
    {
      package_id: packageId,
      state: initialState,
      adapter_target: `host:${resolved.host}`,
      resolved_routes: payload.resolved_routes,
      approval_mode: autoApproved ? "auto_read" : "requires_approval",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    },
    201
  );
}

async function handlePending(env: HostExecutionEnv, actor: HostExecutionActor): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);
  // A host sees only work designated for its bound adapter — pending is a
  // claim queue, not a tenant-wide listing. Host-class actors without a
  // minted adapter binding fail closed (no claim surface); human principals
  // (admins, dashboards) keep the tenant-wide view for observability.
  const isHostActor = Boolean(actor.hostAdapter) || actor.role === "host";
  if (isHostActor && !actor.hostAdapter) {
    return json({ packages: [], detail: "host has no adapter binding" });
  }
  const boundAdapter = actor.hostAdapter ? `host:${actor.hostAdapter}` : null;
  const { results } = boundAdapter
    ? await db
        .prepare(
          `SELECT package_id, adapter_target, payload_json, state, created_at, expires_at
             FROM handoff_packages
            WHERE tenant_id = ? AND state IN ('APPROVED','EXECUTING','AWAITING_OUTCOME')
              AND adapter_target = ?
            ORDER BY created_at ASC LIMIT 20`
        )
        .bind(actor.tenantId, boundAdapter)
        .all()
    : await db
        .prepare(
          `SELECT package_id, adapter_target, payload_json, state, created_at, expires_at
             FROM handoff_packages
            WHERE tenant_id = ? AND state IN ('APPROVED','EXECUTING','AWAITING_OUTCOME')
            ORDER BY created_at ASC LIMIT 20`
        )
        .bind(actor.tenantId)
        .all();
  return json({
    packages: (results || []).map((row) => ({
      package_id: row.package_id,
      adapter_target: row.adapter_target,
      state: row.state,
      payload: safeParseJson(row.payload_json),
      created_at: row.created_at,
      expires_at: row.expires_at,
    })),
  });
}

async function handleClaim(
  env: HostExecutionEnv,
  actor: HostExecutionActor,
  packageId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);
  const claimed = await claimHostExecution(db, actor, packageId);
  if (!claimed.ok) return json({ error: claimed.error }, claimed.status);
  return json({ package_id: packageId, state: "EXECUTING", from_state: "APPROVED", claimed_at: claimed.claimedAt });
}

async function handleApprove(
  env: HostExecutionEnv,
  actor: HostExecutionActor,
  packageId: string,
  request: Request
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);
  // Approval is the human governance step: host-class actors never approve —
  // their surface is pending/claim/outcome only.
  if (actor.hostAdapter || actor.role === "host") {
    return json({ error: "host_cannot_approve" }, 403);
  }
  if (actor.role !== "owner" && actor.role !== "admin") {
    return json({ error: "approval_role_denied" }, 403);
  }
  const body = (await request.json().catch(() => null)) as {
    decision?: string;
    reason?: string;
  } | null;
  const decision = String(body?.decision || "approved").trim();
  if (decision !== "approved" && decision !== "rejected") {
    return json({ error: "decision must be approved|rejected" }, 400);
  }
  const owned = await db
    .prepare("SELECT package_id FROM handoff_packages WHERE package_id = ? AND tenant_id = ?")
    .bind(packageId, actor.tenantId)
    .first<{ package_id: string }>();
  if (!owned) return json({ error: "handoff_not_found" }, 404);
  const to: HandoffState = decision === "approved" ? "APPROVED" : "CANCELLED";
  const reason =
    String(body?.reason || "").trim() ||
    `human ${decision} write-class execution`;
  const t = await transition(db, packageId, actor.tenantId, to, `principal:${actor.userId}`, reason);
  if (!t.ok) return json({ error: t.error, from_state: t.from }, 409);
  try {
    await db
      .prepare(
        `INSERT INTO governance_audit_log
           (id, tenant_id, action_id, user_id, decision, reason, action_type, metadata, correlation_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'handoff.approve', ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        actor.tenantId,
        packageId,
        actor.userId,
        decision === "approved" ? "allowed" : "denied",
        reason,
        JSON.stringify({ decision, to }),
        packageId,
        new Date().toISOString()
      )
      .run();
  } catch {
    // audit best-effort, same contract as prepare
  }
  return json({ package_id: packageId, state: to, from_state: t.from });
}

async function handleOutcome(
  env: HostExecutionEnv,
  actor: HostExecutionActor,
  request: Request
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);

  const body = (await request.json().catch(() => null)) as {
    handoff_id?: string;
    status?: string;
    evidence?: { kind: string; url?: string; details?: Record<string, unknown> }[];
    source?: string;
    idempotency_key?: string;
    occurred_at?: string;
    /** Reconciler output — what this execution means for the bound Work. */
    reconciliation?: {
      finding?: string;
      work_status?: "in_progress" | "attention_required" | "blocked" | "resolved";
      evidence_label?: string;
    };
  } | null;

  const handoffId = String(body?.handoff_id || "").trim();
  const status = String(body?.status || "").trim();
  const source = String(body?.source || "").trim();
  const idempotencyKey = String(body?.idempotency_key || "").trim();
  const occurredAt = String(body?.occurred_at || "").trim();
  if (!handoffId || !["success", "failure", "partial"].includes(status) || !source || !idempotencyKey) {
    return json(
      { error: "handoff_id, status (success|failure|partial), source, idempotency_key required" },
      400
    );
  }

  const pkg = await db
    .prepare("SELECT package_id, tenant_id, state, adapter_target, payload_json, created_at FROM handoff_packages WHERE package_id = ? AND tenant_id = ?")
    .bind(handoffId, actor.tenantId)
    .first<{ package_id: string; tenant_id: string; state: string; adapter_target?: string; payload_json?: string; created_at?: string }>();
  if (!pkg || pkg.tenant_id !== actor.tenantId) {
    return json({ error: "handoff_not_found" }, 404);
  }

  // The durable, atomically admitted claimant owns outcomes and retries.
  // A different principal on the same host, an operator or a revoked host
  // cannot overwrite the package's evidence or trigger canonical promotion.
  const claim = await ownedHostClaim(db, actor, pkg);
  if (!claim) return json({ error: "host_claim_owner_required" }, 403);
  const outcomeSource = hostClaimOwner(actor);

  const existing = await db
    .prepare(
      "SELECT id, package_id, status, evidence_json, occurred_at FROM outcome_events WHERE idempotency_key = ?"
    )
    .bind(idempotencyKey)
    .first<{ id?: string; package_id?: string; status?: string; evidence_json?: string; occurred_at?: string }>();
  if (existing && existing.package_id && existing.package_id !== handoffId) {
    // Same idempotency key replayed against a different package — a client
    // retry must never silently graft one request's key onto another job.
    return json({ error: "idempotency_conflict", detail: "key already used for another package" }, 409);
  }
  if (existing) {
    // Idempotent replay — but a prior call may have marked the package
    // terminal without landing canonical reconciliation. Re-run it from the
    // stored outcome row; reconcileIntoSpine is deterministic per package,
    // so a healed retry cannot duplicate evidence. Stored evidence_json may
    // be a bare array (legacy rows) or {evidence, reconciliation} envelope.
    const stored = safeParseJson(existing.evidence_json) as
      | { evidence?: unknown; reconciliation?: unknown }
      | unknown[];
    const replayBody = {
      status: existing.status,
      evidence: Array.isArray(stored) ? stored : (stored as any)?.evidence,
      reconciliation: Array.isArray(stored) ? undefined : (stored as any)?.reconciliation,
    };
    const now2 = new Date().toISOString();
    // Re-verify on replay — the projection may have materialized since the
    // first attempt, and a healed retry should upgrade evidence honestly.
    const replayVerification = await verifyOutcome(
      db,
      actor.tenantId,
      pkg,
      {
        status: existing.status,
        evidence: replayBody.evidence,
        reconciliation: replayBody.reconciliation,
      },
      claim.occurred_at,
      now2
    );
    await db
      .prepare("UPDATE outcome_events SET verified_at = ?, evidence_json = ? WHERE id = ?")
      .bind(
        replayVerification.verifiedAt ?? null,
        JSON.stringify({
          evidence: Array.isArray(replayBody.evidence) ? replayBody.evidence.slice(0, 50) : [],
          reconciliation: replayBody.reconciliation || null,
          verification: {
            state: replayVerification.state,
            reconciliation_id: replayVerification.reconciliationId,
            expected: replayVerification.expectedCount,
            matched: replayVerification.matchedCount,
            observation_sources: replayVerification.observationSources,
            mismatches: replayVerification.mismatchReasons.slice(0, 20),
          },
        }),
        existing.id
      )
      .run()
      .catch(() => undefined);
    const retryEvidenceId = await reconcileIntoSpine(
      env,
      db,
      actor.tenantId,
      pkg,
      replayBody,
      existing.status || status,
      existing.occurred_at || now2,
      idempotencyKey,
      now2,
      replayVerification
    );
    let replayState = pkg.state;
    const replayClosed = Boolean(retryEvidenceId) && isVerifiedOutcome(replayVerification) && existing.status !== "failure";
    const nextState = replayClosed ? "COMPLETED" : existing.status === "failure" ? "FAILED" : "AWAITING_OUTCOME";
    if (replayState !== nextState) {
      const closed = await transition(db, handoffId, actor.tenantId, nextState, outcomeSource,
        replayClosed ? "independent outcome verified and canonical evidence committed" : "outcome awaits independent verification and canonical evidence");
      if (!closed.ok) return json({ error: closed.error, reconciled: false, package_state: replayState }, 409);
      replayState = nextState;
    }
    return json({
      package_state: replayState,
      duplicate: true,
      evidence_entity: retryEvidenceId,
      reconciled: replayClosed && replayState === "COMPLETED",
      verification: { state: replayVerification.state },
    });
  }

  let target: HandoffState = status === "failure" ? "FAILED" : "AWAITING_OUTCOME";
  const t = await transition(db, handoffId, actor.tenantId, target, outcomeSource, `outcome_${status}`);
  if (!t.ok) return json({ error: t.error, from_state: t.from }, 409);

  const now = new Date().toISOString();
  const outcomeId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO outcome_events
         (id, package_id, status, evidence_json, source, idempotency_key, occurred_at, received_at, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      outcomeId,
      handoffId,
      status,
      JSON.stringify({
        evidence: Array.isArray(body?.evidence) ? body.evidence.slice(0, 50) : [],
        reconciliation: body?.reconciliation || null,
      }),
      outcomeSource,
      idempotencyKey,
      occurredAt || now,
      now,
      null // verified_at is stamped by the verifier below, never by the report
    )
    .run();

  // Verify — outcome_event → observe actual state → compare expected vs
  // actual. The verdict is persisted into the outcome envelope; only a
  // reconciled verdict earns verified_at.
  const verification = await verifyOutcome(
    db,
    actor.tenantId,
    pkg,
    { status, evidence: body?.evidence, reconciliation: body?.reconciliation },
    claim.occurred_at,
    now
  );
  await db
    .prepare("UPDATE outcome_events SET verified_at = ?, evidence_json = ? WHERE id = ?")
    .bind(
      verification.verifiedAt ?? null,
      JSON.stringify({
        evidence: Array.isArray(body?.evidence) ? body.evidence.slice(0, 50) : [],
        reconciliation: body?.reconciliation || null,
        verification: {
          state: verification.state,
          reconciliation_id: verification.reconciliationId,
          expected: verification.expectedCount,
          matched: verification.matchedCount,
          observation_sources: verification.observationSources,
          mismatches: verification.mismatchReasons.slice(0, 20),
        },
      }),
      outcomeId
    )
    .run()
    .catch(() => undefined);

  // Spine reconciliation — the return loop projects execution into the entity
  // store: an execution_evidence entity plus a reconciled update on the Work
  // the package was bound to. Completion follows this durable verification
  // boundary; a host success report alone stays AWAITING_OUTCOME.
  const evidenceEntityId = await reconcileIntoSpine(
    env,
    db,
    actor.tenantId,
    pkg,
    { status, evidence: body?.evidence, reconciliation: body?.reconciliation },
    status,
    occurredAt || now,
    idempotencyKey,
    now,
    verification
  );

  const closed = Boolean(evidenceEntityId) && isVerifiedOutcome(verification) && status !== "failure";
  if (closed) {
    const completion = await transition(db, handoffId, actor.tenantId, "COMPLETED", outcomeSource,
      "independent outcome verified and canonical evidence committed");
    if (!completion.ok) return json({ error: completion.error, reconciled: false, package_state: target }, 409);
    target = "COMPLETED";
  }

  // Org-memory staging proposal — the return loop writes a governed memory
  // candidate, never an approved fact.
  try {
    await db
      .prepare(
        `INSERT INTO org_memory (id, tenant_id, topic, category, content, governance_state, confidence, metadata, created_at, updated_at)
         VALUES (?, ?, 'execution_outcome', 'outcome', ?, 'staging', 0.9, ?, ?, ?)`
      )
      .bind(
        `mp_${handoffId}`,
        actor.tenantId,
        JSON.stringify({ handoff_id: handoffId, status, source: outcomeSource }),
        JSON.stringify({ source: "host_execution", occurred_at: occurredAt || now }),
        now,
        now
      )
      .run();
  } catch {
    // org_memory columns vary across environments — memory proposal is best-effort
  }

  return json({
    package_state: target,
    evidence_entity: evidenceEntityId,
    // Persisting a host claim is not verified business completion. Both an
    // independently verified outcome and canonical evidence must have landed.
    reconciled: closed && target === "COMPLETED",
    verification: {
      state: verification.state,
      expected: verification.expectedCount,
      matched: verification.matchedCount,
      observation_sources: verification.observationSources,
    },
  });
}

/**
 * Reconcile one outcome into Spine:
 *
 *   outcome → execution_evidence entity → update bound work entity
 *
 * CANONICAL AUTHORITY: reconciled Work/evidence state is committed to Neon
 * (Hyperdrive → spine_entities + spine_timeline) FIRST. The D1 rows are
 * EDGE_PROJECTION_WRITE serving copies — best-effort, never the truth.
 * If no canonical pool is bound, this fails closed: no D1-only write that
 * would masquerade as canonical state.
 *
 * The evidence entity is append-only and keyed deterministically by handoff
 * package, so an idempotent retry cannot duplicate it.
 */
async function reconcileIntoSpine(
  env: HostExecutionEnv,
  db: D1Database,
  tenantId: string,
  pkg: { package_id: string; adapter_target?: string; payload_json?: string },
  body: {
    status?: string;
    evidence?: { kind: string; url?: string; details?: Record<string, unknown> }[];
    reconciliation?: { finding?: string; work_status?: string; evidence_label?: string };
  },
  status: string,
  observedAt: string,
  outcomeRef: string,
  now: string,
  verification?: OutcomeVerification
): Promise<string | null> {
  try {
    const payload = safeParseJson(pkg.payload_json) as {
      action?: { kind?: string; target?: string };
      work?: { id?: string } | null;
      resolved_routes?: { capabilityId: string; provider: string }[];
    };
    const workRef = payload?.work?.id || null;
    const host = String(pkg.adapter_target || "").replace(/^host:/, "") || null;
    const evidenceId = `ent_ev_${pkg.package_id.replace(/-/g, "").slice(0, 16)}`;
    const recon = body.reconciliation || {};
    // Verification-aware evidence status: "verified" only when actual state
    // matched the declared expectation; "contradicted" when observation
    // disproves the claim either direction; unverifiable keeps the report's
    // own label — presented as claimed, never as proven.
    const verified = verification?.state === "reconciled";
    const contradicted =
      Boolean(verification) &&
      verification!.state !== "unverifiable" &&
      ((status === "success" && verification!.state !== "reconciled") ||
        (status === "failure" && verification!.state === "reconciled"));
    const evStatus =
      verified && status !== "failure"
        ? "verified"
        : contradicted
          ? "contradicted"
          : status === "success"
            ? "host_reported_success"
            : status === "partial"
              ? "needs_review"
              : "failed";
    const evData = {
      action: payload?.action || null,
      work_id: workRef,
      handoff_id: pkg.package_id,
      host,
      capabilities: (payload?.resolved_routes || []).map((r) => r.capabilityId),
      providers: (payload?.resolved_routes || []).map((r) => r.provider),
      status,
      finding: recon.finding || null,
      evidence: Array.isArray(body.evidence) ? body.evidence.slice(0, 50) : [],
      verification: verification
        ? {
            state: verification.state,
            reconciliation_id: verification.reconciliationId,
            expected: verification.expectedCount,
            matched: verification.matchedCount,
            observation_sources: verification.observationSources,
          }
        : null,
      observed_at: observedAt,
      outcome_ref: outcomeRef,
    };

    // ── Merge read (edge) ────────────────────────────────────────────────
    // The merge is computed from the currently served entity state — the same
    // state the Workbench projection renders. The canonical commit below is
    // authoritative; this read only shapes the next payload.
    const work = workRef
      ? await db
          .prepare(
            `SELECT id, status, data FROM spine_entities
              WHERE tenant_id = ? AND entity_type = 'work' AND (id = ? OR source_id = ?)`
          )
          .bind(tenantId, workRef, workRef)
          .first<{ id: string; status?: string; data?: string }>()
      : null;
    const workData = work ? (safeParseJson(work.data) as Record<string, unknown>) : null;
    const mergedRefs = workData
      ? [...new Set<string>([...((workData.evidence_refs as string[]) || []), evidenceId])]
      : [evidenceId];
    // Verification modulates Work state, never upgrades it: a contradicted
    // claim or partially-matched observation requires attention even when the
    // reporter's finding says otherwise; a verified failure claim still means
    // the work is not done.
    const reporterWorkStatus =
      verification?.state === "reconciled" || verification?.state === "promoted"
        ? recon.work_status
        : undefined;
    const nextStatus =
      contradicted || verification?.state === "partially_reconciled"
        ? "attention_required"
        : reporterWorkStatus ||
          (status === "success"
            ? "in_progress"
            : status === "partial"
              ? "attention_required"
              : "blocked");
    const nextData: Record<string, unknown> | null = workData
      ? {
          ...workData,
          finding: recon.finding ?? workData.finding ?? null,
          evidence_refs: mergedRefs,
          last_execution: {
            handoff_id: pkg.package_id,
            status,
            host,
            observed_at: observedAt,
          },
          last_verification: verification
            ? {
                state: verification.state,
                reconciliation_id: verification.reconciliationId,
                matched: verification.matchedCount,
                expected: verification.expectedCount,
                verified_at: verification.verifiedAt ?? null,
              }
            : null,
          last_reconciled_at: now,
        }
      : null;

    // ── CANONICAL WRITE — Neon via Hyperdrive is the governed authority ──
    // Fails closed: without the pooled canonical binding there is no lawful
    // place for reconciled truth — a D1-only write would masquerade as
    // canonical state, so nothing is written and the failure is visible.
    if (!env.HYPERDRIVE) {
      console.error(
        JSON.stringify({
          level: "error",
          code: "canonical_spine_unbound",
          tenantId,
          packageId: pkg.package_id,
          detail:
            "HYPERDRIVE binding missing — canonical reconciliation cannot commit to Neon; refusing D1-only write",
        })
      );
      return null;
    }
    const writer = createCanonicalSpineWriter(env.HYPERDRIVE);
    const evName =
      recon.evidence_label ||
      `${payload?.action?.kind || "execution"} via ${host || "host"}`;
    await writer({
      canonicalId: evidenceId,
      entityType: "execution_evidence",
      tenantId,
      name: evName,
      status: evStatus,
      payload: evData,
      canonicalFields: { name: evName, status: evStatus, host },
      sourceConnector: "execution",
      sourceRecordId: `evidence:${pkg.package_id}`,
      evidenceRefs: [evidenceId],
      actor: { type: "host_execution", id: pkg.package_id, connector: host },
      correlationId: outcomeRef,
    });
    if (work && nextData) {
      await writer({
        canonicalId: work.id,
        entityType: "work",
        tenantId,
        name:
          (nextData.title as string) || (nextData.name as string) || work.id,
        status: nextStatus,
        payload: nextData,
        canonicalFields: {
          title: nextData.title ?? null,
          status: nextStatus,
          finding: nextData.finding ?? null,
        },
        sourceConnector: "execution",
        sourceRecordId: workRef,
        evidenceRefs: mergedRefs,
        actor: { type: "host_execution", id: pkg.package_id, connector: host },
        correlationId: outcomeRef,
      });
    }

    // ── EDGE SERVING COPY — best-effort, non-fatal ───────────────────────
    // EDGE_PROJECTION_WRITE: D1 spine_entities is the edge read model behind
    // the projection fallback path, never the canonical truth. Failure here
    // does not invalidate the canonical commit above.
    try {
      const exists = await db
        .prepare("SELECT id FROM spine_entities WHERE id = ?")
        .bind(evidenceId)
        .first();
      if (!exists) {
        await db
          .prepare(
            `/* EDGE_PROJECTION_WRITE */
             INSERT INTO spine_entities
               (id, tenant_id, entity_type, name, source, source_id, status, data, metadata, created_at, updated_at)
             VALUES (?, ?, 'execution_evidence', ?, 'execution', ?, ?, ?, '{}', ?, ?)`
          )
          .bind(
            evidenceId,
            tenantId,
            evName,
            `evidence:${pkg.package_id}`,
            evStatus,
            JSON.stringify(evData),
            now,
            now
          )
          .run();
      }
      if (work && nextData) {
        await db
          .prepare(
            `/* EDGE_PROJECTION_WRITE */
             UPDATE spine_entities SET status = ?, data = ?, updated_at = ? WHERE id = ?`
          )
          .bind(nextStatus, JSON.stringify(nextData), now, work.id)
          .run();
      }
    } catch (edgeErr) {
      console.warn(
        JSON.stringify({
          level: "warn",
          code: "edge_projection_write_failed",
          tenantId,
          packageId: pkg.package_id,
          error: edgeErr instanceof Error ? edgeErr.message : String(edgeErr),
        })
      );
    }
    return evidenceId;
  } catch (err) {
    // F5: reconciliation failure is visible, not silent. The caller receives
    // a structured error so the handoff response can reflect that the Spine
    // update did not persist — a successful outcome response is insufficient
    // evidence that the return update landed.
    console.error(
      JSON.stringify({
        level: "error",
        code: "spine_reconciliation_failed",
        tenantId,
        packageId: pkg.package_id,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return null;
  }
}

async function handleState(
  env: HostExecutionEnv,
  actor: HostExecutionActor,
  packageId: string
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "host_execution_unavailable" }, 503);
  const pkg = await db
    .prepare(
      `SELECT package_id, tenant_id, adapter_target, state, payload_json, created_at, updated_at, expires_at
         FROM handoff_packages WHERE package_id = ? AND tenant_id = ?`
    )
    .bind(packageId, actor.tenantId)
    .first<Record<string, unknown>>();
  if (!pkg) return json({ error: "handoff_not_found" }, 404);
  const [history, outcomes] = await Promise.all([
    db
      .prepare(
        "SELECT from_state, to_state, actor, reason, occurred_at FROM handoff_state_log WHERE package_id = ? ORDER BY occurred_at ASC"
      )
      .bind(packageId)
      .all(),
    db
      .prepare(
        "SELECT status, evidence_json, source, occurred_at, verified_at FROM outcome_events WHERE package_id = ? ORDER BY received_at ASC"
      )
      .bind(packageId)
      .all(),
  ]);
  return json({
    package_id: pkg.package_id,
    adapter_target: pkg.adapter_target,
    state: pkg.state,
    payload: safeParseJson(pkg.payload_json),
    created_at: pkg.created_at,
    updated_at: pkg.updated_at,
    expires_at: pkg.expires_at,
    history: history.results || [],
    outcomes: (outcomes.results || []).map((o) => ({
      ...o,
      evidence: safeParseJson(o.evidence_json),
      evidence_json: undefined,
    })),
  });
}

export async function routeHostExecutionRequest(
  request: Request,
  env: HostExecutionEnv,
  actor: HostExecutionActor
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace("/api/v1/handoff", "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (path === "/prepare" && request.method === "POST") {
    return handlePrepare(env, actor, request);
  }
  if (path === "/pending" && request.method === "GET") {
    return handlePending(env, actor);
  }
  if (path === "/outcome" && request.method === "POST") {
    return handleOutcome(env, actor, request);
  }
  const approveMatch = path.match(/^\/([0-9a-f-]{36})\/approve$/);
  if (approveMatch && request.method === "POST") {
    return handleApprove(env, actor, approveMatch[1], request);
  }
  const claimMatch = path.match(/^\/([0-9a-f-]{36})\/claim$/);
  if (claimMatch && request.method === "POST") {
    return handleClaim(env, actor, claimMatch[1]);
  }
  const stateMatch = path.match(/^\/([0-9a-f-]{36})\/state$/);
  if (stateMatch && request.method === "GET") {
    return handleState(env, actor, stateMatch[1]);
  }
  return null;
}
