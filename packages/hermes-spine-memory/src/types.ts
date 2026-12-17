/**
 * Hermes Spine Memory — Core Types
 *
 * Types for:
 * - CouchDB connection configuration
 * - Namespace isolation across the three continuity domains
 * - Continuity Object schemas (Understanding Objects)
 * - Twin memory context switching
 */

import { z } from "zod";

// ─── CouchDB Connection ─────────────────────────────────────────────────────

export interface CouchDbConfig {
  url: string;
  username: string;
  password: string;
}

export interface CouchDbResponse {
  ok: boolean;
  id: string;
  rev: string;
}

// ─── Namespace Isolation ────────────────────────────────────────────────────

/**
 * The three continuity domains (ADR-2026-08-31-02).
 *
 * The canonical invariant is: shared business reality, separate participant
 * continuity, governed promotion. Each participant class therefore owns a
 * physically isolated namespace, and nothing crosses between them implicitly.
 *
 * - `org`      Business Context / Organizational Memory — shared organizational
 *              reality and durable knowledge. Subject: tenant.
 * - `personal` Personal Contextual Memory — the human's private continuity.
 *              Subject: user.
 * - `ai`       AI Continuity Memory — AI's own continuing working memory.
 *              Subject: the AI participant (a Twin, or a Spine Agent).
 *
 * `ai` is subject-addressed like the others, so a Twin and each Spine Agent get
 * distinct namespaces rather than sharing one AI pool.
 *
 * Before this split, AI continuity was stored inside `personal` — the human's
 * private namespace held its owner's notes *and* Twin's working state. That
 * conflation is what this type exists to prevent.
 */
export type MemoryScope = "personal" | "org" | "ai";

/** The subject segment used in a namespace path, per scope. */
export type MemorySubjectType = "user" | "tenant" | "agent";

export interface Namespace {
  scope: MemoryScope;
  /** The subject that owns this namespace: user id, tenant id, or AI participant id. */
  subjectId: string;
  /**
   * Full namespace string, always `{scope}:{subjectType}:{subjectId}`:
   * `personal:user:{userId}` · `org:tenant:{tenantId}` · `ai:agent:{agentId}`
   *
   * The grammar is uniform so a path always round-trips: parsing a path and
   * rebuilding the database name yields the same name `resolveNamespace`
   * produced.
   */
  path: string;
  /** Database name derived from namespace */
  dbName: string;
}

// ─── Core Document (all CouchDB docs inherit) ───────────────────────────────

export interface SpineDocument {
  _id: string;
  _rev?: string;
  _deleted?: boolean;
  _exp?: number; // TTL timestamp (seconds since epoch)
  type: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Continuity Object Types ────────────────────────────────────────────────

export type ContinuityObjectType =
  | "operational-realization"
  | "governance-outcome"
  | "deployment-lineage"
  | "customer-continuity-state"
  | "organizational-synthesis"
  | "continuity-transition";

export const ContinuityObjectTypeSchema = z.enum([
  "operational-realization",
  "governance-outcome",
  "deployment-lineage",
  "customer-continuity-state",
  "organizational-synthesis",
  "continuity-transition",
]);

// ─── Lineage & References ───────────────────────────────────────────────────

export interface LineageEntry {
  eventId: string;
  eventType: string;
  timestamp: string;
  source: string;
  /** Optional: how this entry contributed to the object */
  contribution?: string;
}

export interface ObjectReference {
  refType: "entity" | "document" | "session" | "task" | "decision" | "signal";
  refId: string;
  /** Optional human-readable label */
  label?: string;
}

// ─── Grounding (G-10 half two) ──────────────────────────────────────────────

/**
 * AI-continuity grounding on the continuity object model.
 *
 * These shapes MIRROR the canonical grounding contract in
 * `@spineworkspace/spine-schema` (`grounding.ts`: `BusinessContextRef`,
 * `GroundingState`). They are re-declared locally so hermes-spine-memory keeps
 * its zero-runtime-dependency footprint, and so the CRUD layer can carry the
 * fields without importing the whole schema barrel. The authoritative
 * staleness/invalidation logic lives in spine-schema; this package only
 * persists what was asserted against it.
 *
 * Every field is OPTIONAL / additive: a continuity object formed before the
 * business-context chain reached the surface simply omits the binding, and the
 * existing three-scope model is unchanged.
 *
 * FROZEN INVARIANT: binding a continuity item to business context never merges
 * it into canonical org truth — AI continuity remains a separate plane.
 */
export type GroundingFreshness = "live" | "recent" | "stale" | "historical" | "unknown";

/** What a continuity object was formed against in the Business Context Spine. */
export interface BusinessContextRef {
  objectiveId?: string;
  goalId?: string;
  kpiRefs?: string[];
  contextSnapshotId?: string;
  contextVersion?: number;
  /** ISO-8601 timestamp of when the object was formed against this context. */
  formedAgainstAt: string;
}

/**
 * Honest-degradation grounding state, reusing the freshness / chainComplete /
 * uncertainty vocabulary of `BusinessContextAlignment`.
 */
export interface GroundingState {
  freshness: GroundingFreshness;
  chainComplete: boolean;
  stale: boolean;
  uncertainty?: string[];
}

// ─── Continuity Object (Understanding Object) ───────────────────────────────

export interface ContinuityObject extends SpineDocument {
  type: ContinuityObjectType;
  /** Domain classification (e.g. "revenue", "product", "cs", "governance") */
  domain: string;
  /** Primary content payload — shape varies by type */
  content: unknown;
  /** Audit trail of events that formed this object */
  lineage: LineageEntry[];
  /** Cross-references to Spine entities, sessions, tasks, etc. */
  references: ObjectReference[];
  /** Namespace scope */
  scope: MemoryScope;
  /** User who owns or created this object */
  userId: string;
  /** Tenant/org identifier. Required for `org` scope. */
  tenantId?: string;
  /** AI participant identifier — a Twin or Spine Agent. Required for `ai` scope. */
  agentId?: string;
  /** Semantic version of the object schema */
  schemaVersion: string;
  /** Free-form tags for discovery */
  tags?: string[];
  /**
   * G-10 grounding: what business context this continuity object was formed
   * against. Optional/additive — omitted when no binding is known.
   */
  businessContextRef?: BusinessContextRef;
  /**
   * G-10 grounding: honest-degradation state of the binding above (fresh vs
   * stale, chain completeness, uncertainty markers). Optional/additive.
   */
  groundingState?: GroundingState;
}

// ─── Object Type-Specific Content Shapes (documentary, not enforced at runtime) ─

export interface OperationalRealizationContent {
  realization: string; // What was learned / achieved
  capability: string; // Which capability this advances
  evidence: string[]; // Supporting data points
  confidence: number; // 0.0–1.0
}

export interface GovernanceOutcomeContent {
  decision: string;
  rationale: string;
  approvedBy?: string;
  effectiveDate?: string;
  expirationDate?: string;
  status: "proposed" | "approved" | "rejected" | "superseded";
}

export interface DeploymentLineageContent {
  artifact: string; // What was deployed
  version: string;
  environment: string;
  deployedBy: string;
  rollbackHash?: string;
  verificationResults?: Record<string, unknown>;
}

export interface CustomerContinuityStateContent {
  customerId: string;
  healthScore: number;
  lastTouchpoint: string;
  activeRisks: string[];
  openOpportunities: string[];
  nextBestAction?: string;
}

export interface OrganizationalSynthesisContent {
  theme: string;
  insights: string[];
  recommendedActions: string[];
  stakeholderIds: string[];
  timeframe: { from: string; to: string };
}

export interface ContinuityTransitionContent {
  fromState: string;
  toState: string;
  trigger: string;
  impactedEntities: string[];
  handoffNotes?: string;
}

// ─── Mango Query Types ──────────────────────────────────────────────────────

export interface MangoSelector {
  [key: string]: unknown;
}

export interface MangoQueryOptions {
  sort?: Record<string, "asc" | "desc">[];
  limit?: number;
  skip?: number;
  use_index?: string;
  fields?: string[];
  bookmark?: string;
}

export interface MangoQueryResult<T> {
  docs: T[];
  bookmark?: string;
  warning?: string;
}

// ─── View Query Types ───────────────────────────────────────────────────────

export interface ViewQueryOptions {
  startkey?: unknown;
  endkey?: unknown;
  key?: unknown;
  keys?: unknown[];
  descending?: boolean;
  limit?: number;
  skip?: number;
  include_docs?: boolean;
}

export interface ViewQueryResult<T> {
  rows: Array<{
    id: string;
    key: unknown;
    value: unknown;
    doc?: T;
  }>;
  total_rows?: number;
  offset?: number;
}

// ─── Twin Memory Context ────────────────────────────────────────────────────

export interface TwinMemoryContext {
  /** Which memory namespace to query */
  scope: MemoryScope;
  /** User ID (always required — identifies who the Twin is acting for) */
  userId: string;
  /** Tenant ID (required for `org` scope) */
  tenantId?: string;
  /** AI participant ID (required for `ai` scope) */
  agentId?: string;
  /** Optional entity to scope within */
  entityId?: string;
  /** Optional domain filter */
  domain?: string;
  /** Maximum memories to load */
  limit?: number;
}

export interface TwinMemoryPayload {
  memories: ContinuityObject[];
  total: number;
  scope: MemoryScope;
  /** Whether a context switch occurred */
  switched: boolean;
  /** Previous scope if switched */
  previousScope?: MemoryScope;
}

// ─── Namespace Resolution Input ─────────────────────────────────────────────

export interface ResolveNamespaceInput {
  scope: MemoryScope;
  /** Subject for `personal` scope. */
  userId: string;
  /** Subject for `org` scope. Required when scope is `org`. */
  tenantId?: string;
  /** Subject for `ai` scope — a Twin or Spine Agent. Required when scope is `ai`. */
  agentId?: string;
}
