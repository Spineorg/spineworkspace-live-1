/**
 * Twin Proposal — the thin contextual-proposer seam.
 *
 * Twin observes the Work + connected estate + available capabilities and
 * returns a bounded, executable proposal. It does NOT execute: the human
 * (or auto_read policy) confirms through the existing governed seam
 * POST /api/v1/handoff/prepare — this endpoint only constructs exactly the
 * body that seam accepts.
 *
 * Proposals are Spine-derived: the Work entity carries the intent
 * (objective, finding, providers, optional explicit proposed_action), the
 * activated manifest carries which capabilities are truly executable, and
 * the last execution carries continuity. Nothing is invented client-side.
 */

import {
  getActivatedWorkbenchRuntimeEvidence,
  workbenchCapabilitySurface,
} from "./workbench-capabilities";
import { resolveGatewayCapability } from "./canonical-resolution";
import { safeParseJson } from "@spineworkspace/types";

export interface TwinProposalActor {
  tenantId: string;
  userId: string;
  role: string;
}

export interface TwinProposalEnv {
  DB?: D1Database;
  /**
   * Context Assembly for the Work (Gateway context:fetch → ActiveContextBundle).
   * Injected by the Gateway with the caller's One Access identity; absent or
   * failing assembly degrades to Spine edge evidence, never to invention.
   */
  assembleWorkContext?: (workId: string) => Promise<unknown | null>;
}

const READ_CAPABILITY = /(?:^|[._])(read|get|list|inspect|discover|query|search|describe)(?:[._]|$)/i;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface ProposalAction {
  kind: string;
  target: string;
  params: Record<string, unknown>;
  capabilities: string[];
}

/**
 * Only an explicit action authored on the Work overrides assembled evidence.
 * Provider names and title keywords describe context, not an action contract.
 */
function authoredAction(data: Record<string, unknown>): ProposalAction | null {
  const explicit = data.proposed_action as
    | { kind?: string; target?: string; params?: Record<string, unknown>; capabilities?: string[] }
    | undefined;
  if (!explicit?.kind || !explicit?.target) return null;
  return {
    kind: String(explicit.kind),
    target: String(explicit.target),
    params: (explicit.params as Record<string, unknown>) || {},
    capabilities: (explicit.capabilities || []).map(String),
  };
}

// ─── Evidence-grounded proposal (Observe → Orient → Propose) ─────────────────

export interface TwinEvidenceItem {
  id: string;
  sourceRef: string;
  summary?: string;
  freshness?: string;
  authority?: string;
}

export interface TwinWorkContext {
  /** Which planes contributed (context_fetch bundle, Spine edge projection). */
  sources: Array<"context_fetch" | "spine_edge">;
  contextId: string | null;
  evidence: TwinEvidenceItem[];
  entities: Array<{ id: string; type?: string }>;
  kpis: Array<{ id: string; label: string; currentValue?: number; targetValue?: number; healthScore?: number }>;
  signals: Array<{ id: string; summary?: string }>;
  /** Effective capabilities reported by Context Assembly for this principal. */
  capabilities: Array<{ capabilityId: string; allowed: boolean; requiresApproval: boolean; reason?: string }>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function emptyTwinWorkContext(): TwinWorkContext {
  return { sources: [], contextId: null, evidence: [], entities: [], kpis: [], signals: [], capabilities: [] };
}

/** Normalize an ActiveContextBundle (context:fetch) into Twin's evidence model. */
export function contextFromBundle(bundle: unknown): TwinWorkContext {
  const ctx = emptyTwinWorkContext();
  const b = asRecord(bundle);
  if (!b) return ctx;
  ctx.sources.push("context_fetch");
  ctx.contextId = str(b.contextId) ?? null;
  for (const raw of asArray(asRecord(b.evidence)?.items)) {
    const item = asRecord(raw);
    const id = str(item?.evidenceId);
    if (!item || !id || item.redacted === true) continue;
    ctx.evidence.push({
      id,
      sourceRef: str(item.sourceRef) ?? id,
      summary: str(item.summary),
      freshness: str(item.freshness),
      authority: str(item.authority),
    });
  }
  const entityContext = asRecord(b.entityContext);
  for (const raw of asArray(entityContext?.resolvedRelatedEntities)) {
    const entity = asRecord(raw);
    const id = str(entity?.canonicalId);
    if (id) ctx.entities.push({ id, type: str(entity?.canonicalType) });
  }
  for (const raw of asArray(entityContext?.evidence)) {
    const item = asRecord(raw);
    const ref = str(item?.sourceRef);
    if (ref) ctx.evidence.push({ id: `entity-evidence:${ref}`, sourceRef: ref, summary: str(item?.summary) });
  }
  for (const id of asArray(asRecord(asRecord(b.workRoot)?.neighborhood)?.entityIds)) {
    if (typeof id === "string") ctx.entities.push({ id });
  }
  for (const raw of asArray(asRecord(b.businessContext)?.kpis)) {
    const kpi = asRecord(raw);
    const label = str(kpi?.label) ?? str(kpi?.dimension);
    if (!kpi || !label) continue;
    ctx.kpis.push({
      id: str(kpi.dimension) ?? label,
      label,
      currentValue: num(kpi.currentValue),
      targetValue: num(kpi.targetValue),
      healthScore: num(kpi.healthScore),
    });
  }
  for (const raw of asArray(b.capabilities)) {
    const cap = asRecord(raw);
    const capabilityId = str(cap?.capabilityId);
    if (!cap || !capabilityId) continue;
    ctx.capabilities.push({
      capabilityId,
      allowed: cap.allowed === true,
      requiresApproval: cap.requiresApproval !== false,
      reason: str(cap.reason),
    });
  }
  return ctx;
}

/** Evidence already on the Spine edge plane for this Work (D1 projection). */
export async function loadEdgeWorkContext(
  db: D1Database,
  tenantId: string,
  work: { id: string; data: Record<string, unknown> }
): Promise<TwinWorkContext> {
  const ctx = emptyTwinWorkContext();
  ctx.sources.push("spine_edge");
  const data = work.data;
  const finding = str(data.finding);
  if (finding) ctx.evidence.push({ id: `work-finding:${work.id}`, sourceRef: `spine://work/${work.id}#finding`, summary: finding, authority: "canonical" });
  try {
    const links = await db
      .prepare(
        `SELECT source_link_id, source_type, source_ref, preview_text, display_label
           FROM source_links WHERE tenant_id = ? AND entity_spine_id = ?
          ORDER BY created_at DESC LIMIT 20`
      )
      .bind(tenantId, work.id)
      .all<{ source_link_id: string; source_type?: string; source_ref?: string; preview_text?: string; display_label?: string }>();
    for (const row of links.results ?? []) {
      ctx.evidence.push({
        id: row.source_link_id,
        sourceRef: row.source_ref || row.source_link_id,
        summary: row.preview_text || row.display_label || undefined,
        authority: row.source_type === "manual_note" ? "user_asserted" : undefined,
      });
    }
  } catch {
    // source_links absent on this plane — no evidence, not an error.
  }
  try {
    const published = await db
      .prepare(
        `SELECT canonical_id, entity_type, name, payload, source_connector
           FROM spine_entities
          WHERE tenant_id = ? AND valid_until IS NULL
          ORDER BY updated_at DESC LIMIT 40`
      )
      .bind(tenantId)
      .all<{
        canonical_id?: string;
        entity_type?: string;
        name?: string;
        payload?: string;
        source_connector?: string;
      }>();
    for (const row of published.results ?? []) {
      const id = row.canonical_id?.trim();
      if (!id) continue;
      let summary = row.name?.trim() || "";
      if (row.payload) {
        try {
          const parsed = JSON.parse(row.payload) as {
            subject?: string;
            title?: string;
            preview?: string;
            summary?: string;
            description?: string;
            name?: string;
          };
          summary =
            parsed.summary ||
            parsed.subject ||
            parsed.title ||
            parsed.preview ||
            parsed.description ||
            parsed.name ||
            summary;
        } catch {
          // payload is not the tool body — the name is still evidence
        }
      }
      if (!summary) continue;
      const entityType = (row.entity_type || "entity").toLowerCase();
      ctx.evidence.push({
        id: `fabric:${id}`,
        sourceRef: `spine://entity/${entityType}/${id}`,
        summary,
        authority: "canonical",
      });
    }
  } catch {
    // Fabric rows are absent until the normalizer publishes a tool extract.
  }
  for (const id of asArray(data.related_entity_ids)) if (typeof id === "string") ctx.entities.push({ id });
  for (const id of asArray(data.related_kpi_ids)) if (typeof id === "string") ctx.kpis.push({ id, label: id });
  for (const key of ["resolves_signal_id", "source_signal_id"] as const) {
    const id = str(data[key]);
    if (id) ctx.signals.push({ id });
  }
  for (const raw of asArray(data.signals)) {
    const signal = asRecord(raw);
    const id = str(signal?.id) ?? (typeof raw === "string" ? raw : undefined);
    if (id) ctx.signals.push({ id, summary: str(signal?.summary) });
  }
  return ctx;
}

export function mergeTwinWorkContexts(...contexts: TwinWorkContext[]): TwinWorkContext {
  const merged = emptyTwinWorkContext();
  const seen = { evidence: new Set<string>(), entities: new Set<string>(), kpis: new Set<string>(), signals: new Set<string>(), caps: new Set<string>() };
  for (const c of contexts) {
    for (const s of c.sources) if (!merged.sources.includes(s)) merged.sources.push(s);
    merged.contextId = merged.contextId ?? c.contextId;
    for (const e of c.evidence) if (!seen.evidence.has(e.id)) { seen.evidence.add(e.id); merged.evidence.push(e); }
    for (const e of c.entities) if (!seen.entities.has(e.id)) { seen.entities.add(e.id); merged.entities.push(e); }
    for (const k of c.kpis) if (!seen.kpis.has(k.id)) { seen.kpis.add(k.id); merged.kpis.push(k); }
    for (const sg of c.signals) if (!seen.signals.has(sg.id)) { seen.signals.add(sg.id); merged.signals.push(sg); }
    for (const cap of c.capabilities) if (!seen.caps.has(cap.capabilityId)) { seen.caps.add(cap.capabilityId); merged.capabilities.push(cap); }
  }
  return merged;
}

export interface BoundCapability {
  capabilityId: string;
  providerConfigKey?: string;
}

const MAX_PROPOSED_CAPABILITIES = 3;

/**
 * Build the next bounded action from assembled evidence and the capabilities
 * actually bound for the tenant. Twin proposes verification/review of the
 * Work against its evidence; it never invents a capability. Returns
 * `capabilities: []` when nothing is bound — the caller then emits an
 * explicitly non-executable proposal.
 */
export function deriveEvidenceAction(
  work: { id: string; name?: string; data: Record<string, unknown> },
  context: TwinWorkContext,
  bound: BoundCapability[]
): ProposalAction {
  const providers = ((work.data.providers as string[]) || []).map(String);
  const evidenceText = context.evidence.map((e) => e.sourceRef).join(" ").toLowerCase();
  const deniedByContext = new Set(context.capabilities.filter((c) => !c.allowed).map((c) => c.capabilityId));
  const usable = bound.filter((b) => !deniedByContext.has(b.capabilityId));
  const relevant = usable.filter(
    (b) =>
      b.providerConfigKey &&
      (providers.includes(b.providerConfigKey) || evidenceText.includes(b.providerConfigKey.toLowerCase()))
  );
  // A Work that names its providers is only served by those providers'
  // capabilities. A Work that names none may use any bound read-class
  // capability (verification only — never a write by fallback).
  const read = (list: BoundCapability[]) => list.filter((b) => READ_CAPABILITY.test(b.capabilityId));
  const pool =
    relevant.length > 0
      ? read(relevant).length > 0
        ? read(relevant)
        : relevant
      : providers.length > 0
        ? []
        : read(usable);
  const chosen = [...new Set(pool.map((b) => b.capabilityId))].slice(0, MAX_PROPOSED_CAPABILITIES);
  const breached = context.kpis.filter(
    (k) => k.currentValue !== undefined && k.targetValue !== undefined && k.currentValue < k.targetValue
  );
  const kind = breached.length > 0 || context.signals.length > 0 ? "work.signal.verify" : "work.context.verify";
  return {
    kind,
    target: work.name || work.id,
    params: {
      work_id: work.id,
      evidence_ids: context.evidence.map((e) => e.id).slice(0, 20),
      entity_ids: context.entities.map((e) => e.id).slice(0, 20),
      kpi_ids: context.kpis.map((k) => k.id).slice(0, 20),
      signal_ids: context.signals.map((s) => s.id).slice(0, 20),
      ...(context.contextId ? { context_id: context.contextId } : {}),
    },
    capabilities: chosen,
  };
}

function evidenceRationale(context: TwinWorkContext): string[] {
  const lines: string[] = [];
  if (context.evidence.length === 0) lines.push("No evidence assembled for this Work yet.");
  else {
    const top = context.evidence.slice(0, 3).map((e) => e.summary || e.sourceRef);
    lines.push(`Evidence (${context.evidence.length}): ${top.join("; ")}.`);
  }
  if (context.entities.length) lines.push(`Related entities: ${context.entities.length}.`);
  const breached = context.kpis.filter((k) => k.currentValue !== undefined && k.targetValue !== undefined && k.currentValue < k.targetValue);
  if (breached.length) lines.push(`KPIs below target: ${breached.map((k) => `${k.label} ${k.currentValue}/${k.targetValue}`).join(", ")}.`);
  else if (context.kpis.length) lines.push(`Linked KPIs: ${context.kpis.length}.`);
  if (context.signals.length) lines.push(`Open signals: ${context.signals.length}.`);
  return lines;
}

function evidenceBasis(context: TwinWorkContext) {
  return {
    sources: context.sources,
    context_id: context.contextId,
    evidence_ids: context.evidence.map((e) => e.id),
    entity_ids: context.entities.map((e) => e.id),
    kpi_ids: context.kpis.map((k) => k.id),
    signal_ids: context.signals.map((s) => s.id),
  };
}

async function assembleTwinContext(
  env: TwinProposalEnv,
  db: D1Database,
  tenantId: string,
  work: { id: string; data: Record<string, unknown> }
): Promise<TwinWorkContext> {
  const edge = await loadEdgeWorkContext(db, tenantId, work);
  if (!env.assembleWorkContext) return edge;
  try {
    const bundle = await env.assembleWorkContext(work.id);
    return bundle ? mergeTwinWorkContexts(contextFromBundle(bundle), edge) : edge;
  } catch {
    return edge;
  }
}

export async function handleTwinPropose(
  env: TwinProposalEnv,
  actor: TwinProposalActor,
  request: Request
): Promise<Response> {
  const db = env.DB;
  if (!db) return json({ error: "twin_unavailable" }, 503);

  const body = (await request.json().catch(() => ({}))) as { work_id?: string };
  const workRef = String(body.work_id || "").trim();
  if (!workRef) return json({ error: "work_id required" }, 400);

  const work = await db
    .prepare(
      `SELECT id, name, status, data FROM spine_entities
        WHERE tenant_id = ? AND entity_type = 'work' AND (id = ? OR source_id = ?)`
    )
    .bind(actor.tenantId, workRef, workRef)
    .first<{ id?: string; name?: string; status?: string; data?: string }>();
  if (!work) return json({ error: "work_not_found", detail: workRef }, 404);

  const workData = (safeParseJson(work.data) as Record<string, unknown>) || {};
  const workId = String(work.id);
  const runtime = await getActivatedWorkbenchRuntimeEvidence(db, actor.tenantId);
  // Observe/Orient: the Work's assembled context (context:fetch bundle merged
  // with Spine edge evidence). Explicit Spine-authored actions still win.
  const context = await assembleTwinContext(env, db, actor.tenantId, { id: workId, data: workData });
  const boundCapabilities: BoundCapability[] = runtime.manifest.bindings.map((b) => ({
    capabilityId: b.capabilityId,
    providerConfigKey: b.providerConfigKey,
  }));
  const action =
    authoredAction(workData) ??
    deriveEvidenceAction({ id: workId, name: work.name, data: workData }, context, boundCapabilities);

  if (action.capabilities.length === 0) {
    // Governance canon: proposal → approval → governed execution. With no
    // bound capability there is nothing to approve for execution — say so
    // explicitly instead of returning null or fabricating a route.
    const reason = "no_bound_capability";
    return json({
      proposal: {
        proposal_id: crypto.randomUUID(),
        work: { id: work.id, title: work.name, status: work.status },
        executable: false,
        non_executable_reason: reason,
        intent: `Review ${action.target} against its assembled evidence`,
        action,
        capabilities: [],
        resolved_routes: [],
        governance: {
          approval: "not_executable",
          note: "No capability is bound for this tenant. Nothing will run; connect a capability to make this proposal executable.",
        },
        evidence_basis: evidenceBasis(context),
        rationale: evidenceRationale(context).join(" "),
        prepare_body: null,
        next_actions: ["connect_capability"],
      },
      reason,
    });
  }

  // Bind the proposal to reality: every requested capability must resolve
  // through the ONE canonical capability fabric, and execution must be
  // read-class for auto-approval — otherwise the proposal is flagged for
  // human approval. The activated manifest is boundary evidence, not the
  // resolver.
  const surface = await workbenchCapabilitySurface(db, actor.tenantId);
  const resolvedRoutes: { capabilityId: string; provider: string; adapter: string }[] = [];
  const unavailable: string[] = [];
  for (const capabilityId of action.capabilities) {
    const resolution = await resolveGatewayCapability({
      db,
      actor: {
        actorId: actor.userId,
        actorType: "twin",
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
    if (resolution.resolved) {
      resolvedRoutes.push({
        capabilityId,
        provider: resolution.provider || "",
        adapter: resolution.terminalState === "resolved_host" ? "managed" : resolution.source,
      });
    } else {
      unavailable.push(capabilityId);
    }
  }

  const autoApprovable =
    unavailable.length === 0 &&
    action.capabilities.every((c) => READ_CAPABILITY.test(c)) &&
    resolvedRoutes.every((r) => r.adapter === "managed");

  const lastExecution = workData.last_execution as
    | { handoff_id?: string; status?: string; host?: string; observed_at?: string }
    | undefined;
  const executableCapabilities = action.capabilities.filter((c) => !unavailable.includes(c));
  const rationale = [
    workData.finding ? `Current finding: ${String(workData.finding)}` : null,
    ...evidenceRationale(context).filter((line) => !line.startsWith("No evidence") || !workData.finding),
    lastExecution
      ? `Last verified ${lastExecution.observed_at || "previously"} (${lastExecution.status}) via ${lastExecution.host || "host"} — re-check state.`
      : "No prior execution recorded — first verification.",
    unavailable.length
      ? `Unavailable capabilities excluded: ${unavailable.join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const executable = executableCapabilities.length > 0;
  const proposal = {
    proposal_id: crypto.randomUUID(),
    work: { id: work.id, title: work.name, status: work.status },
    executable,
    ...(executable ? {} : { non_executable_reason: "capabilities_unresolved" }),
    intent:
      action.kind === "deployment.drift.verify"
        ? "Verify production deployment against canonical main"
        : action.kind === "work.signal.verify"
          ? `Verify ${action.target} against its KPI/signal evidence`
          : action.kind === "work.context.verify"
            ? `Verify ${action.target} against its assembled evidence`
            : `${action.kind} on ${action.target}`,
    action,
    capabilities: action.capabilities.filter((c) => !unavailable.includes(c)),
    resolved_routes: resolvedRoutes,
    governance: !executable
      ? {
          approval: "not_executable",
          note: "No requested capability resolved through the capability fabric. Nothing will run.",
        }
      : {
          approval: autoApprovable ? "auto_read" : "requires_approval",
          note: autoApprovable
            ? "Read-class capabilities execute automatically under existing policy."
            : "Contains write-class or unrouted capability — human approval required.",
        },
    evidence_basis: evidenceBasis(context),
    rationale,
    /** Exact body for POST /api/v1/handoff/prepare on confirm. */
    prepare_body: executable
      ? {
          capabilities: executableCapabilities,
          action: { kind: action.kind, target: action.target, params: action.params },
          work: { id: work.id },
        }
      : null,
  };

  return json({ proposal });
}

export async function routeTwinProposalRequest(
  request: Request,
  env: TwinProposalEnv,
  actor: TwinProposalActor
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (url.pathname === "/api/v1/twin/propose" && request.method === "POST") {
    return handleTwinPropose(env, actor, request);
  }
  return null;
}
