// Context Assembly: Workbench + Agents contribute to ActiveContextBundle, not just consume it.
// Workbench selection (entity_spine_id + view context) anchors fetchContext.
// Twin/Agent OODA traverses spine_relationships + source_links + memory to assemble context.
// MCP Pool + ADK orchestrator enable tool-to-tool + agent-to-agent continuity across connected sources.
// Human selects entity → Workbench resolves role-specific View → context:fetch assembles bundle →
// Twin reasons → governed capability acts → receipt returns → Spine updated → next user/tool continues.

import type { MemoryClassification } from "./memory-classification";
import type {
  Entity360FormationAssessment,
  Entity360Projection,
  EntityContext,
  EntityContextUncertainty,
} from "@spineworkspace/types";

export const ACTIVE_CONTEXT_CONTRACT_VERSION = "active-context.v1" as const;

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ContextScope =
  | "entity"
  | "relationships"
  | "knowledge"
  | "memory"
  | "evidence"
  | "capabilities"
  | "entity360"
  | "ai_output";

/** Identity and authority derived by Gateway from the One Access session. */
export interface PrincipalContext {
  principalId: string;
  sessionId: string;
  roles: string[];
  permissions: string[];
  /** Present only when derived from the trusted One Access/Gateway identity. */
  workspaceId?: string;
}

export interface ProjectionContext {
  projectionId: string;
  viewId?: string;
  requestedScopes: ContextScope[];
  relationshipTraversal: {
    requested: number;
    applied: number;
    maximum: number;
  };
}

export interface SelectionContext {
  entityId: string;
  entityType?: string;
  fields: Record<string, JsonValue>;
}

/** Shared authority vocabulary: who vouches for this item. */
export type ContextAuthority =
  | "system_of_record"
  | "canonical"
  | "derived"
  | "user_supplied";

/**
 * Role of a bundle item: what it may be used for downstream.
 * Truth roles anchor reasoning; context roles enrich it. A retrieval result,
 * summary, or cache entry must never carry a truth role.
 */
export type ContextItemRole =
  | "canonical_fact"
  | "observed_provider_state"
  | "evidence_artifact"
  | "normalized_observation"
  | "derived_signal"
  | "memory_candidate"
  | "approved_memory"
  | "context_item"
  | "agent_proposal"
  | "execution_outcome"
  | "reconciliation_result";

/** Governance lifecycle for memory surfaced in context. */
export type MemoryGovernanceState = "staging" | "approved";

export interface KnowledgeItem {
  knowledgeId: string;
  summary: string;
  sourceRefs: string[];
  confidence?: number;
  /** Authority of the retrieved material; retrieval is derived by default. */
  authority?: ContextAuthority;
  /** Retrieval results are context, never canonical facts. */
  role?: ContextItemRole;
  /** Present when the item passed org-memory governance. */
  governanceState?: MemoryGovernanceState;
}

export interface KnowledgeContext {
  items: KnowledgeItem[];
  completeness: "none" | "partial" | "complete";
  missingSources: string[];
}

export interface MemoryItem {
  memoryId: string;
  summary: string;
  sourceRefs: string[];
  observedAt: string;
  confidence?: number;
  /** Request memory is derived context; only approved org memory is canonical-adjacent. */
  authority?: ContextAuthority;
  /** memory_candidate until it passes governed promotion to approved_memory. */
  role?: ContextItemRole;
  governanceState?: MemoryGovernanceState;
  /** Which plane wrote this entry (request context vs governed org memory). */
  writeAuthority?: string;
  /** Governance approval that promoted this entry, when present. */
  approvalId?: string;
  /** Memory kind (user, organizational, agentic) and scope. Never a service name. */
  classification?: MemoryClassification;
}

export interface MemoryScopes {
  session: MemoryItem[];
  user: MemoryItem[];
  work: MemoryItem[];
  entity: MemoryItem[];
  organization: MemoryItem[];
}

export interface EvidenceItem {
  evidenceId: string;
  sourceRef: string;
  observedAt: string;
  freshness: "live" | "recent" | "stale" | "historical";
  authority: ContextAuthority;
  summary?: string;
  redacted: boolean;
  /** Evidence substantiates truth; it is not itself the canonical record. */
  role?: ContextItemRole;
}

/** AI output is usable only when every referenced evidence item is in this bundle. */
export interface EvidenceBoundOutput {
  outputId: string;
  content: string;
  evidenceIds: string[];
  uncertainty: EntityContextUncertainty[];
}

export interface EvidenceContext {
  items: EvidenceItem[];
  aiOutputs: EvidenceBoundOutput[];
}

export interface EffectiveCapability {
  capabilityId: string;
  allowed: boolean;
  reason: string;
  requiresApproval: boolean;
}

export interface PolicySnapshot {
  policyId: string;
  version: string;
  evaluatedAt: string;
  maximumRelationshipDepth: number;
  redactedFields: string[];
  allowDegradedEntity360: boolean;
  allowedScopes: ContextScope[];
}

/** Gateway → context-fetch hop headers. Never accepted from the browser body. */
export const EFFECTIVE_CONFIG_SHA_HEADER = "x-iw-effective-config-sha";
export const EFFECTIVE_CONFIG_AUTHORITY_HEADER = "x-iw-effective-config-authority";

export type ConfigAuthority = "compiled" | "legacy" | "unknown";

export interface ContextConfigPin {
  /** SHA-256 hex of EffectiveConfig. Null when unknown — never invented. */
  configSha: string | null;
  configAuthority: ConfigAuthority;
}

/**
 * Context receipt (08.8): which policy/config assembled this bundle, and from
 * which sources. `configSha` is null when the runtime has no pin.
 */
export interface ContextAssemblyReceipt {
  configSha: string | null;
  configAuthority: ConfigAuthority;
  policyId: string;
  policyVersion: string;
  assembledAt: string;
  sourceRefs: string[];
}

/** Neighborhood disclosed when Work is the graph root. IDs only — not extra fetch. */
export interface WorkRootNeighborhood {
  entityIds: string[];
  accountId?: string;
}

/**
 * Work-root assembly (08.3). Present only when `assemblyIntent.workId` resolved
 * to a tenant-scoped `work_items` row. Missing Work is uncertainty, not a stub.
 */
export interface WorkRootContext {
  workId: string;
  title: string;
  status: string;
  priority: string;
  dueAt?: string;
  linkedEntityId: string;
  accountId?: string;
  departmentKey?: string;
  objectType?: string;
  ownerUserId?: string;
  assigneeUserId?: string;
  updatedAt: string;
  /** From rankContext; omitted when no ranking input exists. Not Work.priority. */
  priorityRank?: number;
  neighborhood: WorkRootNeighborhood;
  source: "spine_work_item";
}

/** Ranking input origin. Interpreted (AI) signals cannot be the sole rank authority. */
export type ContextRankAuthority = "work" | "spine" | "interpreted";

export type ContextRankSource =
  | "work"
  | "goal"
  | "kpi"
  | "signal"
  | "relationship"
  | "evidence"
  | "freshness";

export interface ContextRankContribution {
  key: string;
  points: number;
  detail: string;
  source: ContextRankSource;
  authority: ContextRankAuthority;
  evidenceRefs: string[];
}

export interface ContextRankConflict {
  code: string;
  summary: string;
}

export interface ContextRankBounds {
  relatedEntitiesConsidered: number;
  relatedEntitiesCapped: boolean;
  signalsConsidered: number;
  signalsCapped: boolean;
  evidenceConsidered: number;
  evidenceCapped: boolean;
  relationshipDepthApplied: number;
  relationshipDepthCapped: boolean;
}

/**
 * Deterministic Work/context ranking explanation (08.6).
 * Identical authorized inputs + the same pinned configSha produce identical output.
 * `rank` is a 1–5 bucket; it is never Work.priority and never a due-date label.
 */
export interface ContextRanking {
  rank?: number;
  score: number;
  workId?: string;
  configSha: string | null;
  contributions: ContextRankContribution[];
  missing: string[];
  conflicts: ContextRankConflict[];
  bounded: ContextRankBounds;
  evaluatedAt: string;
}

const CONFIG_SHA_RE = /^[a-f0-9]{64}$/;

export function parseConfigSha(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return CONFIG_SHA_RE.test(normalized) ? normalized : null;
}

export function parseConfigAuthority(value: unknown): ConfigAuthority {
  if (typeof value !== "string") return "unknown";
  const normalized = value.trim().toLowerCase();
  if (normalized === "compiled" || normalized === "legacy" || normalized === "unknown") {
    return normalized;
  }
  return "unknown";
}

export function resolveConfigPin(configSha: unknown, configAuthority: unknown): ContextConfigPin {
  const sha = parseConfigSha(configSha);
  if (!sha) {
    return { configSha: null, configAuthority: "unknown" };
  }
  const authority = parseConfigAuthority(configAuthority);
  return {
    configSha: sha,
    configAuthority: authority === "unknown" ? "legacy" : authority,
  };
}

export function buildContextAssemblyReceipt(input: {
  pin: ContextConfigPin;
  policyId: string;
  policyVersion: string;
  assembledAt: string;
  sourceRefs: string[];
}): ContextAssemblyReceipt {
  const sourceRefs = [...new Set(input.sourceRefs.filter(Boolean))];
  return {
    configSha: input.pin.configSha,
    configAuthority: input.pin.configSha ? input.pin.configAuthority : "unknown",
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    assembledAt: input.assembledAt,
    sourceRefs,
  };
}

export interface FreshnessSource {
  sourceRef: string;
  observedAt: string;
  status: "live" | "recent" | "stale" | "historical";
}

export interface FreshnessSummary {
  status: "live" | "recent" | "stale" | "historical" | "mixed" | "unknown";
  sources: FreshnessSource[];
  degradedEntity360?: {
    returned: boolean;
    lastFormedAt?: string;
    snapshotAgeSeconds?: number;
    expiresAt?: string;
    storedFreshness?: Omit<FreshnessSummary, "degradedEntity360">;
  };
}

export interface UncertaintySummary {
  items: EntityContextUncertainty[];
  unresolvedLinkCount: number;
}

export type ContextualReturnOwnerKind = "section" | "record" | "selection" | "signal" | "canvas";

/** Correlation only: this value never grants authority independently of the bundle. */
export type ContextualReturnOwner = {
  kind: ContextualReturnOwnerKind;
  id: string;
} & Record<string, JsonValue>;

/** Opaque browser navigation state is round-tripped, never inferred from business truth. */
export interface ReturnState {
  route: string;
  projectionId?: string;
  selectionId?: string;
  scrollOffset?: number;
  owner?: ContextualReturnOwner;
  [key: string]: JsonValue | undefined;
}

/** First-class assembly request: why this bundle exists and what it may be used for. */
export interface AssemblyTemporalScope {
  from?: string;
  to?: string;
  lookbackDays?: number;
}

export interface AssemblyIntent {
  purpose: string;
  workId?: string;
  intendedCapability?: string;
  temporalScope?: AssemblyTemporalScope;
}

/**
 * One bounded, authorized context response. Entity Context remains available
 * regardless of Entity 360 maturity; Entity 360 is optional and policy-gated.
 */
/**
 * The selected entity's alignment to the business objective chain (canon §1A,
 * §13). G-12 first slice: KPI measures are projected from entity dimensions;
 * the objective/goal chain above them is populated once the lifecycle chain
 * lands. `chainComplete: false` says honestly that the chain is partial.
 */
export interface BusinessKpiAlignment {
  /** Canonical KPI dimension name, e.g. "target_value", "health_score". */
  dimension: string;
  label: string;
  targetValue?: number;
  currentValue?: number;
  unit?: string;
  healthScore?: number;
  targetDate?: string;
}

export interface BusinessContextAlignment {
  objectiveId?: string;
  objectiveLabel?: string;
  goalId?: string;
  goalLabel?: string;
  /** Rank among the objective's active work (1 = highest business priority). */
  priorityRank?: number;
  kpis: BusinessKpiAlignment[];
  /** False until the full Mission → Objectives → Goals → KPIs chain is populated. */
  chainComplete: boolean;
  source: "projection_engine" | "unavailable";
}

/**
 * Canonical Business Context read from Neon for this tenant and entity.
 * D1 remains the edge operational cache. KV is never this record.
 */
export interface CanonicalSpineContext {
  plane: "neon";
  role: "canonical_fact";
  tenantId: string;
  entityId: string;
  record: Record<string, JsonValue>;
  queriedAt: string;
}

export interface ActiveContextBundle {
  contextId: string;
  tenantId: string;
  principal: PrincipalContext;
  projection: ProjectionContext;
  selection: SelectionContext;
  entityContext: EntityContext;
  entity360: Entity360Projection | null;
  formation: Entity360FormationAssessment;
  knowledge: KnowledgeContext;
  memory: MemoryScopes;
  evidence: EvidenceContext;
  capabilities: EffectiveCapability[];
  policy: PolicySnapshot;
  freshness: FreshnessSummary;
  uncertainty: UncertaintySummary;
  returnState: ReturnState;
  /** Always populated by Context Assembly. Purpose is never inferred from storage. */
  assemblyIntent: AssemblyIntent;
  /** Always stamped by the assembler. configSha is null when the pin is unknown. */
  receipt: ContextAssemblyReceipt;
  /**
   * Set when `assemblyIntent.workId` resolved to a tenant-scoped Work row.
   * Null when Work was not requested or could not be loaded.
   */
  workRoot?: WorkRootContext | null;
  /**
   * Always stamped by Context Assembly (08.6). Rank is omitted when no primary
   * ranking input exists — never a fabricated priority.
   */
  ranking?: ContextRanking;
  /** Business-context alignment of the selected entity (Tier-0; optional for
   *  backward compatibility — assemblers populate it, consumers may rely on it). */
  businessContext?: BusinessContextAlignment | null;
  /** Present when the fabric query reached Neon for this tenant. */
  canonicalSpine?: CanonicalSpineContext | null;
  /** Goals-based organization context (v2 §8.4); optional for backward compatibility. */
  goalsContext?: import("./goals-canvas.js").GoalsCanvasSlice | null;
  expiresAt: string;
}

// ─── Pre-Inference Redaction & Typed Context Budget Allocation ──────────────

const CREDENTIAL_FIELD_RE =
  /^(access_token|refresh_token|id_token|client_secret|api_key|apikey|api_secret|private_key|password|password_hash|secret|secret_key|authorization|cookie|session_token|webhook_secret|signing_secret|management_key|.*_(secret|api_key|access_token|refresh_token|private_key|password))$/i;

const INLINE_SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, replacement: "[REDACTED_CREDENTIAL]" },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{3,}\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  {
    pattern:
      /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{30,})\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  {
    pattern:
      /\b(api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{12,}["']?/gi,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  {
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: "[REDACTED_SSN]",
  },
];

export interface PreInferenceRedactionResult<T = unknown> {
  redacted: T;
  redactionCount: number;
  redactedPaths: string[];
}

export function redactTextBeforeInference(text: string): {
  text: string;
  redactionCount: number;
} {
  if (!text) return { text: "", redactionCount: 0 };
  let redactionCount = 0;
  let current = text;
  for (const { pattern, replacement } of INLINE_SECRET_PATTERNS) {
    current = current.replace(pattern, () => {
      redactionCount += 1;
      return replacement;
    });
  }
  return { text: current, redactionCount };
}

/**
 * Redacts sensitive tokens, credentials, and policy-redacted fields BEFORE
 * untrusted content is sent to any model inference endpoint.
 */
export function redactBeforeInference<T = unknown>(
  value: T,
  extraRedactedFields: readonly string[] = [],
  path = "root"
): PreInferenceRedactionResult<T> {
  const extraSet = new Set(extraRedactedFields.map((f) => f.toLowerCase()));
  let redactionCount = 0;
  const redactedPaths: string[] = [];

  function walk(node: unknown, currentPath: string): unknown {
    if (typeof node === "string") {
      const res = redactTextBeforeInference(node);
      if (res.redactionCount > 0) {
        redactionCount += res.redactionCount;
        redactedPaths.push(currentPath);
      }
      return res.text;
    }
    if (Array.isArray(node)) {
      return node.map((item, idx) => walk(item, `${currentPath}[${idx}]`));
    }
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        const keyPath = `${currentPath}.${key}`;
        if (CREDENTIAL_FIELD_RE.test(key) || extraSet.has(key.toLowerCase())) {
          redactionCount += 1;
          redactedPaths.push(keyPath);
          out[key] = "[REDACTED_CREDENTIAL]";
        } else {
          out[key] = walk(val, keyPath);
        }
      }
      return out;
    }
    return node;
  }

  const redacted = walk(value, path) as T;
  return { redacted, redactionCount, redactedPaths };
}

export interface ContextSectionBudgets {
  maxKpis: number;
  maxRelatedEntities: number;
  maxSignalsAndEvidence: number;
  maxKnowledgeItems: number;
  maxMemoryItemsPerScope: number;
  maxCapabilities: number;
  maxUncertaintyItems: number;
}

export const DEFAULT_CONTEXT_SECTION_BUDGETS: ContextSectionBudgets = {
  maxKpis: 12,
  maxRelatedEntities: 15,
  maxSignalsAndEvidence: 15,
  maxKnowledgeItems: 10,
  maxMemoryItemsPerScope: 8,
  maxCapabilities: 20,
  maxUncertaintyItems: 10,
};

export interface BudgetedActiveContextSelection {
  contractVersion: typeof ACTIVE_CONTEXT_CONTRACT_VERSION;
  tenantId: string;
  contextId: string;
  workAndObjectives: {
    workRoot: WorkRootContext | null;
    businessContext: BusinessContextAlignment | null;
    ranking: ContextRanking | null;
    sourceRefs: string[];
    goalsContext?: import("./goals-canvas.js").GoalsCanvasSlice | null;
  };
  canonicalEntities: {
    selection: SelectionContext;
    entityContext: EntityContext;
    canonicalSpine: CanonicalSpineContext | null;
    relatedEntityCount: number;
    sourceRefs: string[];
  };
  signalsAndKpiEvidence: {
    items: EvidenceItem[];
    aiOutputs: EvidenceBoundOutput[];
    sourceRefs: string[];
  };
  knowledgeAndContinuity: {
    knowledgeItems: KnowledgeItem[];
    completeness: KnowledgeContext["completeness"];
    missingSources: string[];
    memory: MemoryScopes;
    sourceRefs: string[];
  };
  capabilitiesAndPolicy: {
    capabilities: EffectiveCapability[];
    policy: PolicySnapshot;
  };
  provenanceAndUncertainty: {
    receipt: ContextAssemblyReceipt;
    freshness: FreshnessSummary;
    uncertainty: UncertaintySummary;
    redactionsApplied: number;
    redactedPaths: string[];
    sourceRefs: string[];
  };
}

/**
 * Allocates context budgets across the 6 typed, authorized sections of an
 * ActiveContextBundle, preserving sourceRefs and evidenceIds throughout and
 * applying pre-inference credential/field redaction before any model boundary.
 */
export function allocateActiveContextBudget(
  bundle: ActiveContextBundle,
  budgets: Partial<ContextSectionBudgets> = {}
): BudgetedActiveContextSelection {
  const cfg: ContextSectionBudgets = { ...DEFAULT_CONTEXT_SECTION_BUDGETS, ...budgets };
  const policyRedacted = bundle.policy?.redactedFields ?? [];
  const preRedacted = redactBeforeInference(bundle, policyRedacted, "bundle");
  const safe = preRedacted.redacted;

  const trimmedBusinessContext: BusinessContextAlignment | null = safe.businessContext
    ? {
        ...safe.businessContext,
        kpis: (safe.businessContext.kpis ?? []).slice(0, cfg.maxKpis),
      }
    : null;

  const workRefs = new Set<string>();
  if (safe.workRoot?.workId) workRefs.add(`work:${safe.workRoot.workId}`);
  if (trimmedBusinessContext?.objectiveId) workRefs.add(`objective:${trimmedBusinessContext.objectiveId}`);
  if (trimmedBusinessContext?.goalId) workRefs.add(`goal:${trimmedBusinessContext.goalId}`);
  for (const c of safe.ranking?.contributions ?? []) {
    for (const ref of c.evidenceRefs ?? []) workRefs.add(ref);
  }

  const entityRefs = new Set<string>();
  if (safe.selection?.entityId) entityRefs.add(`entity:${safe.selection.entityId}`);
  if (safe.canonicalSpine?.entityId) entityRefs.add(`neon:${safe.canonicalSpine.entityId}`);
  // Current disclosure is independent of optional or degraded Entity 360.
  // Bound the records actually rendered, then derive their count from that set.
  const entityContext: EntityContext = {
    ...safe.entityContext,
    resolvedRelatedEntities: (safe.entityContext.resolvedRelatedEntities ?? [])
      .slice(0, cfg.maxRelatedEntities),
  };

  const prioritizedEvidence = [...(safe.evidence?.items ?? [])]
    .sort((a, b) => {
      const freshOrder = { live: 0, recent: 1, stale: 2, historical: 3 };
      return (freshOrder[a.freshness] ?? 4) - (freshOrder[b.freshness] ?? 4);
    })
    .slice(0, cfg.maxSignalsAndEvidence);
  const allowedEvidenceIds = new Set(prioritizedEvidence.map((e) => e.evidenceId));
  const validAiOutputs = (safe.evidence?.aiOutputs ?? []).filter((out) =>
    out.evidenceIds.every((id) => allowedEvidenceIds.has(id))
  );
  const evidenceRefs = new Set<string>(prioritizedEvidence.map((e) => e.sourceRef).filter(Boolean));

  const knowledgeItems = (safe.knowledge?.items ?? []).slice(0, cfg.maxKnowledgeItems);
  const memory: MemoryScopes = {
    work: (safe.memory?.work ?? []).slice(0, cfg.maxMemoryItemsPerScope),
    entity: (safe.memory?.entity ?? []).slice(0, cfg.maxMemoryItemsPerScope),
    organization: (safe.memory?.organization ?? []).slice(0, cfg.maxMemoryItemsPerScope),
    user: (safe.memory?.user ?? []).slice(0, cfg.maxMemoryItemsPerScope),
    session: (safe.memory?.session ?? []).slice(0, cfg.maxMemoryItemsPerScope),
  };
  const continuityRefs = new Set<string>();
  for (const k of knowledgeItems) {
    for (const r of k.sourceRefs ?? []) continuityRefs.add(r);
  }
  for (const scope of Object.values(memory)) {
    for (const m of scope) {
      for (const r of m.sourceRefs ?? []) continuityRefs.add(r);
    }
  }

  const capabilities = (safe.capabilities ?? []).slice(0, cfg.maxCapabilities);
  const uncertainty: UncertaintySummary = {
    items: (safe.uncertainty?.items ?? []).slice(0, cfg.maxUncertaintyItems),
    unresolvedLinkCount: safe.uncertainty?.unresolvedLinkCount ?? 0,
  };

  const allProvenanceRefs = new Set<string>([
    ...(safe.receipt?.sourceRefs ?? []),
    ...(safe.freshness?.sources ?? []).map((s) => s.sourceRef),
    ...workRefs,
    ...entityRefs,
    ...evidenceRefs,
    ...continuityRefs,
  ]);

  return {
    contractVersion: ACTIVE_CONTEXT_CONTRACT_VERSION,
    tenantId: safe.tenantId,
    contextId: safe.contextId,
    workAndObjectives: {
      workRoot: safe.workRoot ?? null,
      businessContext: trimmedBusinessContext,
      ranking: safe.ranking ?? null,
      sourceRefs: [...workRefs],
      goalsContext: safe.goalsContext ?? null,
    },
    canonicalEntities: {
      selection: safe.selection,
      entityContext,
      canonicalSpine: safe.canonicalSpine ?? null,
      relatedEntityCount: entityContext.resolvedRelatedEntities.length,
      sourceRefs: [...entityRefs],
    },
    signalsAndKpiEvidence: {
      items: prioritizedEvidence,
      aiOutputs: validAiOutputs,
      sourceRefs: [...evidenceRefs],
    },
    knowledgeAndContinuity: {
      knowledgeItems,
      completeness: safe.knowledge?.completeness ?? "none",
      missingSources: safe.knowledge?.missingSources ?? [],
      memory,
      sourceRefs: [...continuityRefs],
    },
    capabilitiesAndPolicy: {
      capabilities,
      policy: safe.policy,
    },
    provenanceAndUncertainty: {
      receipt: safe.receipt,
      freshness: safe.freshness,
      uncertainty,
      redactionsApplied: preRedacted.redactionCount,
      redactedPaths: preRedacted.redactedPaths,
      sourceRefs: [...allProvenanceRefs],
    },
  };
}

/**
 * Converts a typed, budgeted, pre-redacted BudgetedActiveContextSelection into
 * a deterministic prompt representation ONLY at the final model inference boundary.
 */
export function renderInferenceContextFromBundle(
  selection: BudgetedActiveContextSelection
): string {
  const sections: string[] = [
    `[CONTEXT_CONTRACT=${selection.contractVersion} tenant=${selection.tenantId} contextId=${selection.contextId}]`,
    `=== 1. CURRENT WORK & OBJECTIVE CHAIN ===`,
    JSON.stringify(selection.workAndObjectives),
    `=== 2. CANONICAL ENTITIES & RELATIONSHIPS ===`,
    JSON.stringify(selection.canonicalEntities),
    `=== 3. SIGNALS & KPI EVIDENCE ===`,
    JSON.stringify(selection.signalsAndKpiEvidence),
    `=== 4. KNOWLEDGE & CONTINUITY ===`,
    JSON.stringify(selection.knowledgeAndContinuity),
    `=== 5. CAPABILITIES & POLICY ===`,
    JSON.stringify(selection.capabilitiesAndPolicy),
    `=== 6. PROVENANCE, FRESHNESS & UNCERTAINTY ===`,
    JSON.stringify(selection.provenanceAndUncertainty),
  ];
  return sections.join("\n");
}
