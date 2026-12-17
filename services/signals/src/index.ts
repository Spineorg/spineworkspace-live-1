/**
 * @spineworkspace/signals — Signal Event Bus with Event Sourcing
 *
 * Standalone, replayable service that implements observe() + replay() pattern.
 * All platform events flow through signals for:
 * - Real-time subscriptions (observe)
 * - Historical replay (replay)
 * - Pattern matching (rules engine)
 * - Event sourcing (auditability)
 */

import { Router, type IRequest } from "itty-router";
import { SignalHandler } from "./handlers";
import { SignalStore } from "./store";
import { ReplayEngine } from "./replay";
import { authorizeSignalRequest, authorizedSubscriberEndpoint } from "./request-authority";
import {
  ACCOUNT_KPI_REQUIREMENTS,
  assembleAccountContext,
  decideSignalWorkAction,
  evaluateKPI,
  isRecordLinkedToAnchor,
  type AccountRelatedRecords,
  type AssembledRecord,
  type ContextDomain,
  type ContextDomainCoverage,
} from "@spineworkspace/spine-schema";

export interface Env {
  SIGNALS_DB: D1Database;
  SIGNAL_QUEUE: Queue<SignalMessage | KpiEvaluationMessage>;
  SIGNALS_ANALYTICS?: AnalyticsEngineDataset;
  PIPELINE: Fetcher;
  SIGNAL_SUBSCRIBER_ENDPOINTS?: string; // Deployment-owned JSON map: service -> exact HTTPS endpoint
  SERVICE_SECRET?: string; // MANDATORY: All canonical signal writes go through Pipeline (Spine Fabric contract)
}

export interface SignalMessage {
  id: string;
  signal_type: string;
  tenant_id: string;
  source_service: string;
  source_id?: string;
  event_name: string;
  event_data: Record<string, any>;
  user_id?: string;
  request_id?: string;
  correlation_id?: string;
  timestamp: number;
  /**
   * G-19: when true (or when `canonical_signal` is supplied), this signal
   * represents a first-class business Signal object and must be persisted as a
   * spine.signal_records row via the Pipeline's SignalCanonicalWriter — not the
   * generic entity_type:"signal" write. Backward compatible: absent → generic.
   */
  canonical?: boolean;
  /**
   * Optional pre-shaped canonical Signal payload (CanonicalSignalRecord). When
   * present it is forwarded to the Pipeline's first-class canonical route.
   */
  canonical_signal?: CanonicalSignalRecordInput;
}

/**
 * Minimal shape of a first-class canonical Signal accepted by the Pipeline's
 * /v1/spine/signal/canonical route. Mirrors the pipeline's CanonicalSignalRecord
 * (only the fields the signals worker forwards). All additive/optional.
 */
export interface CanonicalSignalRecordInput {
  signal_id: string;
  tenant_id?: string;
  workspace_id?: string;
  signal_type: string;
  domain: string;
  entity_type?: string;
  entity_id?: string;
  severity: string;
  priority?: string;
  direction?: string;
  status?: string;
  baseline_value?: number;
  current_value?: number;
  delta?: number;
  delta_percent?: number;
  impact?: Record<string, unknown>;
  affected_entities?: string[];
  evidence?: Array<{ source: string; record_id: string; observed_at: string }>;
  source_kpi_id?: string;
  recommended_work?: Record<string, unknown>;
  source_system?: string;
  source_service?: string;
  source_record_id?: string;
  correlation_id?: string;
  metadata?: Record<string, unknown>;
}

interface KpiEvaluationMessage {
  event_type: "kpi_evaluation_requested";
  eventId: string;
  tenantId: string;
  trigger: string;
  entityRefs: string[];
  correlationId: string;
  occurredAt: string;
}

const router = Router<IRequest, [Env]>();
const handler = new SignalHandler();

type KpiRequirement = (typeof ACCOUNT_KPI_REQUIREMENTS)[number];
type KpiEvalResult = ReturnType<typeof evaluateKPI>;

/**
 * Persist an evaluation outcome through the Pipeline canonical path.
 * - Emitted signal  → condition-keyed upsert (signal_id = dedupe key).
 * - Resolution       → update-only resolve of the SAME dedupe-keyed row.
 * - Gate refusal     → nothing is written; the gate's reason is returned.
 * Shared by the /signals/evaluate route and the queue-driven trigger consumer.
 */

/** Service-binding fetch to Pipeline with the shared service secret attached.
 *  cf-worker is not reliably injected on cross-worker binding fetches in this
 *  estate (observed: 401 internal-only), so internal callers authenticate via
 *  x-service-secret — the gate's sanctioned second factor. */
function pipelineFetch(env: Env, req: Request): Promise<Response> {
  const headers = new Headers(req.headers);
  if (env.SERVICE_SECRET) headers.set("x-service-secret", env.SERVICE_SECRET);
  return env.PIPELINE.fetch(new Request(req, { headers }));
}

async function persistEvaluationResult(
  result: KpiEvalResult,
  requirement: KpiRequirement,
  tenantId: string,
  env: Env
): Promise<{ emitted: boolean; resolved: boolean; error?: string }> {
  if (!result.signal) {
    if (!result.resolution) return { emitted: false, resolved: false };
    const res = await pipelineFetch(
      env,
      new Request("http://pipeline/v1/spine/signal/canonical", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
        body: JSON.stringify({
          mode: "resolve",
          resolve: {
            signal_id: result.resolution.dedupeKey,
            reason: result.resolution.reason,
            resolved_by: "kpi-evaluator",
          },
        }),
      })
    );
    if (!res.ok) {
      console.error("[signals] KPI resolution write failed:", await res.text());
      return { emitted: false, resolved: false, error: "resolution write failed" };
    }
    const body = (await res.json()) as { resolved?: boolean };
    return { emitted: false, resolved: body.resolved === true };
  }

  const s = result.signal;
  const variance = s.variance as { variance?: number; variance_percent?: number } | undefined;
  const canonicalSignal: CanonicalSignalRecordInput = {
    signal_id: s.signalId,
    tenant_id: s.tenantId,
    signal_type: s.status,
    domain: requirement.requiredDomains[0] ?? "unknown",
    entity_type: s.entityRef.split(":")[0],
    entity_id: s.entityRef.split(":")[1],
    severity: s.severity,
    status: s.lifecycle,
    baseline_value: typeof s.priorValue === "number" ? s.priorValue : undefined,
    current_value: typeof s.observedValue === "number" ? s.observedValue : undefined,
    delta: typeof variance?.variance === "number" ? variance.variance : undefined,
    delta_percent:
      typeof variance?.variance_percent === "number" ? variance.variance_percent : undefined,
    evidence: s.evidenceRefs.map((r) => ({
      source: "kpi_evaluation",
      record_id: r,
      observed_at: s.evaluatedAt,
    })),
    source_kpi_id: s.kpiId,
    recommended_work: s.recommendedWork
      ? {
          template_id: s.recommendedWork.templateId,
          objective: s.recommendedWork.objective,
          suggested_owner: s.recommendedWork.suggestedOwner,
          suggested_due_at: s.recommendedWork.suggestedDueAt,
        }
      : undefined,
    source_service: "signals-kpi-evaluator",
    correlation_id: s.dedupeKey,
    metadata: {
      kpi_definition_version: s.kpiDefinitionVersion,
      coverage: s.coverage,
      quality: s.quality,
      confidence: s.confidence,
      explanation: s.explanation,
      source_freshness: s.sourceFreshness,
      dedupe_key: s.dedupeKey,
      valid_until: s.validUntil,
    },
  };

  const canonicalRes = await pipelineFetch(
    env,
    new Request("http://pipeline/v1/spine/signal/canonical", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
      body: JSON.stringify({ signal: canonicalSignal }),
    })
  );

  if (!canonicalRes.ok) {
    console.error("[signals] KPI canonical write failed:", await canonicalRes.text());
    return { emitted: false, resolved: false, error: "canonical write failed" };
  }
  return { emitted: true, resolved: false };
}

/**
 * Related entity types that can supply each context domain's required inputs.
 * Bounded and Account-scoped — assembly queries only these types, and keeps
 * only records proven linked to the Account.
 */
const DOMAIN_RELATED_TYPES: Array<{ domain: ContextDomain; type: string }> = [
  { domain: "commercial", type: "renewal" },
  { domain: "commercial", type: "opportunity" },
  { domain: "support", type: "ticket" },
  { domain: "finance", type: "invoice" },
  { domain: "work", type: "commitment" },
  { domain: "product", type: "ops_metric" },
];

/**
 * Assemble KPI inputs and per-domain coverage for one Account: the canonical
 * account record plus the related records (tickets, invoices, commitments,
 * renewals, usage metrics) that supply each domain's declared inputs.
 *
 * Linkage is proven two ways — link_data rows (a hint layer; link_data has no
 * tenant column so ids are never trusted directly) and explicit account
 * references on the record payload. Every related record is resolved through
 * the tenant-scoped entities read, so a stale or cross-tenant link simply
 * fails to resolve — fail-closed, never a leak.
 *
 * When the account record itself cannot be read, every domain is
 * "unresolved" — fail-closed, never "nothing connected".
 */
async function assembleEntityKpiContext(
  env: Env,
  tenantId: string,
  entityType: string,
  entityId: string
): Promise<{
  found: boolean;
  inputs: Record<string, number | string | undefined>;
  coverage: ContextDomainCoverage[];
  evidenceRefs: string[];
  sourceFreshness: Record<string, string>;
}> {
  const readRes = await pipelineFetch(
    env,
    new Request(
      `http://pipeline/api/v1/pipeline/entities?type=${encodeURIComponent(entityType)}&id=${encodeURIComponent(entityId)}&limit=5`,
      { headers: { "x-tenant-id": tenantId } }
    )
  );

  if (!readRes.ok) {
    const unresolved: ContextDomainCoverage[] = [];
    for (const req of ACCOUNT_KPI_REQUIREMENTS) {
      for (const d of req.requiredDomains) {
        if (!unresolved.some((c) => c.domain === d)) {
          unresolved.push({
            domain: d,
            coverage: "unresolved",
            quality: "unknown",
            metBy: [],
            partiallyMetBy: [],
            implication: "Could not confirm context — canonical entity read failed",
          });
        }
      }
    }
    return {
      found: false,
      inputs: {},
      coverage: unresolved,
      evidenceRefs: [],
      sourceFreshness: {},
    };
  }

  const readBody = (await readRes.json()) as {
    entities?: Array<Record<string, any>>;
  };
  console.log(
    `[signals] entities read ${entityType}:${entityId} status=${readRes.status} count=${readBody.entities?.length ?? 0} ids=${(readBody.entities ?? []).map((e) => e.id).join(",")}`
  );
  const record =
    (readBody.entities ?? []).find(
      (e) => e.id === entityId || e.entity_id === entityId || e.canonical_id === entityId
    ) ?? readBody.entities?.[0];

  if (!record) {
    return assembleAccountContext({ account: null });
  }

  // Account linkage hints — link rows name related ids but carry no tenant
  // scope, so they only *select* candidate ids; every candidate is still
  // fetched through the tenant-scoped entities read below.
  const linkIds = await readAccountLinkHints(env, tenantId, entityId, record);

  const related: AccountRelatedRecords = {};
  const failedDomains = new Set<ContextDomain>();
  const relatedFetches = await Promise.all(
    DOMAIN_RELATED_TYPES.map(async ({ domain, type }) => {
      const rows = await fetchTenantEntities(env, tenantId, type);
      return { domain, type, rows };
    })
  );
  for (const { domain, type, rows } of relatedFetches) {
    if (rows === null) {
      failedDomains.add(domain);
      continue;
    }
    const linked = rows.filter((r) => isAccountLinked(r, entityId, record, linkIds));
    switch (type) {
      case "renewal":
        related.renewals = [...(related.renewals ?? []), ...linked];
        break;
      case "opportunity":
        related.opportunities = [...(related.opportunities ?? []), ...linked];
        break;
      case "ticket":
        related.tickets = [...(related.tickets ?? []), ...linked];
        break;
      case "invoice":
        related.invoices = [...(related.invoices ?? []), ...linked];
        break;
      case "commitment":
        related.commitments = [...(related.commitments ?? []), ...linked];
        break;
      case "ops_metric":
        related.usageMetrics = [...(related.usageMetrics ?? []), ...linked];
        break;
    }
  }

  return assembleAccountContext({
    account: record as AssembledRecord,
    related,
    failedDomains: [...failedDomains],
  });
}

/** Tenant-scoped entity list read; null means the read failed. */
async function fetchTenantEntities(
  env: Env,
  tenantId: string,
  type: string
): Promise<AssembledRecord[] | null> {
  try {
    const res = await pipelineFetch(
      env,
      new Request(
        `http://pipeline/api/v1/pipeline/entities?type=${encodeURIComponent(type)}&limit=50`,
        { headers: { "x-tenant-id": tenantId } }
      )
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { entities?: AssembledRecord[] };
    return body.entities ?? [];
  } catch {
    return null;
  }
}

/**
 * Account linkage candidates from two lanes:
 *
 *   verified — spine_relationships via /api/v1/pipeline/relationships:
 *   tenant-scoped, normalized-written, temporally bounded. These are the
 *   canonical associations.
 *
 *   hint — link_data via /api/v1/pipeline/links: a legacy candidate layer.
 *   Rows carry tenant scope after migration 0015, but ids are still used
 *   solely to select candidates; every candidate is re-read through the
 *   tenant-scoped entity fetch. Invalidated links never nominate.
 *
 * Either lane only *selects* candidates — the tenant-scoped entity read and
 * payload account references decide association.
 */
async function readAccountLinkHints(
  env: Env,
  tenantId: string,
  entityId: string,
  accountRecord: Record<string, any>
): Promise<Set<string>> {
  const ids = new Set<string>();
  const anchors = [entityId, accountRecord.id, accountRecord.canonical_id]
    .map(String)
    .filter(Boolean);

  // Verified lane — canonical relationships for each anchor.
  try {
    await Promise.all(
      anchors.map(async (anchor) => {
        const res = await pipelineFetch(
          env,
          new Request(
            `http://pipeline/api/v1/pipeline/relationships?entity_id=${encodeURIComponent(anchor)}&limit=100`,
            { headers: { "x-tenant-id": tenantId } }
          )
        );
        if (!res.ok) return;
        const body = (await res.json()) as {
          data?: Array<{ from_canonical_id?: string; to_canonical_id?: string }>;
        };
        for (const rel of body.data ?? []) {
          if (rel.from_canonical_id) ids.add(String(rel.from_canonical_id));
          if (rel.to_canonical_id) ids.add(String(rel.to_canonical_id));
        }
      })
    );
  } catch {
    // Canonical lane failure is non-fatal — the hint lane still applies.
  }

  // Hint lane — legacy link_data (tenant-scoped since migration 0015).
  try {
    await Promise.all(
      anchors.flatMap((anchor) =>
        ["source_id", "target_id"].map(async (param) => {
          const res = await pipelineFetch(
            env,
            new Request(
              `http://pipeline/api/v1/pipeline/links?${param}=${encodeURIComponent(anchor)}&limit=50`,
              { headers: { "x-tenant-id": tenantId } }
            )
          );
          if (!res.ok) return;
          const body = (await res.json()) as {
            data?: Array<{
              source_id?: string;
              target_id?: string;
              verification_status?: string;
            }>;
          };
          for (const link of body.data ?? []) {
            // Invalidated links are known-wrong — they must not even
            // nominate a candidate. Verified/inferred/pending links may hint;
            // the tenant-scoped entity read remains the authority either way.
            if (link.verification_status === "invalidated") continue;
            if (link.source_id) ids.add(String(link.source_id));
            if (link.target_id) ids.add(String(link.target_id));
          }
        })
      )
    );
  } catch {
    // Hint layer failure is non-fatal — payload field matching still applies.
  }
  return ids;
}

/**
 * Whether a related record belongs to this Account — delegates to the
 * canonical linkage predicate. True when a (tenant-scoped) link hint names
 * the record, or the record's own payload references the account by id,
 * canonical id, or name. Anything else is not the account's — related
 * records are never associated by type alone.
 */
function isAccountLinked(
  rec: AssembledRecord,
  entityId: string,
  accountRecord: Record<string, any>,
  linkIds: Set<string>
): boolean {
  const anchors = new Set(
    [entityId, accountRecord.id, accountRecord.canonical_id, accountRecord.name]
      .map((v) => String(v ?? "").toLowerCase())
      .filter(Boolean)
  );
  return isRecordLinkedToAnchor(rec, anchors, linkIds);
}

// ─────────────────────────────────────────────────────────────────────────────
// Signal → Work policy consumer (canonical path only)
// ─────────────────────────────────────────────────────────────────────────────

const SEVERITY_RANK: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };

interface SignalChainLink {
  signal_id: string;
  work_id: string | null;
  chain_state: string;
  signal_severity?: string;
  signal_status?: string;
  work_status?: string;
  work_priority?: string;
  work_owner_id?: string;
}

/**
 * Read the tenant-scoped KPI → Signal → Work chain state for a signal BEFORE
 * the current evaluation is persisted — the prior link is how we honestly
 * know whether linked Work exists and what the signal looked like last time.
 * A failed read returns null, which the caller treats as "cannot confirm
 * prior link" — it never fabricates one.
 */
async function readSignalChain(
  env: Env,
  tenantId: string,
  signalId: string
): Promise<SignalChainLink | null> {
  try {
    const res = await pipelineFetch(
      env,
      new Request(
        `http://pipeline/v1/spine/signal/chain?signal_id=${encodeURIComponent(signalId)}`,
        { headers: { "x-tenant-id": tenantId } }
      )
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { links?: SignalChainLink[] };
    return body.links?.[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Apply the deterministic signal → Work policy for one evaluation outcome.
 * All Work writes go through the Pipeline's /v1/spine/work canonical route
 * with a deterministic work_id (one Work per signal + template scope), so
 * re-evaluation updates rather than duplicates. Work status is never
 * collapsed into signal status: review_closure and flag_basis_refresh only
 * annotate — a human closes Work.
 */
async function applySignalWorkPolicy(
  env: Env,
  tenantId: string,
  entityRef: string,
  requirement: KpiRequirement,
  result: KpiEvalResult,
  priorLink: SignalChainLink | null
): Promise<{ action: string; workId?: string; reason?: string }> {
  const s = result.signal;
  const signalId = s?.signalId ?? result.resolution?.dedupeKey;
  if (!signalId) return { action: "none" };

  const hasActiveWorkLink = !!priorLink?.work_id && priorLink.chain_state !== "verified";

  // Derive the honest transition from the pre-write chain state.
  let transition: "new" | "escalated" | "de_escalated" | "resolved" | "unchanged" = "unchanged";
  if (result.resolution) {
    transition = "resolved";
  } else if (!priorLink) {
    transition = "new";
  } else if (s) {
    const prev = SEVERITY_RANK[priorLink.signal_severity ?? "low"] ?? 0;
    const cur = SEVERITY_RANK[s.severity] ?? 0;
    transition = cur > prev ? "escalated" : cur < prev ? "de_escalated" : "unchanged";
  }

  const decision = decideSignalWorkAction({
    signalStatus: s?.status ?? "unknown",
    severity: s?.severity ?? "low",
    lifecycle: (result.resolution ? "resolved" : (s?.lifecycle ?? "active")) as any,
    transition,
    hasActiveWorkLink,
  });

  if (decision.action === "none") return { action: "none", reason: decision.reason };

  const templateId = requirement.signalPolicy.recommendedWorkTemplate ?? "signal_response";
  const workId = priorLink?.work_id ?? `signal-work:${tenantId}:${signalId}:${templateId}`;
  const rec = s?.recommendedWork;

  const statusForAction =
    decision.action === "create_work"
      ? "active"
      : decision.action === "propose_work"
        ? "proposed"
        : (priorLink?.work_status ?? "active"); // update actions preserve human state

  const nextAction =
    decision.action === "review_closure"
      ? "Condition resolved by current evidence — review for closure"
      : decision.action === "flag_basis_refresh"
        ? "Evidence basis is stale or unavailable — refresh required"
        : (rec?.objective ?? requirement.name);

  const workRes = await pipelineFetch(
    env,
    new Request("http://pipeline/v1/spine/work", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
      body: JSON.stringify({
        source_signal_id: signalId,
        work: {
          work_id: workId,
          tenant_id: tenantId,
          work_type: templateId,
          title: rec?.objective ?? `${requirement.name} — ${entityRef}`,
          objective: rec?.objective ?? requirement.name,
          status: statusForAction,
          priority: decision.suggestedPriority ?? priorLink?.work_priority ?? "medium",
          owner_id: priorLink?.work_owner_id ?? rec?.suggestedOwner ?? "unassigned",
          initiator: "signals-kpi-evaluator",
          current_holder: priorLink?.work_owner_id ?? rec?.suggestedOwner ?? "unassigned",
          related_entity_ids: [entityRef.split(":")[1] ?? entityRef],
          related_kpi_ids: [requirement.kpiId],
          evidence_refs: s?.evidenceRefs ?? [],
          next_action: nextAction,
          due_at: rec?.suggestedDueAt,
          metadata: {
            signal_id: signalId,
            dedupe_key: s?.dedupeKey ?? result.resolution?.dedupeKey,
            signal_evaluated_at: s?.evaluatedAt,
            policy_action: decision.action,
            policy_reason: decision.reason,
            notify_owner: decision.notifyOwner === true,
          },
        },
      }),
    })
  );

  if (!workRes.ok) {
    console.error("[signals] Signal→Work write failed:", await workRes.text());
    return { action: decision.action, workId, reason: "work write failed" };
  }
  return { action: decision.action, workId, reason: decision.reason };
}

// POST /signals/evaluate — deterministic KPI evaluation → canonical signal
// Runs the declarative KPIRequirement against caller-assembled Business
// Context (inputs + per-domain coverage/quality). The gate decides whether a
// signal may exist at all; an emitted signal goes through the Pipeline's
// canonical route. Re-evaluation dedupes on tenant+entity+kpi+version.
router.post("/signals/evaluate", async (request, env) => {
  try {
    const body = (await request.json()) as {
      tenantId: string;
      entityRef: string;
      kpiId: string;
      inputs: Record<string, number | string | undefined>;
      priorValue?: number;
      coverage: ContextDomainCoverage[];
      evidenceRefs?: string[];
      sourceFreshness?: Record<string, string>;
      kpiDefinitionVersion?: string;
    };

    if (!body.tenantId || !body.entityRef || !body.kpiId) {
      return new Response("Missing tenantId, entityRef, or kpiId", { status: 400 });
    }

    const requirement = ACCOUNT_KPI_REQUIREMENTS.find((r) => r.kpiId === body.kpiId);
    if (!requirement) {
      return new Response(`Unknown KPI requirement: ${body.kpiId}`, { status: 404 });
    }

    const result = evaluateKPI({
      requirement,
      tenantId: body.tenantId,
      entityRef: body.entityRef,
      input: {
        inputs: body.inputs || {},
        priorValue: body.priorValue,
        coverage: body.coverage || [],
        evidenceRefs: body.evidenceRefs,
        sourceFreshness: body.sourceFreshness,
      },
      kpiDefinitionVersion: body.kpiDefinitionVersion,
    });

    const dedupeKey = result.signal?.signalId ?? result.resolution?.dedupeKey;
    const priorLink = dedupeKey ? await readSignalChain(env, body.tenantId, dedupeKey) : null;

    const persisted = await persistEvaluationResult(result, requirement, body.tenantId, env);
    if (persisted.error) {
      return new Response("Failed to write signal outcome to Spine", { status: 500 });
    }

    let workDecision: { action: string; workId?: string; reason?: string } | undefined;
    if (persisted.emitted || persisted.resolved || result.resolution) {
      workDecision = await applySignalWorkPolicy(
        env,
        body.tenantId,
        body.entityRef,
        requirement,
        result,
        priorLink
      );
    }

    return new Response(
      JSON.stringify({
        emitted: persisted.emitted,
        resolved: persisted.resolved,
        work: workDecision,
        signal: result.signal,
        gate: result.gate,
        kpiStatus: result.kpiStatus,
        confidence: result.confidence,
        missingRequiredInputs: result.missingRequiredInputs,
      }),
      {
        status: persisted.emitted ? 201 : 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("[signals] Evaluate error:", err);
    return new Response("Failed to evaluate KPI", { status: 500 });
  }
});

function completeSignalEnvelope(
  input: Partial<SignalMessage>
): { ok: true; signal: SignalMessage } | { ok: false; error: string } {
  const eventData = input.event_data;
  if (
    !input.signal_type ||
    !input.tenant_id ||
    !input.event_name ||
    !input.source_service ||
    !eventData ||
    typeof eventData !== "object" ||
    Array.isArray(eventData)
  ) {
    return { ok: false, error: "Missing required signal fields" };
  }
  return {
    ok: true,
    signal: {
      ...input,
      id: input.id && input.id.length > 0 ? input.id : crypto.randomUUID(),
      signal_type: input.signal_type,
      tenant_id: input.tenant_id,
      source_service: input.source_service,
      event_name: input.event_name,
      event_data: eventData,
      timestamp: input.timestamp || Date.now(),
    },
  };
}

// POST /signals — Emit a new signal
// MANDATORY: All canonical signal writes go through Pipeline (Spine Fabric contract)
router.post("/signals", async (request, env) => {
  try {
    const incoming = (await request.json()) as Partial<SignalMessage>;
    const accepted = completeSignalEnvelope(incoming);
    if (!accepted.ok) return new Response(accepted.error, { status: 400 });
    const signal = accepted.signal;

    // ── FIRST-CLASS CANONICAL SIGNAL PATH (G-19) ──
    // When the caller flags this as a canonical business Signal (or supplies a
    // shaped canonical_signal), persist it as a first-class spine.signal_records
    // row through the Pipeline's SignalCanonicalWriter. Still routes through
    // PIPELINE — the "all canonical writes go through Pipeline" contract holds.
    const isCanonical = signal.canonical === true || !!signal.canonical_signal;
    if (isCanonical) {
      const canonicalSignal: CanonicalSignalRecordInput = signal.canonical_signal ?? {
        signal_id: signal.id,
        tenant_id: signal.tenant_id,
        signal_type: signal.signal_type,
        // event_data may carry canonical fields; fall back to sensible defaults.
        domain: String(signal.event_data?.domain ?? signal.source_service ?? "unknown"),
        entity_type: signal.event_data?.entity_type,
        entity_id: signal.event_data?.entity_id,
        severity: String(signal.event_data?.severity ?? "medium"),
        priority: signal.event_data?.priority,
        direction: signal.event_data?.direction,
        baseline_value: signal.event_data?.baseline_value,
        current_value: signal.event_data?.current_value,
        delta: signal.event_data?.delta,
        delta_percent: signal.event_data?.delta_percent,
        impact: signal.event_data?.impact,
        source_kpi_id: signal.event_data?.source_kpi_id,
        recommended_work: signal.event_data?.recommended_work,
        source_service: signal.source_service,
        source_record_id: signal.source_id,
        correlation_id: signal.correlation_id,
      };
      // Enforce tenant on the payload from the authoritative message field.
      canonicalSignal.tenant_id = signal.tenant_id;

      const canonicalRes = await pipelineFetch(
        env,
        new Request("http://pipeline/v1/spine/signal/canonical", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": signal.tenant_id,
          },
          body: JSON.stringify({ signal: canonicalSignal }),
        })
      );

      if (!canonicalRes.ok) {
        const err = await canonicalRes.text();
        console.error("[signals] Canonical Pipeline write failed:", err);
        return new Response("Failed to write canonical signal to Spine", { status: 500 });
      }

      await env.SIGNAL_QUEUE.send(signal);

      env.SIGNALS_ANALYTICS?.writeDataPoint({
        indexes: [signal.tenant_id, signal.signal_type],
        blobs: [signal.source_service || "unknown"],
        doubles: [1],
      });

      return new Response(JSON.stringify({ success: true, id: signal.id, canonical: true }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    // MANDATORY: Route through Pipeline for canonical Spine write
    const pipelineRes = await pipelineFetch(
      env,
      new Request("http://pipeline/v1/spine/signal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": signal.tenant_id,
        },
        body: JSON.stringify({
          tenant_id: signal.tenant_id,
          entities: [
            {
              entity_type: "signal",
              name: `${signal.signal_type}:${signal.event_name}`,
              source: signal.source_service,
              source_id: signal.source_id,
              data: {
                signal_id: signal.id,
                signal_type: signal.signal_type,
                event_name: signal.event_name,
                event_data: signal.event_data,
                user_id: signal.user_id,
                request_id: signal.request_id,
                correlation_id: signal.correlation_id,
              },
            },
          ],
        }),
      })
    );

    if (!pipelineRes.ok) {
      const err = await pipelineRes.text();
      console.error("[signals] Pipeline write failed:", err);
      return new Response("Failed to write signal to Spine", { status: 500 });
    }

    // Queue for subscriber delivery (operational transport, not canonical truth)
    await env.SIGNAL_QUEUE.send(signal);

    // Track in analytics
    env.SIGNALS_ANALYTICS?.writeDataPoint({
      indexes: [signal.tenant_id, signal.signal_type],
      blobs: [signal.source_service || "unknown"],
      doubles: [1],
    });

    return new Response(JSON.stringify({ success: true, id: signal.id }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] Emit error:", err);
    return new Response("Failed to emit signal", { status: 500 });
  }
});

// GET /signals/list — List signals with filters
// (registered before /signals/:id so "list" isn't captured as an id)
router.get("/signals/list", async (request, env) => {
  try {
    const url = new URL(request.url);
    const tenantId = request.headers.get("x-tenant-id");
    const signalType = url.searchParams.get("signal_type") ?? undefined;
    const limit = parseInt(url.searchParams.get("limit") || "100");
    const offset = parseInt(url.searchParams.get("offset") || "0");

    if (!tenantId) {
      return new Response("tenant_id required", { status: 400 });
    }

    const store = new SignalStore(env.SIGNALS_DB);
    const signals = await store.list({
      tenantId,
      signalType,
      limit,
      offset,
    });

    return new Response(JSON.stringify(signals), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] List error:", err);
    return new Response("Failed to list signals", { status: 500 });
  }
});

// GET /signals/:id — Get signal by ID
router.get("/signals/:id", async (request, env) => {
  try {
    const { id } = request.params;
    const store = new SignalStore(env.SIGNALS_DB);
    const signal = await store.get(id, request.headers.get("x-tenant-id")!);

    if (!signal) {
      return new Response("Signal not found", { status: 404 });
    }

    return new Response(JSON.stringify(signal), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] Get error:", err);
    return new Response("Failed to get signal", { status: 500 });
  }
});

// POST /signals/subscribe — Subscribe to signals
router.post("/signals/subscribe", async (request, env) => {
  try {
    const subscription = (await request.json()) as {
      tenant_id: string;
      service: string;
      signal_type: string;
      handler_url: string;
      filter?: Record<string, any>;
    };

    const store = new SignalStore(env.SIGNALS_DB);
    if (!authorizedSubscriberEndpoint(subscription.service, subscription.handler_url, env.SIGNAL_SUBSCRIBER_ENDPOINTS)) {
      return Response.json({ error: "subscriber_endpoint_not_authorized" }, { status: 403 });
    }
    const sub = await store.subscribe(subscription);

    return new Response(JSON.stringify(sub), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] Subscribe error:", err);
    return new Response("Failed to subscribe", { status: 500 });
  }
});

// POST /signals/replay — Replay historical signals
router.post("/signals/replay", async (request, env) => {
  try {
    const params = (await request.json()) as {
      tenant_id: string;
      signal_type?: string;
      start_time?: number;
      end_time?: number;
      filter?: Record<string, any>;
    };

    const replay = new ReplayEngine(env.SIGNALS_DB, env.SIGNAL_QUEUE);
    const batch = await replay.createBatch(params);

    return new Response(JSON.stringify(batch), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] Replay error:", err);
    return new Response("Failed to create replay batch", { status: 500 });
  }
});

// GET /signals/replay/:id — Get replay batch status
router.get("/signals/replay/:id", async (request, env) => {
  try {
    const { id } = request.params;
    const replay = new ReplayEngine(env.SIGNALS_DB, env.SIGNAL_QUEUE);
    const batch = await replay.getStatus(id, request.headers.get("x-tenant-id")!);

    if (!batch) {
      return new Response("Replay batch not found", { status: 404 });
    }

    return new Response(JSON.stringify(batch), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[signals] Get replay error:", err);
    return new Response("Failed to get replay status", { status: 500 });
  }
});

// Health check
router.get("/health", () => {
  return new Response(JSON.stringify({ status: "ok" }), {
    headers: { "Content-Type": "application/json" },
  });
});

// Queue handler for processing subscriptions
export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext) {
    const denied = await authorizeSignalRequest(request, env.SERVICE_SECRET);
    if (denied) return denied;
    return (await router.fetch(request, env)) ?? new Response("Not found", { status: 404 });
  },

  async queue(batch: MessageBatch<SignalMessage>, env: Env, _ctx: ExecutionContext) {
    for (const message of batch.messages) {
      try {
        const body = message.body as SignalMessage & {
          event_type?: string;
          tenantId?: string;
          trigger?: string;
          entityRefs?: string[];
        };

        // KPI evaluation trigger — emitted by the Pipeline after a canonical
        // write. Bounded: only the account-anchored KPI requirements are
        // evaluated for the changed entity; coverage/quality are assembled
        // from the canonical record itself and the gate decides honestly.
        if (body.event_type === "kpi_evaluation_requested") {
          const tenantId = body.tenantId ?? body.tenant_id;
          for (const entityRef of body.entityRefs ?? []) {
            const [entityType, entityId] = entityRef.split(":");
            // First slice: Account-anchored KPIs only — other entity types
            // honestly report no applicable requirement rather than guessing.
            if (!entityType || entityType.toLowerCase() !== "account" || !entityId || !tenantId) {
              continue;
            }
            const ctx = await assembleEntityKpiContext(env, tenantId, entityType, entityId);
            for (const requirement of ACCOUNT_KPI_REQUIREMENTS) {
              const result = evaluateKPI({
                requirement,
                tenantId,
                entityRef,
                input: {
                  inputs: ctx.inputs,
                  coverage: ctx.coverage,
                  evidenceRefs: ctx.evidenceRefs,
                  sourceFreshness: ctx.sourceFreshness,
                },
              });
              // Read the chain BEFORE persisting — the prior link is the only
              // honest way to know whether linked Work exists or the signal
              // escalated. A failed read yields "cannot confirm", never a guess.
              const dedupeKey = result.signal?.signalId ?? result.resolution?.dedupeKey;
              const priorLink = dedupeKey ? await readSignalChain(env, tenantId, dedupeKey) : null;
              const persisted = await persistEvaluationResult(result, requirement, tenantId, env);
              if (persisted.error) throw new Error(persisted.error);
              if (persisted.emitted || persisted.resolved || result.resolution) {
                const applied = await applySignalWorkPolicy(
                  env,
                  tenantId,
                  entityRef,
                  requirement,
                  result,
                  priorLink
                );
                if (applied.reason === "work write failed") throw new Error(applied.reason);
              }
              console.log(
                `[signals] kpi_eval ${tenantId} ${entityRef} ${requirement.kpiId}: ` +
                  `emitted=${persisted.emitted} resolved=${persisted.resolved}` +
                  `${persisted.error ? ` error=${persisted.error}` : ""}` +
                  `${result.signal ? ` signal=${result.signal.signalId}` : ""}` +
                  `${result.resolution ? ` resolution=${result.resolution.dedupeKey}` : ""}` +
                  `${result.gate?.reason ? ` gate="${result.gate.reason}"` : ""}`
              );
            }
          }
          message.ack();
          continue;
        }

        if (body.event_type === "goal_remeasurement_requested") {
          const tenantId = body.tenantId ?? body.tenant_id;
          if (!tenantId) throw new Error("Goal remeasurement requires tenant authority");
          if (tenantId) {
            try {
              const res = await pipelineFetch(
                env,
                new Request("http://pipeline/v1/spine/goals/remeasure", {
                  method: "POST",
                  headers: {
                    "content-type": "application/json",
                    "x-tenant-id": tenantId,
                  },
                  body: JSON.stringify({
                    tenantId,
                    accountId: (body as { accountId?: string }).accountId,
                    account_id: (body as { account_id?: string }).account_id,
                    goal_id: (body as { goal_id?: string }).goal_id,
                    metric_id: (body as { metric_id?: string }).metric_id,
                    reason: (body as { reason?: string }).reason ?? "reconciliation",
                  }),
                })
              );
              if (!res.ok) {
                throw new Error(`Goal remeasurement rejected (${res.status})`);
              }
            } catch (err) {
              throw err;
            }
          }
          message.ack();
          continue;
        }

        await handler.processSignal(message.body, env);
        message.ack();
      } catch (err) {
        console.error("[signals] Queue handler error:", err);
        message.retry({ delaySeconds: 60 });
      }
    }
  },

  /**
   * freshness_check producer (bounded trigger #2).
   *
   * Enumerates (tenant, entity) pairs holding non-terminal canonical signals
   * via the Pipeline's internal /v1/spine/signal/due route and re-requests
   * KPI evaluation for each — so evidence that has since expired or been
   * superseded degrades the condition honestly (stale quality → expired
   * lifecycle) instead of persisting silently. One bounded message per
   * entity; the queue consumer does the actual assembly/evaluation.
   */
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        try {
          const res = await pipelineFetch(env, new Request("http://pipeline/v1/spine/signal/due"));
          if (!res.ok) {
            console.warn("[signals] freshness_check due-read failed:", res.status);
            return;
          }
          const body = (await res.json()) as {
            due?: Array<{ tenant_id: string; entity_id: string; entity_type?: string }>;
          };
          const now = new Date().toISOString();
          for (const row of body.due ?? []) {
            if (!row.tenant_id || !row.entity_id) continue;
            await env.SIGNAL_QUEUE.send({
              event_type: "kpi_evaluation_requested",
              eventId: crypto.randomUUID(),
              tenantId: row.tenant_id,
              trigger: "freshness_check",
              entityRefs: [`${row.entity_type ?? "account"}:${row.entity_id}`],
              correlationId: `freshness:${row.tenant_id}:${row.entity_id}:${now}`,
              occurredAt: now,
            });
          }
        } catch (err) {
          console.error("[signals] freshness_check scheduled run failed:", err);
        }
      })()
    );
  },
};
