/**
 * Memory Promotion Engine (spine-hydration-lifecycle Phase 5 — the missing layer).
 *
 * Spine grows → selected entities/signals become Memory. This is what turns the
 * Spine from "a database" into Continuity: not every record is promoted, only the
 * ones that qualify against the 7 Promotion_Signals — important, repeated,
 * strategic, behavioral, decision, preference, exception.
 *
 * Flow (Cloudflare-only, No ETL):
 *   writeToSpine() emits `spine.written` → MEMORY_PROMOTE queue →
 *   handleMemoryPromoteBatch() → scoreForPromotion() (pure) → governance gate →
 *   org_memory (D1) + memory_promotion_audit (D1) + AI Search index.
 *
 * Governance: promotions whose category is in the tenant's governanceDefaults
 * .requiresApproval (or when autoPromote is false) land in `staging` — the Twin
 * must not use them until approved (R11.3). Others land `approved`.
 */

import { indexOrgMemoryBulk } from "./memory-indexer";

export type PromotionSignal =
  | "important"
  | "repeated"
  | "strategic"
  | "behavioral"
  | "decision"
  | "preference"
  | "exception";

export interface SpineWriteEvent {
  event?: string;
  tenant_id: string;
  entity_id: string;
  entity_type: string;
  domain?: string;
  name?: string;
  source?: string;
  data?: Record<string, unknown>;
  written_at?: string;
}

export interface PromotionSchema {
  memoryCategories: string[];
  governanceDefaults: { autoPromote: boolean; requiresApproval: string[] };
}

/**
 * Execution-outcome memory proposal emitted by outcome ingestion
 * (services/intelligence/src/handoff/outcome-ingestion.ts). Carries no
 * entity_id/entity_type — it must be translated before scoring (G-42).
 */
export interface ExecutionMemoryEvent {
  type: "execution_memory";
  proposal_id?: string;
  handoff_id?: string;
  outcome_status?: string;
  evidence?: unknown;
  source?: string;
  tenant_id: string;
  occurred_at?: string;
  emitted_at?: string;
}

function isExecutionMemoryEvent(body: unknown): body is ExecutionMemoryEvent {
  const b = body as Record<string, unknown> | undefined;
  return !!b && b.type === "execution_memory" && typeof b.tenant_id === "string";
}

/**
 * Normalize any promotable queue message into a SpineWriteEvent. Returns null
 * for shapes that carry no usable tenant/entity identity — the caller retries
 * those (poison messages surface via the queue's DLQ rather than silently
 * scoring an undefined entity).
 *
 * Execution outcomes (verified work results) become `execution_outcome`
 * candidates. Source is honored when present; when absent it falls back to
 * `agent:execution` so an unattributed outcome can never auto-approve — it
 * lands in staging for human review (Flow C boundary).
 */
export function translatePromotionMessage(body: unknown): SpineWriteEvent | null {
  const b = body as Record<string, unknown> | undefined;
  if (!b || typeof b.tenant_id !== "string" || b.tenant_id.trim() === "") return null;

  if (isExecutionMemoryEvent(body)) {
    const handoffId = body.handoff_id || body.proposal_id || crypto.randomUUID();
    const evidence = body.evidence;
    const summary =
      (evidence && typeof evidence === "object"
        ? ((evidence as Record<string, unknown>).summary as string) ||
          ((evidence as Record<string, unknown>).title as string)
        : undefined) || `execution outcome ${handoffId}`;
    return {
      event: "execution_memory",
      tenant_id: body.tenant_id,
      entity_id: body.proposal_id || handoffId,
      entity_type: "execution_outcome",
      name: summary,
      source: body.source || "agent:execution",
      data: {
        outcome_status: body.outcome_status,
        handoff_id: body.handoff_id,
        proposal_id: body.proposal_id,
        evidence,
      },
      written_at: body.emitted_at || body.occurred_at,
    };
  }

  if (typeof b.entity_id !== "string" || b.entity_id.trim() === "") return null;
  return body as SpineWriteEvent;
}

export interface PromotionScore {
  entityId: string;
  signals: PromotionSignal[];
  score: number;
  promote: boolean;
  category: string;
  governanceState: "approved" | "staging";
  rationale: string;
}

// Signal weights — "strong" signals (>=2) can promote alone; weak signals need company.
const SIGNAL_WEIGHTS: Record<PromotionSignal, number> = {
  strategic: 2,
  decision: 2,
  exception: 2,
  important: 1,
  repeated: 1,
  behavioral: 1,
  preference: 1,
};

const PROMOTE_THRESHOLD = 2;

// Entity types that are inherently strategic (carry org-level meaning).
const STRATEGIC_TYPES = new Set([
  "account",
  "deal",
  "opportunity",
  "renewal",
  "contract",
  "vendor",
  "invoice",
  "subscription",
  "incident",
  "repository", // GitHub / source control — core organizational context
  "repo",
]);

const BEHAVIORAL_TYPES = new Set(["activity", "engagement", "interaction_event", "event"]);

// Flow C boundary (flow-classifier): AI chat / MCP / agent output is ai_generated
// data that enters via triage and requires approval. These source & entity-type
// markers identify such writes regardless of connector naming.
const AI_SOURCE_PREFIXES = [
  "ai",
  "ai:",
  "twin",
  "agent",
  "mcp",
  "coworker", // legacy marker — class renamed to CollaborationLogAgent
  "collaboration-log",
  "chat",
  "session",
  "zcode",
  "claude",
  "codex",
  "triage",
];
const AI_ENTITY_TYPES = new Set([
  "ai_chat",
  "ai_session",
  "agent_output",
  "twin_proposal",
  "triage_candidate",
]);

/**
 * Flow C origin check: true when the Spine write originates from AI/chat/agent
 * activity rather than a governed source system. Such writes can never be
 * auto-approved into organizational memory — "Triage classifies. Governance
 * decides." (R11.3 / AGENTS.md §5).
 */
export function isAiOrigin(event: SpineWriteEvent): boolean {
  const source = (event.source || "").toLowerCase();
  // Match exact, colon-form ("ai:chat") and underscore-form ("ai_chat",
  // "twin_proposal", "agent_output") prefixes — underscore forms previously
  // slipped past this boundary and auto-approved into organizational memory.
  if (
    source &&
    AI_SOURCE_PREFIXES.some(
      (p) => source === p || source.startsWith(p + ":") || source.startsWith(p + "_")
    )
  ) {
    return true;
  }
  const type = (event.entity_type || "").toLowerCase();
  if (AI_ENTITY_TYPES.has(type)) return true;
  const data = event.data as Record<string, unknown> | undefined;
  const flow = data ? String((data.flow_type ?? data.flow) as string).toUpperCase() : "";
  return flow === "C";
}

function truthy(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v > 0;
  if (typeof v === "string") return v.trim() !== "" && v !== "false" && v !== "0";
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

// Map a fired signal to a memory category, preferring the tenant's identity-derived
// categories when one matches; otherwise use the canonical category for the signal.
function categoryForSignals(signals: PromotionSignal[], schema: PromotionSchema): string {
  const preference: Array<[PromotionSignal, string[]]> = [
    ["decision", ["decision"]],
    ["exception", ["risk", "incident"]],
    ["strategic", ["strategic_context", "account_context", "org_context"]],
    ["preference", ["preference"]],
    ["behavioral", ["behavior", "process_context"]],
    ["important", ["account_context", "org_context", "context"]],
    ["repeated", ["behavior", "context"]],
  ];
  for (const [sig, cats] of preference) {
    if (!signals.includes(sig)) continue;
    const inSchema = cats.find((c) => schema.memoryCategories.includes(c));
    if (inSchema) return inSchema;
  }
  // Fallback: first canonical category for the highest-weight fired signal.
  const ordered = [...signals].sort((a, b) => SIGNAL_WEIGHTS[b] - SIGNAL_WEIGHTS[a]);
  const map: Record<PromotionSignal, string> = {
    decision: "decision",
    exception: "risk",
    strategic: "strategic_context",
    preference: "preference",
    behavioral: "behavior",
    important: "context",
    repeated: "context",
  };
  return ordered.length ? map[ordered[0]] : "context";
}

/**
 * Pure: score a single Spine write against the 7 Promotion_Signals. Rules-first,
 * deterministic, unit-testable. No I/O (dedupe/"repeated" reconciliation happens
 * in promote()). Returns whether to promote, the category, and a rationale.
 */
export function scoreForPromotion(event: SpineWriteEvent, schema: PromotionSchema): PromotionScore {
  const data = event.data || {};
  const type = (event.entity_type || "").toLowerCase();
  const fired = new Set<PromotionSignal>();

  // strategic / important — by entity nature or material value
  if (STRATEGIC_TYPES.has(type)) {
    fired.add("strategic");
    fired.add("important");
  }
  if (type === "repository" || type === "repo") {
    // Repos are strategic; activity/stars make them "important" for context
    if (
      Number(data.stars ?? 0) > 0 ||
      truthy(data.last_activity) ||
      truthy(data.language) ||
      truthy(data.open_issues)
    ) {
      fired.add("important");
    }
    // If has recent pushes or multiple contributors, treat as repeated/ behavioral signal
    if (Number(data.forks_count ?? data.stargazers_count ?? 0) > 1) fired.add("repeated");
  }
  const value = Number(data.arr ?? data.revenue ?? data.amount ?? data.value ?? 0);
  if (Number.isFinite(value) && value > 0) fired.add("important");

  // decision — explicit decision provenance
  if (type === "decision" || truthy(data.decided_by) || truthy(data.decided_at)) {
    fired.add("decision");
  }

  // execution_outcome — a verified work result is decision-grade evidence
  // (the record of an approved action completing); a failed one is an
  // exception via the outcome_status check below (G-42).
  if (type === "execution_outcome") {
    fired.add("important");
    if (String(data.outcome_status ?? "").toLowerCase() === "verified") fired.add("decision");
  }

  // exception — risk / anomaly / breach / blocked / churn / overdue
  const status = String(data.status ?? data.outcome_status ?? "").toLowerCase();
  const exceptionStatus = ["at_risk", "blocked", "failed", "churned", "overdue", "escalated"];
  if (
    exceptionStatus.includes(status) ||
    truthy(data.blocked_by) ||
    truthy(data.risk) ||
    truthy(data.anomaly) ||
    truthy(data.sla_breach) ||
    truthy(data.escalation) ||
    truthy(data.churn) ||
    truthy(data.overdue)
  ) {
    fired.add("exception");
  }

  // behavioral — activity/engagement entities represent behavior over time
  if (BEHAVIORAL_TYPES.has(type)) fired.add("behavioral");

  // preference — explicit preference signal on a person/contact
  if (truthy(data.preference) || truthy(data.preferences)) fired.add("preference");

  // repeated — when the event carries an occurrence/repeat count > 1
  const occ = Number(data.occurrence_count ?? data.repeat_count ?? 0);
  if (Number.isFinite(occ) && occ > 1) fired.add("repeated");

  const signals = [...fired];
  const score = signals.reduce((sum, s) => sum + SIGNAL_WEIGHTS[s], 0);
  const promote = score >= PROMOTE_THRESHOLD;
  const category = categoryForSignals(signals, schema);

  // Governance gate: sensitive categories or autoPromote=false → staging.
  // Flow C boundary: AI-origin writes never auto-approve regardless of tenant
  // policy — an AI observation only becomes organizational memory through an
  // explicit human/governance approval ("governance decides").
  const needsApproval =
    isAiOrigin(event) ||
    !schema.governanceDefaults.autoPromote ||
    schema.governanceDefaults.requiresApproval.includes(category);
  const governanceState: "approved" | "staging" = needsApproval ? "staging" : "approved";

  const rationale = promote
    ? `Promoted (${score}): ${signals.join(", ")} → ${category} [${governanceState}]`
    : `Not promoted (${score} < ${PROMOTE_THRESHOLD}); signals: ${signals.join(", ") || "none"}`;

  return {
    entityId: event.entity_id,
    signals,
    score,
    promote,
    category,
    governanceState,
    rationale,
  };
}

// ── I/O side: load schema, promote, audit ───────────────────────────────────

export interface PromoterEnv {
  CACHE_DB: D1Database;
  AI_SEARCH?: unknown;
}

const DEFAULT_SCHEMA: PromotionSchema = {
  memoryCategories: ["context", "decision", "risk", "preference", "behavior"],
  governanceDefaults: { autoPromote: true, requiresApproval: ["risk", "decision", "policy"] },
};

type SchemaFallback = "tenant" | "no_row" | "columns_unset" | "query_failed";

async function loadPromotionSchema(
  db: D1Database,
  tenantId: string
): Promise<{ schema: PromotionSchema; fallback: SchemaFallback }> {
  try {
    const row = await db
      .prepare(
        `SELECT memory_categories, governance_defaults FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`
      )
      .bind(tenantId)
      .first<{ memory_categories: string | null; governance_defaults: string | null }>();
    if (!row) return { schema: DEFAULT_SCHEMA, fallback: "no_row" };
    const memoryCategories = safeParse<string[]>(
      row.memory_categories,
      DEFAULT_SCHEMA.memoryCategories
    );
    const governanceDefaults = safeParse<PromotionSchema["governanceDefaults"]>(
      row.governance_defaults,
      DEFAULT_SCHEMA.governanceDefaults
    );
    const fallback: SchemaFallback =
      row.memory_categories == null || row.governance_defaults == null ? "columns_unset" : "tenant";
    return { schema: { memoryCategories, governanceDefaults }, fallback };
  } catch {
    return { schema: DEFAULT_SCHEMA, fallback: "query_failed" };
  }
}

function safeParse<T>(value: string | null, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Promote a single Spine write into Memory (or record a no-promote audit).
 * Deduplicates by lineage_ref (the source entity): a repeated observation
 * strengthens the existing Memory rather than creating a duplicate (R6.5).
 * Always writes a memory_promotion_audit row (R6.6 / Property 5).
 * Returns true when an APPROVED memory was written/updated (for indexing).
 */
export async function promote(event: SpineWriteEvent, env: PromoterEnv): Promise<boolean> {
  const db = env.CACHE_DB;
  const { schema, fallback } = await loadPromotionSchema(db, event.tenant_id);
  // G-43: a silent DEFAULT_SCHEMA fallback made "tenant never configured"
  // indistinguishable from "tenant intentionally default". The fallback stays
  // functional but is now observable per decision.
  if (fallback !== "tenant") {
    console.warn(
      JSON.stringify({
        event: "memory_promotion_schema_fallback",
        tenant_id: event.tenant_id,
        entity_id: event.entity_id,
        fallback,
      })
    );
  }
  const scored = scoreForPromotion(event, schema);
  // Explicit-governance rule: without a tenant config row, DEFAULT_SCHEMA is
  // advisory only — the promotion stays in staging for human review instead
  // of auto-approving under default assumptions.
  const score: PromotionScore =
    fallback === "tenant"
      ? scored
      : {
          ...scored,
          governanceState: "staging",
          rationale: `${scored.rationale} [schema fallback ${fallback}: forced staging]`,
        };
  const now = new Date().toISOString();
  const auditId = crypto.randomUUID();

  if (!score.promote) {
    await db
      .prepare(
        `INSERT INTO memory_promotion_audit
           (id, tenant_id, entity_id, signals, score, category, promoted, governance_state, rationale, decided_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .bind(
        auditId,
        event.tenant_id,
        event.entity_id,
        JSON.stringify(score.signals),
        score.score,
        score.category,
        "n/a",
        score.rationale,
        "memory-promoter",
        now
      )
      .run();
    return false;
  }

  const content = buildMemoryContent(event, score);
  const topic = event.name || `${event.entity_type} ${event.entity_id}`;

  // Dedupe/reconcile by lineage_ref (source Spine entity).
  const existing = await db
    .prepare(
      `SELECT id, confidence, governance_state FROM org_memory WHERE tenant_id = ? AND lineage_ref = ? LIMIT 1`
    )
    .bind(event.tenant_id, event.entity_id)
    .first<{ id: string; confidence: number | null; governance_state: string | null }>();

  let preservedApproved = false;
  if (existing) {
    const newConfidence = Math.min(1, (existing.confidence ?? 0.5) + 0.1);
    if (existing.governance_state === "approved") {
      preservedApproved = true;
      // Approved memory is durable: a repeated derived observation strengthens
      // confidence but never rewrites approved content or re-opens governance.
      // Materially new content needs a fresh review decision.
      await db
        .prepare(`UPDATE org_memory SET confidence = ?, updated_at = ? WHERE id = ?`)
        .bind(newConfidence, now, existing.id)
        .run();
    } else {
      await db
        .prepare(
          `UPDATE org_memory SET content = ?, confidence = ?, governance_state = ?, updated_at = ? WHERE id = ?`
        )
        .bind(content, newConfidence, score.governanceState, now, existing.id)
        .run();
    }
  } else {
    // G-41: requester provenance enables server-side separation of duties —
    // a reviewer may not approve a candidate they themselves requested.
    const d = event.data || {};
    const requestedBy =
      (d.requested_by as string) ||
      (d.user_id as string) ||
      (d.actor_id as string) ||
      (d.actor as string) ||
      event.source ||
      null;
    const bridgeKeys = extractMemoryBridgeKeys(event);
    const relatedIds = [...new Set([event.entity_id, ...Object.values(bridgeKeys)])];
    await db
      .prepare(
        `INSERT INTO org_memory
           (id, tenant_id, topic, category, content, source_session_id, governance_state, confidence,
            embedding, metadata, created_at, updated_at, related_entity_ids, related_departments, access_scope, lineage_ref, tier,
            requested_by, requested_at, request_source, request_reason)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        event.tenant_id,
        topic,
        score.category,
        content,
        score.governanceState,
        0.6,
        JSON.stringify({
          source: event.source,
          entity_type: event.entity_type,
          signals: score.signals,
          bridge_keys: bridgeKeys,
        }),
        now,
        now,
        JSON.stringify(relatedIds),
        JSON.stringify(event.domain ? [event.domain] : []),
        "org",
        event.entity_id,
        "standard",
        requestedBy,
        event.written_at || now,
        event.event || "spine.written",
        score.rationale
      )
      .run();
  }

  await db
    .prepare(
      `INSERT INTO memory_promotion_audit
         (id, tenant_id, entity_id, signals, score, category, promoted, governance_state, rationale, decided_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    )
    .bind(
      auditId,
      event.tenant_id,
      event.entity_id,
      JSON.stringify(score.signals),
      score.score,
      score.category,
      score.governanceState,
      preservedApproved
        ? `${score.rationale} [approved content preserved; confidence strengthened]`
        : score.rationale,
      "memory-promoter",
      now
    )
    .run();

  return score.governanceState === "approved";
}

const MEMORY_BRIDGE_KEY_FIELDS = [
  "account_id",
  "linked_deal_id",
  "linked_ticket_id",
  "linked_contact_id",
  "linked_feature_id",
  "linked_initiative_id",
  "linked_contract_id",
  "linked_invoice_id",
  "work_id",
  "goal_id",
  "kpi_id",
] as const;

export function extractMemoryBridgeKeys(event: SpineWriteEvent): Record<string, string> {
  const d = (event.data || {}) as Record<string, unknown>;
  const evObj =
    d.evidence && typeof d.evidence === "object" && !Array.isArray(d.evidence)
      ? (d.evidence as Record<string, unknown>)
      : {};
  const out: Record<string, string> = {};
  for (const key of MEMORY_BRIDGE_KEY_FIELDS) {
    const val = d[key] ?? evObj[key];
    if (typeof val === "string" && val.trim()) {
      out[key] = val.trim();
    }
  }
  return out;
}

function redactMemoryText(raw: string): string {
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, "[REDACTED_CREDENTIAL]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{3,}\b/g, "[REDACTED_CREDENTIAL]")
    .replace(
      /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,})\b/g,
      "[REDACTED_CREDENTIAL]"
    )
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED_SSN]");
}

export function buildMemoryContent(event: SpineWriteEvent, score: PromotionScore): string {
  const d = event.data || {};
  const facts: string[] = [];
  if (d.status) facts.push(`status=${d.status}`);
  if (d.outcome_status) facts.push(`outcome=${d.outcome_status}`);
  for (const k of [
    "arr",
    "mrr",
    "revenue",
    "amount",
    "health_score",
    "due_date",
    "renewal_date",
    "owner",
    "assignee",
    "priority",
    "stage",
  ]) {
    if (d[k] !== undefined && d[k] !== null) facts.push(`${k}=${d[k]}`);
  }
  const bridgeKeys = extractMemoryBridgeKeys(event);
  for (const [bk, bv] of Object.entries(bridgeKeys)) {
    facts.push(`${bk}=${bv}`);
  }
  const factStr = facts.length ? ` (${facts.join(", ")})` : "";
  const rawNarrative =
    typeof d.summary === "string" && d.summary.trim()
      ? ` ${d.summary.trim()}`
      : typeof d.rationale === "string" && d.rationale.trim()
        ? ` ${d.rationale.trim()}`
        : "";
  return redactMemoryText(
    `${event.entity_type} "${event.name || event.entity_id}"${factStr}${rawNarrative} — ${score.signals.join("/")}.`
  );
}

/**
 * Queue consumer entry for the `memory-promote` queue. Best-effort per message;
 * a single failure retries that message without blocking the batch. Indexes the
 * tenant's approved memory into AI Search once per batch (idempotent).
 */
export async function handleMemoryPromoteBatch(
  batch: MessageBatch<SpineWriteEvent | ExecutionMemoryEvent>,
  env: PromoterEnv
): Promise<void> {
  const approvedTenants = new Set<string>();
  for (const msg of batch.messages) {
    const event = translatePromotionMessage(msg.body);
    if (!event) {
      // G-42: a message that is neither a SpineWriteEvent nor a translatable
      // execution_memory proposal is poison — retry (queue config decides
      // DLQ), never score an undefined entity.
      const raw: unknown = msg.body;
      console.error(
        JSON.stringify({
          event: "memory_promote_untranslatable",
          body_type: typeof raw,
          has_entity_id: typeof raw === "object" && raw !== null && "entity_id" in raw,
        })
      );
      msg.retry();
      continue;
    }
    try {
      const wroteApproved = await promote(event, env);
      if (wroteApproved) approvedTenants.add(event.tenant_id);
      msg.ack();
    } catch (err) {
      console.error("[memory-promoter] promote failed:", err instanceof Error ? err.message : err);
      msg.retry();
    }
  }

  // Index approved memory into AI Search (reuses the existing indexer; idempotent).
  if (env.AI_SEARCH) {
    for (const tenantId of approvedTenants) {
      try {
        await indexOrgMemoryBulk(env as { CACHE_DB: D1Database; AI_SEARCH: unknown }, tenantId);
      } catch (err) {
        console.warn(
          "[memory-promoter] index skipped (non-fatal):",
          err instanceof Error ? err.message : err
        );
      }
    }
  }
}
