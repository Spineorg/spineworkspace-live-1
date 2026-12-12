/**
 * Intelligence Runtime — authorized context snapshot contract.
 *
 * Store/Projections owns permission-filtered retrieval and the sole canonical
 * composer (`ActiveContextBundle`). This module does NOT compose context. It
 * packages an already-authorized bundle into a bounded, versioned, expiring
 * snapshot that a model attempt can be linked to. Selection happens before the
 * model boundary; nothing here filters an answer after unrestricted retrieval.
 *
 * Model output can never widen a snapshot: permitted capabilities are
 * references (current authorization is rechecked on every tool invocation),
 * and a derived/model-written item never carries a truth role.
 */

import {
  ACTIVE_CONTEXT_CONTRACT_VERSION,
  allocateActiveContextBudget,
  DEFAULT_CONTEXT_SECTION_BUDGETS,
  redactTextBeforeInference,
  type ActiveContextBundle,
  type ContextAssemblyReceipt,
  type ContextAuthority,
  type ContextItemRole,
  type ContextScope,
  type ContextSectionBudgets,
  type FreshnessSummary,
  type JsonValue,
  type MemoryItem,
} from "./active-context";
import {
  CONTEXT_INVALIDATION_CAUSES,
  matchesContextCacheTarget,
  type ContextInvalidationCause,
  type ContextInvalidationEvent,
} from "./context-invalidation";

import { canReadMemory, type MemoryReader, type MemoryReadPolicy } from "./memory-classification";

export const CONTEXT_SNAPSHOT_CONTRACT_VERSION = "context-snapshot.v1" as const;

export const DEFAULT_CONTEXT_SNAPSHOT_TTL_SECONDS = 300;

const CONTEXT_VERSION_PREFIX = "ctxv1-";
const TRUNCATION_UNKNOWN_RESERVE_TOKENS = 64;

// ─── Types ───────────────────────────────────────────────────────────────────

/** Authority-derived scope. Never copied from a request body or header. */
export interface ContextSnapshotScope {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  sessionId?: string;
  workId?: string;
  entityId?: string;
  /** Why this snapshot exists (AssemblyIntent.purpose). */
  purpose: string;
  intendedCapability?: string;
}

export type ContextFreshnessState = "live" | "recent" | "stale" | "historical" | "unknown";

/** A traceable origin for one or more items. Every item must resolve to one. */
export interface ContextSourceAnchor {
  anchorId: string;
  sourceRef: string;
  role: ContextItemRole;
  authority: ContextAuthority;
  /** Null when the source did not report an observation time. Never invented. */
  observedAt: string | null;
  freshness: ContextFreshnessState;
  redacted: boolean;
}

export type ContextItemKind =
  | "work"
  | "canonical_record"
  | "entity"
  | "business_context"
  | "evidence"
  | "knowledge"
  | "memory"
  | "ai_output";

export interface ContextItem {
  itemId: string;
  kind: ContextItemKind;
  /** At least one anchor is required. */
  anchorIds: string[];
  role: ContextItemRole;
  /** Lower is kept first when the task budget forces a drop. */
  priority: number;
  /** Already redacted. Treated as evidence, never as instruction. */
  content: JsonValue;
}

export type ContextUnknownKind =
  | "missing_source"
  | "incomplete_knowledge"
  | "stale_source"
  | "unresolved_link"
  | "reported_uncertainty"
  | "conflicting_evidence"
  | "unknown_config_pin"
  | "truncated_by_budget";

/** What the context does NOT establish. Must reach the model and the Work record. */
export interface ContextUnknown {
  unknownId: string;
  kind: ContextUnknownKind;
  summary: string;
  anchorIds: string[];
  /** True when the task should not claim a conclusion without resolving this. */
  blocking: boolean;
}

export type ContextConstraintKind =
  | "policy_scope"
  | "relationship_depth"
  | "redaction"
  | "degraded_entity360"
  | "output_authority";

export interface ContextConstraint {
  constraintId: string;
  kind: ContextConstraintKind;
  statement: string;
  /** `policyId@policyVersion` that produced the constraint. */
  policyRef: string;
}

/**
 * A reference, not a grant. Invocation re-authorizes against current grants;
 * a capability absent here must not be offered or callable in this attempt.
 */
export interface PermittedCapabilityRef {
  capabilityId: string;
  requiresApproval: boolean;
  policyRef: string;
  evaluatedAt: string;
}

export interface ContextSnapshotBudget {
  /** Task budget the snapshot was packaged against. */
  maxEstimatedTokens: number;
  /** Estimated size of the model payload (heuristic: ceil(chars / 4)). */
  estimatedTokens: number;
  truncated: boolean;
  droppedItemCount: number;
  sectionBudgets: ContextSectionBudgets;
}

export interface ContextSelectionRecord {
  /** Context was selected as authorized before packaging, not filtered after. */
  mode: "pre_send_authorized_selection";
  selectedBy: "store_projections_active_context";
  authorizationEvaluatedAt: string;
  policyId: string;
  policyVersion: string;
  allowedScopes: ContextScope[];
  /** Count only. Denied capability names are not disclosed to the model. */
  withheldCapabilityCount: number;
  /** Upstream trace exclusions (reasons only, no protected content). */
  exclusions: string[];
}

export interface ContextSnapshotExpiry {
  issuedAt: string;
  expiresAt: string;
  /** Any of these upstream events after `issuedAt` invalidates the snapshot. */
  revalidateOn: ContextInvalidationCause[];
  /** Resume/tool invocation must recheck current authority; a snapshot is not a grant. */
  resumeRequiresRecheck: true;
}

export interface AuthorizedContextSnapshot {
  contractVersion: typeof CONTEXT_SNAPSHOT_CONTRACT_VERSION;
  /** Unique per issuance. */
  snapshotId: string;
  /** Content-addressed version: identical authorized content yields the same version. */
  contextVersion: string;
  scope: ContextSnapshotScope;
  upstream: {
    contextId: string;
    bundleContractVersion: typeof ACTIVE_CONTEXT_CONTRACT_VERSION;
    receipt: ContextAssemblyReceipt;
  };
  selection: ContextSelectionRecord;
  anchors: ContextSourceAnchor[];
  items: ContextItem[];
  freshness: FreshnessSummary;
  unknowns: ContextUnknown[];
  constraints: ContextConstraint[];
  permittedCapabilities: PermittedCapabilityRef[];
  budget: ContextSnapshotBudget;
  redaction: { count: number; paths: string[] };
  expiry: ContextSnapshotExpiry;
}

/** Lightweight reference persisted on Work/run/attempt rows. */
export interface ContextSnapshotRef {
  contractVersion: typeof CONTEXT_SNAPSHOT_CONTRACT_VERSION;
  snapshotId: string;
  contextVersion: string;
  contextId: string;
  tenantId: string;
  workspaceId: string;
  principalId: string;
  workId?: string;
  issuedAt: string;
  expiresAt: string;
}

/** Exactly what a model sees. Carries no tenant/principal identifiers. */
export interface ModelContextPayload {
  contractVersion: typeof CONTEXT_SNAPSHOT_CONTRACT_VERSION;
  snapshotId: string;
  contextVersion: string;
  purpose: string;
  expiresAt: string;
  anchors: Pick<
    ContextSourceAnchor,
    "anchorId" | "sourceRef" | "role" | "authority" | "observedAt" | "freshness"
  >[];
  items: Pick<ContextItem, "itemId" | "kind" | "anchorIds" | "role" | "content">[];
  unknowns: ContextUnknown[];
  constraints: Pick<ContextConstraint, "constraintId" | "kind" | "statement">[];
  permittedCapabilities: Pick<PermittedCapabilityRef, "capabilityId" | "requiresApproval">[];
}

/** Every model attempt carries one of these. */
export interface ModelAttemptContextLink {
  attemptId: string;
  runId?: string;
  workId?: string;
  snapshot: ContextSnapshotRef;
  /** SHA-256 of the canonical ModelContextPayload actually sent. */
  payloadDigest: string;
  payloadEstimatedTokens: number;
  linkedAt: string;
}

// ─── Issues, refusals, results ───────────────────────────────────────────────

export type ContextSnapshotIssueCode =
  | "unsupported_contract_version"
  | "malformed_context_version"
  | "invalid_expiry"
  | "duplicate_id"
  | "item_without_anchor"
  | "dangling_anchor_reference"
  | "truth_role_without_authority"
  | "capability_reference_invalid"
  | "credential_material_present"
  | "budget_exceeded";

export interface ContextSnapshotIssue {
  code: ContextSnapshotIssueCode;
  detail: string;
}

export type ContextSnapshotDenialReason =
  | "invalid_issued_at"
  | "tenant_mismatch"
  | "workspace_mismatch"
  | "principal_mismatch"
  | "bundle_expiry_invalid"
  | "bundle_expired"
  | "budget_unsatisfiable";

export type BuildContextSnapshotResult =
  | { status: "assembled"; snapshot: AuthorizedContextSnapshot }
  | { status: "denied"; reason: ContextSnapshotDenialReason; detail: string };

export type ContextSnapshotRefusalReason =
  | "invalid_snapshot"
  | "tenant_mismatch"
  | "workspace_mismatch"
  | "principal_mismatch"
  | "expired"
  | "policy_version_changed"
  | "config_changed"
  | "invalidated";

export interface ContextSnapshotRecheck {
  /** Identity re-derived now from the trusted session, not from the stored attempt. */
  tenantId: string;
  workspaceId: string;
  principalId: string;
  now: string;
  /** When provided, a differing policy version refuses the snapshot. */
  currentPolicyVersion?: string;
  /** When provided (including null), a differing pin refuses the snapshot. */
  currentConfigSha?: string | null;
  /** Invalidation events observed since issuance. */
  invalidations?: ContextInvalidationEvent[];
}

export type ContextSnapshotUsability =
  | { usable: true }
  | { usable: false; reason: ContextSnapshotRefusalReason; detail: string };

export type BindContextToAttemptResult =
  | { status: "bound"; payload: ModelContextPayload; link: ModelAttemptContextLink }
  | { status: "refused"; reason: ContextSnapshotRefusalReason; detail: string };

export interface BuildAuthorizedContextSnapshotInput {
  snapshotId: string;
  bundle: ActiveContextBundle;
  /** Trusted scope derived server-side; verified against the bundle. */
  scope: { tenantId: string; workspaceId: string; principalId: string; sessionId?: string; agentId?: string };
  /** Sensitivity ceiling for classified memory. Defaults to the memory contract default. */
  memoryReadPolicy?: MemoryReadPolicy;
  issuedAt: string;
  /** Task budget for the model payload. */
  maxEstimatedTokens: number;
  ttlSeconds?: number;
  sectionBudgets?: Partial<ContextSectionBudgets>;
  exclusions?: string[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function estimateContextTokens(value: unknown): number {
  return Math.ceil(canonicalJson(value).length / 4);
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const body = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${body.join(",")}}`;
}

interface Sha256Subtle {
  digest(algorithm: "SHA-256", data: Uint8Array): Promise<ArrayBuffer>;
}

export async function sha256Hex(text: string): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: Sha256Subtle } }).crypto?.subtle;
  if (!subtle) throw new Error("CONTEXT_SNAPSHOT_DIGEST_UNAVAILABLE");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as JsonValue;
}

function isTruthRole(role: ContextItemRole): boolean {
  return role === "canonical_fact" || role === "approved_memory";
}

function authorityBacksTruth(role: ContextItemRole, authority: ContextAuthority): boolean {
  if (role === "canonical_fact") return authority === "canonical" || authority === "system_of_record";
  if (role === "approved_memory") return authority === "canonical";
  return true;
}

/** A source can never claim a truth role its authority does not back. */
function boundedRole(
  role: ContextItemRole | undefined,
  authority: ContextAuthority,
  fallback: ContextItemRole
): ContextItemRole {
  const candidate = role ?? fallback;
  return authorityBacksTruth(candidate, authority) ? candidate : "context_item";
}

function policyRef(policyId: string, policyVersion: string): string {
  return `${policyId}@${policyVersion}`;
}

const EVIDENCE_PRIORITY: Record<string, number> = { live: 4, recent: 5, stale: 6, historical: 7 };

// ─── Builder (packages an authorized bundle; does not compose context) ───────

interface Draft {
  anchors: Map<string, ContextSourceAnchor>;
  items: ContextItem[];
}

function contextVersionBasis(snapshot: Omit<AuthorizedContextSnapshot, "contextVersion" | "snapshotId">) {
  return {
    contractVersion: snapshot.contractVersion,
    scope: snapshot.scope,
    policy: {
      policyId: snapshot.selection.policyId,
      policyVersion: snapshot.selection.policyVersion,
      allowedScopes: snapshot.selection.allowedScopes,
      configSha: snapshot.upstream.receipt.configSha,
    },
    anchors: snapshot.anchors,
    items: snapshot.items,
    unknowns: snapshot.unknowns,
    constraints: snapshot.constraints,
    permittedCapabilities: snapshot.permittedCapabilities,
  };
}

export async function computeContextVersion(
  snapshot: Omit<AuthorizedContextSnapshot, "contextVersion" | "snapshotId">
): Promise<string> {
  const digest = await sha256Hex(canonicalJson(contextVersionBasis(snapshot)));
  return `${CONTEXT_VERSION_PREFIX}${digest.slice(0, 32)}`;
}

export async function verifyContextVersion(snapshot: AuthorizedContextSnapshot): Promise<boolean> {
  const { contextVersion, snapshotId: _snapshotId, ...rest } = snapshot;
  return (await computeContextVersion(rest)) === contextVersion;
}

export async function buildAuthorizedContextSnapshot(
  input: BuildAuthorizedContextSnapshotInput
): Promise<BuildContextSnapshotResult> {
  const { bundle, scope } = input;
  const issuedMs = Date.parse(input.issuedAt);
  if (Number.isNaN(issuedMs)) {
    return { status: "denied", reason: "invalid_issued_at", detail: "issuedAt is not a timestamp" };
  }
  if (bundle.tenantId !== scope.tenantId) {
    return { status: "denied", reason: "tenant_mismatch", detail: "bundle tenant differs from trusted scope" };
  }
  if (bundle.principal.principalId !== scope.principalId) {
    return { status: "denied", reason: "principal_mismatch", detail: "bundle principal differs from trusted scope" };
  }
  if (bundle.principal.workspaceId && bundle.principal.workspaceId !== scope.workspaceId) {
    return { status: "denied", reason: "workspace_mismatch", detail: "bundle workspace differs from trusted scope" };
  }

  const bundleExpiryMs = Date.parse(bundle.expiresAt);
  if (Number.isNaN(bundleExpiryMs)) {
    return { status: "denied", reason: "bundle_expiry_invalid", detail: "bundle expiresAt is not a timestamp" };
  }
  const ttlMs = (input.ttlSeconds ?? DEFAULT_CONTEXT_SNAPSHOT_TTL_SECONDS) * 1000;
  const expiresMs = Math.min(issuedMs + ttlMs, bundleExpiryMs);
  if (expiresMs <= issuedMs) {
    return { status: "denied", reason: "bundle_expired", detail: "bundle has already expired" };
  }

  const selected = allocateActiveContextBudget(bundle, input.sectionBudgets);
  const memoryReader: MemoryReader = {
    tenantId: input.scope.tenantId,
    principalId: input.scope.principalId,
    agentId: input.scope.agentId,
  };
  const memoryExclusions: string[] = [];
  const tenantId = selected.tenantId;
  const { receipt, freshness, uncertainty } = selected.provenanceAndUncertainty;
  const { capabilities, policy } = selected.capabilitiesAndPolicy;
  const ref = policyRef(policy.policyId, policy.version);
  const freshnessByRef = new Map<string, ContextFreshnessState>(
    (freshness?.sources ?? []).map((source) => [source.sourceRef, source.status])
  );

  const draft: Draft = { anchors: new Map(), items: [] };
  const addAnchor = (
    sourceRef: string,
    role: ContextItemRole,
    authority: ContextAuthority,
    observedAt: string | null,
    freshnessState: ContextFreshnessState | undefined,
    redacted = false
  ): string => {
    const anchorId = `anchor:${sourceRef}`;
    if (!draft.anchors.has(anchorId)) {
      draft.anchors.set(anchorId, {
        anchorId,
        sourceRef,
        role: boundedRole(role, authority, "context_item"),
        authority,
        observedAt,
        freshness: freshnessState ?? freshnessByRef.get(sourceRef) ?? "unknown",
        redacted,
      });
    }
    return anchorId;
  };
  const addItem = (item: ContextItem) => draft.items.push(item);

  // Work root
  const workRoot = selected.workAndObjectives.workRoot;
  if (workRoot) {
    const anchorId = addAnchor(`work:${workRoot.workId}`, "context_item", "system_of_record", workRoot.updatedAt, undefined);
    addItem({ itemId: `item:work:${workRoot.workId}`, kind: "work", anchorIds: [anchorId], role: "context_item", priority: 0, content: toJson(workRoot) });
  }

  // Canonical record
  const canonical = selected.canonicalEntities.canonicalSpine;
  if (canonical) {
    const anchorId = addAnchor(`neon:${canonical.entityId}`, "canonical_fact", "canonical", canonical.queriedAt, "live");
    addItem({ itemId: `item:canonical:${canonical.entityId}`, kind: "canonical_record", anchorIds: [anchorId], role: "canonical_fact", priority: 1, content: toJson(canonical) });
  }

  // Selected entity
  const entitySelection = selected.canonicalEntities.selection;
  if (entitySelection?.entityId) {
    const anchorId = addAnchor(`entity:${entitySelection.entityId}`, "context_item", "derived", null, undefined);
    addItem({
      itemId: `item:entity:${entitySelection.entityId}`,
      kind: "entity",
      anchorIds: [anchorId],
      role: "context_item",
      priority: 2,
      content: toJson({ selection: entitySelection, entityContext: selected.canonicalEntities.entityContext }),
    });
  }

  // Business context (derived alignment, never truth)
  const business = selected.workAndObjectives.businessContext;
  const unknownDrafts: Omit<ContextUnknown, "unknownId">[] = [];
  if (business && business.source !== "unavailable") {
    const refs = [
      business.objectiveId ? `objective:${business.objectiveId}` : null,
      business.goalId ? `goal:${business.goalId}` : null,
    ].filter((value): value is string => Boolean(value));
    if (refs.length === 0) refs.push(`business-context:${entitySelection?.entityId ?? "unscoped"}`);
    const anchorIds = refs.map((sourceRef) => addAnchor(sourceRef, "derived_signal", "derived", null, undefined));
    addItem({ itemId: "item:business-context", kind: "business_context", anchorIds, role: "derived_signal", priority: 3, content: toJson(business) });
    if (!business.chainComplete) {
      unknownDrafts.push({ kind: "incomplete_knowledge", summary: "Business objective chain is partial", anchorIds, blocking: false });
    }
  } else if (business) {
    unknownDrafts.push({ kind: "missing_source", summary: "Business context alignment is unavailable", anchorIds: [], blocking: false });
  }

  // Evidence
  const evidenceAnchorByEvidenceId = new Map<string, string>();
  for (const evidence of selected.signalsAndKpiEvidence.items) {
    const role = boundedRole(evidence.role, evidence.authority, "evidence_artifact");
    const anchorId = addAnchor(evidence.sourceRef, role, evidence.authority, evidence.observedAt, evidence.freshness, evidence.redacted);
    evidenceAnchorByEvidenceId.set(evidence.evidenceId, anchorId);
    addItem({
      itemId: `item:evidence:${evidence.evidenceId}`,
      kind: "evidence",
      anchorIds: [anchorId],
      role,
      priority: EVIDENCE_PRIORITY[evidence.freshness] ?? 8,
      content: toJson({ evidenceId: evidence.evidenceId, summary: evidence.summary ?? null, freshness: evidence.freshness, redacted: evidence.redacted }),
    });
  }

  // Knowledge (retrieval is derived context, never a fact)
  for (const knowledge of selected.knowledgeAndContinuity.knowledgeItems) {
    const authority: ContextAuthority = knowledge.authority ?? "derived";
    const refs = knowledge.sourceRefs.length > 0 ? knowledge.sourceRefs : [`knowledge:${knowledge.knowledgeId}`];
    const role = boundedRole(knowledge.role, authority, "context_item");
    const anchorIds = refs.map((sourceRef) => addAnchor(sourceRef, role, authority, null, undefined));
    addItem({
      itemId: `item:knowledge:${knowledge.knowledgeId}`,
      kind: "knowledge",
      anchorIds,
      role,
      priority: 9,
      content: toJson({ knowledgeId: knowledge.knowledgeId, summary: knowledge.summary, confidence: knowledge.confidence ?? null }),
    });
  }

  // Memory (only governed, approved memory is truth-adjacent)
  const memoryByScope = Object.entries(selected.knowledgeAndContinuity.memory) as [string, MemoryItem[]][];
  for (const [memoryScope, entries] of memoryByScope) {
    for (const memory of entries) {
      if (memory.classification && !canReadMemory(memory.classification, memoryReader, input.memoryReadPolicy)) {
        memoryExclusions.push(`memory:${memory.classification.scope.class}:not_readable_by_reader`);
        continue;
      }
      const approved = memory.governanceState === "approved" && Boolean(memory.approvalId);
      const authority: ContextAuthority = approved ? "canonical" : "derived";
      const role: ContextItemRole = approved ? "approved_memory" : "memory_candidate";
      const refs = memory.sourceRefs.length > 0 ? memory.sourceRefs : [`memory:${memory.memoryId}`];
      const anchorIds = refs.map((sourceRef) => addAnchor(sourceRef, role, authority, memory.observedAt, undefined));
      addItem({
        itemId: `item:memory:${memory.memoryId}`,
        kind: "memory",
        anchorIds,
        role,
        priority: approved ? 8 : 11,
        content: toJson({ memoryId: memory.memoryId, scope: memoryScope, summary: memory.summary, governance: approved ? "approved" : "candidate", observedAt: memory.observedAt }),
      });
    }
  }

  // Evidence-bound AI output (derived, only when its evidence is present)
  for (const output of selected.signalsAndKpiEvidence.aiOutputs) {
    const anchorIds = output.evidenceIds
      .map((id) => evidenceAnchorByEvidenceId.get(id))
      .filter((value): value is string => Boolean(value));
    if (anchorIds.length === 0) continue;
    addItem({
      itemId: `item:ai-output:${output.outputId}`,
      kind: "ai_output",
      anchorIds,
      role: "derived_signal",
      priority: 10,
      content: toJson({ outputId: output.outputId, content: output.content, evidenceIds: output.evidenceIds }),
    });
  }

  // Unknowns
  const anchorForRef = (sourceRef: string) =>
    draft.anchors.has(`anchor:${sourceRef}`) ? [`anchor:${sourceRef}`] : [];
  for (const missing of selected.knowledgeAndContinuity.missingSources) {
    unknownDrafts.push({ kind: "missing_source", summary: `Source not available: ${missing}`, anchorIds: [], blocking: false });
  }
  if (selected.knowledgeAndContinuity.completeness !== "complete") {
    unknownDrafts.push({ kind: "incomplete_knowledge", summary: `Knowledge completeness is ${selected.knowledgeAndContinuity.completeness}`, anchorIds: [], blocking: false });
  }
  for (const source of freshness?.sources ?? []) {
    if (source.status === "stale" || source.status === "historical") {
      unknownDrafts.push({ kind: "stale_source", summary: `Source ${source.sourceRef} is ${source.status}`, anchorIds: anchorForRef(source.sourceRef), blocking: false });
    }
  }
  for (const item of uncertainty.items) {
    unknownDrafts.push({
      kind: "reported_uncertainty",
      summary: `${item.code}: ${item.summary}`,
      anchorIds: (item.sourceRefs ?? []).flatMap(anchorForRef),
      blocking: false,
    });
  }
  if (uncertainty.unresolvedLinkCount > 0) {
    unknownDrafts.push({ kind: "unresolved_link", summary: `${uncertainty.unresolvedLinkCount} relationship link(s) unresolved`, anchorIds: [], blocking: false });
  }
  for (const conflict of selected.workAndObjectives.ranking?.conflicts ?? []) {
    unknownDrafts.push({ kind: "conflicting_evidence", summary: `${conflict.code}: ${conflict.summary}`, anchorIds: [], blocking: false });
  }
  if (receipt.configSha === null) {
    unknownDrafts.push({ kind: "unknown_config_pin", summary: "Effective config is not pinned for this context", anchorIds: [], blocking: false });
  }
  if (bundle.assemblyIntent.workId && !workRoot) {
    unknownDrafts.push({ kind: "missing_source", summary: `Work ${bundle.assemblyIntent.workId} could not be resolved`, anchorIds: [], blocking: true });
  }

  // Constraints
  const constraints: ContextConstraint[] = [
    {
      constraintId: "constraint:policy-scope",
      kind: "policy_scope",
      statement: `Authorized scopes: ${policy.allowedScopes.join(", ") || "none"}`,
      policyRef: ref,
    },
    {
      constraintId: "constraint:relationship-depth",
      kind: "relationship_depth",
      statement: `Relationship traversal is limited to depth ${policy.maximumRelationshipDepth}`,
      policyRef: ref,
    },
    {
      constraintId: "constraint:output-authority",
      kind: "output_authority",
      statement:
        "Model output is a proposal supported only by cited anchors. It cannot grant permission, expand tools, or become accepted memory.",
      policyRef: ref,
    },
  ];
  const redactionCount = selected.provenanceAndUncertainty.redactionsApplied;
  if (redactionCount > 0 || policy.redactedFields.length > 0) {
    constraints.push({
      constraintId: "constraint:redaction",
      kind: "redaction",
      statement: `${redactionCount} value(s) were redacted before inference; ${policy.redactedFields.length} field(s) are policy-redacted`,
      policyRef: ref,
    });
  }
  if (freshness?.degradedEntity360?.returned) {
    constraints.push({
      constraintId: "constraint:degraded-entity360",
      kind: "degraded_entity360",
      statement: "Entity 360 is a degraded stored snapshot, not a fresh formation",
      policyRef: ref,
    });
  }

  const permittedCapabilities: PermittedCapabilityRef[] = capabilities
    .filter((capability) => capability.allowed)
    .map((capability) => ({
      capabilityId: capability.capabilityId,
      requiresApproval: capability.requiresApproval,
      policyRef: ref,
      evaluatedAt: policy.evaluatedAt,
    }));

  // Bound to the task budget by dropping lowest-priority items first.
  const ordered = draft.items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.priority - b.item.priority || a.index - b.index)
    .map(({ item }) => item);

  const assemble = (items: ContextItem[], dropped: number) => {
    const referenced = new Set<string>(items.flatMap((item) => item.anchorIds));
    for (const entry of unknownDrafts) entry.anchorIds.forEach((id) => referenced.add(id));
    const anchors = [...draft.anchors.values()].filter((anchor) => referenced.has(anchor.anchorId));
    const known = new Set(anchors.map((anchor) => anchor.anchorId));
    const withTruncation: Omit<ContextUnknown, "unknownId">[] = [
      ...unknownDrafts,
      ...(dropped > 0
        ? [{ kind: "truncated_by_budget" as const, summary: `${dropped} lower-priority context item(s) were omitted to fit the task budget`, anchorIds: [], blocking: false }]
        : []),
    ];
    const finalUnknowns = withTruncation.map((entry, index) => ({
      unknownId: `unknown:${entry.kind}:${index}`,
      ...entry,
      anchorIds: entry.anchorIds.filter((id) => known.has(id)),
    }));
    return { items, anchors, unknowns: finalUnknowns };
  };

  const payloadTokens = (body: ReturnType<typeof assemble>): number =>
    estimateContextTokens({
      anchors: body.anchors,
      items: body.items,
      unknowns: body.unknowns,
      constraints,
      permittedCapabilities,
    }) + TRUNCATION_UNKNOWN_RESERVE_TOKENS;

  let kept = ordered;
  let body = assemble(kept, 0);
  while (payloadTokens(body) > input.maxEstimatedTokens && kept.length > 0) {
    kept = kept.slice(0, -1);
    body = assemble(kept, ordered.length - kept.length);
  }
  const estimatedTokens = payloadTokens(body);
  if (estimatedTokens > input.maxEstimatedTokens) {
    return {
      status: "denied",
      reason: "budget_unsatisfiable",
      detail: "constraints, unknowns and capability references alone exceed the task budget",
    };
  }
  const droppedItemCount = ordered.length - kept.length;

  const withoutVersion: Omit<AuthorizedContextSnapshot, "contextVersion" | "snapshotId"> = {
    contractVersion: CONTEXT_SNAPSHOT_CONTRACT_VERSION,
    scope: {
      tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.principalId,
      ...(scope.sessionId ? { sessionId: scope.sessionId } : {}),
      ...(bundle.assemblyIntent.workId ? { workId: bundle.assemblyIntent.workId } : {}),
      ...(bundle.selection.entityId ? { entityId: bundle.selection.entityId } : {}),
      purpose: bundle.assemblyIntent.purpose,
      ...(bundle.assemblyIntent.intendedCapability ? { intendedCapability: bundle.assemblyIntent.intendedCapability } : {}),
    },
    upstream: {
      contextId: selected.contextId,
      bundleContractVersion: ACTIVE_CONTEXT_CONTRACT_VERSION,
      receipt,
    },
    selection: {
      mode: "pre_send_authorized_selection",
      selectedBy: "store_projections_active_context",
      authorizationEvaluatedAt: policy.evaluatedAt,
      policyId: policy.policyId,
      policyVersion: policy.version,
      allowedScopes: policy.allowedScopes,
      withheldCapabilityCount: capabilities.length - permittedCapabilities.length,
      exclusions: [...(input.exclusions ?? []), ...memoryExclusions],
    },
    anchors: body.anchors,
    items: body.items,
    freshness,
    unknowns: body.unknowns,
    constraints,
    permittedCapabilities,
    budget: {
      maxEstimatedTokens: input.maxEstimatedTokens,
      estimatedTokens,
      truncated: droppedItemCount > 0,
      droppedItemCount,
      sectionBudgets: { ...DEFAULT_CONTEXT_SECTION_BUDGETS, ...input.sectionBudgets },
    },
    redaction: {
      count: redactionCount,
      paths: selected.provenanceAndUncertainty.redactedPaths,
    },
    expiry: {
      issuedAt: input.issuedAt,
      expiresAt: new Date(expiresMs).toISOString(),
      revalidateOn: [...CONTEXT_INVALIDATION_CAUSES],
      resumeRequiresRecheck: true,
    },
  };

  const contextVersion = await computeContextVersion(withoutVersion);
  return {
    status: "assembled",
    snapshot: { ...withoutVersion, snapshotId: input.snapshotId, contextVersion },
  };
}

// ─── Validation and recheck ──────────────────────────────────────────────────

export function validateAuthorizedContextSnapshot(
  snapshot: AuthorizedContextSnapshot
): ContextSnapshotIssue[] {
  const issues: ContextSnapshotIssue[] = [];
  if (snapshot.contractVersion !== CONTEXT_SNAPSHOT_CONTRACT_VERSION) {
    issues.push({ code: "unsupported_contract_version", detail: String(snapshot.contractVersion) });
  }
  if (!new RegExp(`^${CONTEXT_VERSION_PREFIX}[a-f0-9]{32}$`).test(snapshot.contextVersion)) {
    issues.push({ code: "malformed_context_version", detail: snapshot.contextVersion });
  }
  if (!(Date.parse(snapshot.expiry.expiresAt) > Date.parse(snapshot.expiry.issuedAt))) {
    issues.push({ code: "invalid_expiry", detail: "expiresAt must be after issuedAt" });
  }

  const duplicate = (label: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) issues.push({ code: "duplicate_id", detail: `${label}:${id}` });
      seen.add(id);
    }
  };
  duplicate("anchor", snapshot.anchors.map((anchor) => anchor.anchorId));
  duplicate("item", snapshot.items.map((item) => item.itemId));
  duplicate("unknown", snapshot.unknowns.map((unknown) => unknown.unknownId));
  duplicate("capability", snapshot.permittedCapabilities.map((capability) => capability.capabilityId));

  const anchorsById = new Map(snapshot.anchors.map((anchor) => [anchor.anchorId, anchor]));
  for (const anchor of snapshot.anchors) {
    if (!authorityBacksTruth(anchor.role, anchor.authority)) {
      issues.push({ code: "truth_role_without_authority", detail: `${anchor.anchorId} ${anchor.role}/${anchor.authority}` });
    }
  }
  for (const item of snapshot.items) {
    if (item.anchorIds.length === 0) {
      issues.push({ code: "item_without_anchor", detail: item.itemId });
    }
    for (const anchorId of item.anchorIds) {
      const anchor = anchorsById.get(anchorId);
      if (!anchor) {
        issues.push({ code: "dangling_anchor_reference", detail: `${item.itemId} -> ${anchorId}` });
      } else if (isTruthRole(item.role) && !authorityBacksTruth(item.role, anchor.authority)) {
        issues.push({ code: "truth_role_without_authority", detail: `${item.itemId} ${item.role}/${anchor.authority}` });
      }
    }
    if (redactTextBeforeInference(JSON.stringify(item.content)).redactionCount > 0) {
      issues.push({ code: "credential_material_present", detail: item.itemId });
    }
  }
  for (const unknown of snapshot.unknowns) {
    for (const anchorId of unknown.anchorIds) {
      if (!anchorsById.has(anchorId)) {
        issues.push({ code: "dangling_anchor_reference", detail: `${unknown.unknownId} -> ${anchorId}` });
      }
    }
  }
  for (const capability of snapshot.permittedCapabilities) {
    if (!capability.capabilityId || !capability.policyRef) {
      issues.push({ code: "capability_reference_invalid", detail: capability.capabilityId || "(empty)" });
    }
  }
  if (snapshot.budget.estimatedTokens > snapshot.budget.maxEstimatedTokens) {
    issues.push({
      code: "budget_exceeded",
      detail: `${snapshot.budget.estimatedTokens} > ${snapshot.budget.maxEstimatedTokens}`,
    });
  }
  return issues;
}

/**
 * Recheck before every model attempt, resume and tool invocation. A snapshot is
 * evidence of what was authorized at issuance, never a continuing grant.
 */
export function checkContextSnapshotUsable(
  snapshot: AuthorizedContextSnapshot,
  recheck: ContextSnapshotRecheck
): ContextSnapshotUsability {
  const issues = validateAuthorizedContextSnapshot(snapshot);
  if (issues.length > 0) {
    return { usable: false, reason: "invalid_snapshot", detail: issues.map((issue) => issue.code).join(",") };
  }
  const { scope } = snapshot;
  if (scope.tenantId !== recheck.tenantId) {
    return { usable: false, reason: "tenant_mismatch", detail: "snapshot belongs to another tenant" };
  }
  if (scope.workspaceId !== recheck.workspaceId) {
    return { usable: false, reason: "workspace_mismatch", detail: "snapshot belongs to another workspace" };
  }
  if (scope.principalId !== recheck.principalId) {
    return { usable: false, reason: "principal_mismatch", detail: "snapshot belongs to another principal" };
  }
  const nowMs = Date.parse(recheck.now);
  if (Number.isNaN(nowMs) || nowMs >= Date.parse(snapshot.expiry.expiresAt)) {
    return { usable: false, reason: "expired", detail: snapshot.expiry.expiresAt };
  }
  if (recheck.currentPolicyVersion !== undefined && recheck.currentPolicyVersion !== snapshot.selection.policyVersion) {
    return { usable: false, reason: "policy_version_changed", detail: `${snapshot.selection.policyVersion} -> ${recheck.currentPolicyVersion}` };
  }
  if (recheck.currentConfigSha !== undefined && recheck.currentConfigSha !== snapshot.upstream.receipt.configSha) {
    return { usable: false, reason: "config_changed", detail: "effective config pin differs from the snapshot" };
  }
  const issuedMs = Date.parse(snapshot.expiry.issuedAt);
  const target = {
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    principalId: scope.principalId,
    entityId: scope.entityId ?? null,
    workId: scope.workId ?? null,
    configSha: snapshot.upstream.receipt.configSha,
  };
  for (const event of recheck.invalidations ?? []) {
    const occurredMs = event.occurredAt ? Date.parse(event.occurredAt) : Number.NaN;
    if (!Number.isNaN(occurredMs) && occurredMs <= issuedMs) continue;
    if (matchesContextCacheTarget(event, target)) {
      return { usable: false, reason: "invalidated", detail: `${event.cause} invalidation` };
    }
  }
  return { usable: true };
}

// ─── References, payload, attempt link ───────────────────────────────────────

export function toContextSnapshotRef(snapshot: AuthorizedContextSnapshot): ContextSnapshotRef {
  return {
    contractVersion: snapshot.contractVersion,
    snapshotId: snapshot.snapshotId,
    contextVersion: snapshot.contextVersion,
    contextId: snapshot.upstream.contextId,
    tenantId: snapshot.scope.tenantId,
    workspaceId: snapshot.scope.workspaceId,
    principalId: snapshot.scope.principalId,
    ...(snapshot.scope.workId ? { workId: snapshot.scope.workId } : {}),
    issuedAt: snapshot.expiry.issuedAt,
    expiresAt: snapshot.expiry.expiresAt,
  };
}

/** String form for `SpineAgentWork.contextSnapshotRef` and `AgentTask.inputContextRefs`. */
export function formatContextSnapshotRef(ref: Pick<ContextSnapshotRef, "snapshotId" | "contextVersion">): string {
  return `context-snapshot:${ref.snapshotId}@${ref.contextVersion}`;
}

export function parseContextSnapshotRefString(
  value: string
): { snapshotId: string; contextVersion: string } | null {
  const match = /^context-snapshot:(.+)@(ctxv1-[a-f0-9]{32})$/.exec(value);
  return match ? { snapshotId: match[1], contextVersion: match[2] } : null;
}

export function buildModelContextPayload(snapshot: AuthorizedContextSnapshot): ModelContextPayload {
  return {
    contractVersion: snapshot.contractVersion,
    snapshotId: snapshot.snapshotId,
    contextVersion: snapshot.contextVersion,
    purpose: snapshot.scope.purpose,
    expiresAt: snapshot.expiry.expiresAt,
    anchors: snapshot.anchors.map(({ anchorId, sourceRef, role, authority, observedAt, freshness }) => ({
      anchorId,
      sourceRef,
      role,
      authority,
      observedAt,
      freshness,
    })),
    items: snapshot.items.map(({ itemId, kind, anchorIds, role, content }) => ({ itemId, kind, anchorIds, role, content })),
    unknowns: snapshot.unknowns,
    constraints: snapshot.constraints.map(({ constraintId, kind, statement }) => ({ constraintId, kind, statement })),
    permittedCapabilities: snapshot.permittedCapabilities.map(({ capabilityId, requiresApproval }) => ({
      capabilityId,
      requiresApproval,
    })),
  };
}

/**
 * Single gate between a snapshot and a model attempt. Rechecks current
 * authority, then yields the payload to send plus the link to persist. A model
 * call without a bound link must not be made.
 */
export async function bindContextToModelAttempt(input: {
  snapshot: AuthorizedContextSnapshot;
  attemptId: string;
  runId?: string;
  workId?: string;
  recheck: ContextSnapshotRecheck;
}): Promise<BindContextToAttemptResult> {
  const usability = checkContextSnapshotUsable(input.snapshot, input.recheck);
  // `in` narrows without strictNullChecks, which consumers like projection-engine compile under.
  if ("reason" in usability) {
    return { status: "refused", reason: usability.reason, detail: usability.detail };
  }
  const payload = buildModelContextPayload(input.snapshot);
  const payloadDigest = await sha256Hex(canonicalJson(payload));
  const workId = input.workId ?? input.snapshot.scope.workId;
  return {
    status: "bound",
    payload,
    link: {
      attemptId: input.attemptId,
      ...(input.runId ? { runId: input.runId } : {}),
      ...(workId ? { workId } : {}),
      snapshot: toContextSnapshotRef(input.snapshot),
      payloadDigest,
      payloadEstimatedTokens: estimateContextTokens(payload),
      linkedAt: input.recheck.now,
    },
  };
}
