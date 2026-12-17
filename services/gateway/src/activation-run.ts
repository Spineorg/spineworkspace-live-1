/**
 * Activation Run — the resumable activation sequence.
 *
 *   discovery → consent → configuration → binding → hydration → projection → verification
 *
 *   POST /api/v1/activation/runs                        start a run
 *   GET  /api/v1/activation/runs                        list this tenant's runs
 *   GET  /api/v1/activation/runs/:id                    run detail (steps + evidence)
 *   POST /api/v1/activation/runs/:id/steps/:step        execute or retry one step
 *   POST /api/v1/activation/runs/:id/resume             re-enter at the first unfinished step
 *   POST /api/v1/activation/runs/:id/rollback           reverse the completed steps
 *
 * This is Flow D: identity, tenant, workspace, membership, role, consent and
 * connector binding. It does not create business truth. Its state lives in the
 * operational plane (`platform_activation_*`, `platform_hydration_plans`) —
 * never in canonical Spine tables — and it stores governed references only
 * (provider key, authorization state, health, scope, evidence), never a
 * credential or a reusable provider handle (ADR-2026-09-15-01 §3.7).
 *
 * Invariants this module exists to hold:
 *
 *   1. Saving configuration never displays active. The `configuration` step
 *      persists a versioned config and leaves the run `in_progress`. Only
 *      `verification` — an independent readback — can move a run to `ready`.
 *   2. A failed activation never displays healthy. `failed`, `blocked` and
 *      `awaiting_input` are distinct, persisted states with a code and a
 *      message; the run keeps `current_step` on the step that did not close, so
 *      resume re-enters exactly there.
 *   3. Hydration produces coverage, not quality. Each context domain is stored
 *      `covered`, `unmet` or `unknown` with the owner-reported refresh time,
 *      context hash, expiry and confidence. Staleness is derived at read time:
 *      a covered domain past its expiry or freshness window is `stale` and does
 *      not count. A never-hydrated domain is `unmet`, confidence 0, no hash or
 *      expiry. A run whose required domains are not all current ends
 *      `partial`, never `ready`.
 *   4. Discovery is a context hint, never execution authority. Binding and
 *      verification re-check authorization, health and activated capability at
 *      that moment; the browser supplies no credential, handle or binding id.
 *
 * Tenant and actor come from the Gateway-verified session. The request body
 * never selects scope, and every statement filters on tenant_id, so a second
 * tenant reading a run id gets 404 rather than another tenant's evidence.
 */

import { authorizeActivationAgents } from "@spineworkspace/workbench-config";
import {
  canWriteActivation,
  hashActivationConfig,
  planActivationWrite,
  validateActivationConfig,
  type ActivationConfig,
} from "./onboarding-activation";

// ---------------------------------------------------------------------------
// Step model
// ---------------------------------------------------------------------------

export const ACTIVATION_STEP_IDS = [
  "discovery",
  "consent",
  "configuration",
  "binding",
  "hydration",
  "projection",
  "verification",
] as const;

export type ActivationStepId = (typeof ACTIVATION_STEP_IDS)[number];

export interface ActivationStepDefinition {
  id: ActivationStepId;
  ordinal: number;
  label: string;
  description: string;
  /** What the operator must supply for this step, or null when it is a read. */
  input: string | null;
}

export const ACTIVATION_STEP_DEFINITIONS: readonly ActivationStepDefinition[] = [
  {
    id: "discovery",
    ordinal: 1,
    label: "Discovery",
    description:
      "Read the connections this tenant already holds. Results are context hints, not execution authority.",
    input: null,
  },
  {
    id: "consent",
    ordinal: 2,
    label: "Consent",
    description: "Record the scopes the operator grants for one authorized source.",
    input: "sourceId, grantedScopes",
  },
  {
    id: "configuration",
    ordinal: 3,
    label: "Configuration",
    description: "Validate and persist a versioned activation configuration.",
    input: "config",
  },
  {
    id: "binding",
    ordinal: 4,
    label: "Binding",
    description:
      "Re-check the consented source and record a governed reference: provider key, authorization state, health and scope.",
    input: null,
  },
  {
    id: "hydration",
    ordinal: 5,
    label: "Hydration",
    description:
      "Plan and evaluate per-domain coverage. Coverage says a permitted source exists and is fresh; it is not a quality score.",
    input: null,
  },
  {
    id: "projection",
    ordinal: 6,
    label: "Projection",
    description: "Invalidate the projections this activation changed.",
    input: null,
  },
  {
    id: "verification",
    ordinal: 7,
    label: "Verification",
    description: "Read the persisted record back and compare it to the plan.",
    input: null,
  },
];

export const ACTIVATION_CLAIM_TIMEOUT_MS = 5 * 60_000;
const RECOVERABLE_CONNECTION_STEPS: readonly ActivationStepId[] = [
  "discovery",
  "consent",
  "configuration",
  "binding",
  "hydration",
  "projection",
  "verification",
];

const STEP_BY_ID = new Map(ACTIVATION_STEP_DEFINITIONS.map((step) => [step.id, step]));

export function isActivationStepId(value: string): value is ActivationStepId {
  return STEP_BY_ID.has(value as ActivationStepId);
}

export function nextStepId(stepId: ActivationStepId): ActivationStepId | null {
  const index = ACTIVATION_STEP_IDS.indexOf(stepId);
  return index >= 0 && index < ACTIVATION_STEP_IDS.length - 1
    ? ACTIVATION_STEP_IDS[index + 1]
    : null;
}

// ---------------------------------------------------------------------------
// Status model
// ---------------------------------------------------------------------------

export const ACTIVATION_RUN_STATUSES = [
  "in_progress",
  "awaiting_input",
  "blocked",
  "failed",
  "partial",
  "ready",
  "rolled_back",
] as const;

export type ActivationRunStatus = (typeof ACTIVATION_RUN_STATUSES)[number];

export const ACTIVATION_STEP_STATUSES = [
  "pending",
  "in_progress",
  "awaiting_input",
  "blocked",
  "succeeded",
  "partial",
  "failed",
  "skipped",
  "rolled_back",
] as const;

export type ActivationStepStatus = (typeof ACTIVATION_STEP_STATUSES)[number];

/**
 * A step that has closed and lets the sequence move on. `partial` closes the
 * sequence position (coverage was evaluated) but is never displayed as success.
 */
export function isClosedStep(status: ActivationStepStatus): boolean {
  return (
    status === "succeeded" ||
    status === "partial" ||
    status === "skipped" ||
    status === "rolled_back"
  );
}

/** Run statuses that may still be advanced. `ready` and `rolled_back` are terminal. */
export function isAdvanceableRun(status: ActivationRunStatus): boolean {
  return (
    status === "in_progress" ||
    status === "awaiting_input" ||
    status === "blocked" ||
    status === "failed" ||
    status === "partial"
  );
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export interface ActivationRunRow {
  run_id: string;
  tenant_id: string;
  workspace_id: string;
  actor_id: string;
  source_kind: string;
  source_ref: string;
  status: ActivationRunStatus;
  current_step: ActivationStepId;
  plan_hash: string | null;
  config_version: number | null;
  failure_code: string | null;
  failure_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface ActivationStepRow {
  run_id: string;
  tenant_id: string;
  step_id: ActivationStepId;
  ordinal: number;
  status: ActivationStepStatus;
  attempt: number;
  detail: string | null;
  failure_code: string | null;
  failure_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface ActivationEvidenceRow {
  evidence_id: string;
  run_id: string;
  tenant_id: string;
  step_id: ActivationStepId;
  kind: string;
  source: string;
  digest: string | null;
  payload_json: string;
  recorded_at: string;
}

export interface ActivationEvidenceView {
  evidenceId: string;
  stepId: ActivationStepId;
  kind: string;
  source: string;
  digest: string | null;
  payload: Record<string, unknown>;
  recordedAt: string;
}

export interface ActivationStepView {
  stepId: ActivationStepId;
  ordinal: number;
  label: string;
  description: string;
  input: string | null;
  status: ActivationStepStatus;
  attempt: number;
  detail: string | null;
  failure: { code: string; message: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
  evidence: ActivationEvidenceView[];
}

export interface ActivationNextAction {
  kind: "execute" | "retry" | "resume" | "rollback" | "none";
  stepId: ActivationStepId | null;
  label: string;
}

export interface ActivationRunView {
  runId: string;
  workspaceId: string;
  sourceKind: string;
  sourceRef: string;
  status: ActivationRunStatus;
  currentStep: ActivationStepId;
  planHash: string | null;
  configVersion: number | null;
  failure: { code: string; message: string } | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  steps: ActivationStepView[];
  /** Per-domain coverage once hydration has been evaluated; null before then. */
  coverage: HydrationCoverageSummary | null;
  nextAction: ActivationNextAction;
}

// ---------------------------------------------------------------------------
// Coverage — never quality
// ---------------------------------------------------------------------------

/** Stored with the plan row. Staleness is never stored: it is derived at read time. */
export type CoverageState = "covered" | "unmet" | "unknown";
/** Derived at read time from the owner's expiry and the configured window. */
export type CoverageFreshness = "current" | "stale" | "unknown" | "none";
export type CoverageOverall = "covered" | "partial" | "unmet";

/**
 * What the owning projection service reports for one domain. Every value here
 * is owner-reported; activation copies it and never computes a hash, expiry or
 * confidence of its own.
 */
export interface HydrationDomainInput {
  domain: string;
  requirement: "required" | "supporting";
  /** Provider keys that substantiate this domain. Empty means no permitted source. */
  sourceIds: string[];
  /** Owner-reported time the domain was last refreshed. */
  freshnessAt: string | null;
  contextHash: string | null;
  expiresAt: string | null;
  /** Owner-reported, 0..1. Null when the owner reports none. */
  confidence: number | null;
}

export interface HydrationCoverageReport {
  domains: HydrationDomainInput[];
  /** From configuration. Null means freshness cannot be established. */
  freshnessWindowSeconds: number | null;
}

/** The facts persisted for one domain. */
export interface StoredDomainCoverage {
  coverageState: CoverageState;
  freshnessAt: string | null;
  contextHash: string | null;
  expiresAt: string | null;
  /** 0 when unmet; owner-reported otherwise; null when the owner reported none. */
  confidence: number | null;
  basis: string;
}

export interface HydrationDomainView extends StoredDomainCoverage {
  domain: string;
  requirement: "required" | "supporting";
  /** Derived at the moment the view is built, never stored. */
  freshness: CoverageFreshness;
  /** From configuration when the row was written; used to derive staleness. */
  freshnessWindowSeconds: number | null;
  sourceIds: string[];
  evaluatedAt: string;
}

export interface HydrationCoverageSummary {
  overall: CoverageOverall;
  /** `covered` counts only domains that are covered AND currently fresh. */
  required: { total: number; covered: number; stale: number; unknown: number; unmet: number };
  domains: HydrationDomainView[];
}

export interface HydrationPlanRow {
  run_id: string;
  tenant_id: string;
  workspace_id: string;
  domain: string;
  requirement: "required" | "supporting";
  coverage_state: CoverageState;
  freshness_at: string | null;
  context_hash: string | null;
  expires_at: string | null;
  confidence: number | null;
  freshness_window_seconds: number | null;
  source_ids_json: string;
  basis: string;
  evaluated_at: string;
}

function validTimestamp(value: string | null): string | null {
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

/**
 * Classifies what the owner reported. A domain with no permitted source was
 * never hydrated: `unmet`, confidence 0, and no hash, freshness or expiry. A
 * domain whose owner did not report a timestamp and hash is `unknown`, never
 * `covered`. Confidence is copied from the owner or left null; it is never
 * derived here.
 */
export function classifyDomainCoverage(input: HydrationDomainInput): StoredDomainCoverage {
  if (input.sourceIds.length === 0) {
    return {
      coverageState: "unmet",
      freshnessAt: null,
      contextHash: null,
      expiresAt: null,
      confidence: 0,
      basis: "No permitted source substantiates this domain; it was never hydrated.",
    };
  }
  const freshnessAt = validTimestamp(input.freshnessAt);
  const expiresAt = validTimestamp(input.expiresAt);
  const contextHash = input.contextHash && input.contextHash.length > 0 ? input.contextHash : null;
  const confidence =
    typeof input.confidence === "number" &&
    Number.isFinite(input.confidence) &&
    input.confidence >= 0 &&
    input.confidence <= 1
      ? input.confidence
      : null;

  if (!freshnessAt || !contextHash) {
    return {
      coverageState: "unknown",
      freshnessAt,
      contextHash,
      expiresAt,
      confidence,
      basis:
        "A permitted source exists, but the owner has not reported a refresh time and context hash. It is not shown as current.",
    };
  }
  return {
    coverageState: "covered",
    freshnessAt,
    contextHash,
    expiresAt,
    confidence,
    basis:
      "The owner reported a refresh time and context hash. Coverage is not a quality assessment.",
  };
}

/**
 * Staleness is computed here, at read time. A covered domain is `current` only
 * while it is inside its expiry and the configured freshness window; with
 * neither bound available its freshness is `unknown`, not current.
 */
export function resolveFreshness(
  stored: Pick<StoredDomainCoverage, "coverageState" | "freshnessAt" | "expiresAt">,
  freshnessWindowSeconds: number | null,
  now: string
): CoverageFreshness {
  if (stored.coverageState === "unmet") return "none";
  if (stored.coverageState === "unknown") return "unknown";
  const nowMs = Date.parse(now);
  if (Number.isNaN(nowMs)) return "unknown";

  let bounded = false;
  if (stored.expiresAt) {
    bounded = true;
    if (nowMs >= Date.parse(stored.expiresAt)) return "stale";
  }
  if (freshnessWindowSeconds !== null && stored.freshnessAt) {
    bounded = true;
    if ((nowMs - Date.parse(stored.freshnessAt)) / 1000 > freshnessWindowSeconds) return "stale";
  }
  return bounded ? "current" : "unknown";
}

function isCurrentlyCovered(domain: HydrationDomainView): boolean {
  return domain.coverageState === "covered" && domain.freshness === "current";
}

export function summarizeCoverage(domains: HydrationDomainView[]): HydrationCoverageSummary {
  const required = domains.filter((d) => d.requirement === "required");
  const covered = required.filter(isCurrentlyCovered).length;
  const stale = required.filter(
    (d) => d.coverageState === "covered" && d.freshness === "stale"
  ).length;
  const unmet = required.filter((d) => d.coverageState === "unmet").length;
  const counts = {
    total: required.length,
    covered,
    stale,
    unmet,
    unknown: required.length - covered - stale - unmet,
  };
  let overall: CoverageOverall;
  if (counts.total > 0 && counts.covered === counts.total) overall = "covered";
  else if (counts.total === 0 || counts.unmet === counts.total) overall = "unmet";
  else overall = "partial";
  return { overall, required: counts, domains };
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

/**
 * A discovered connection is a context hint. Authorization, health and the
 * activated capabilities are reported facts, kept separate: a connection can be
 * healthy and still have no capability the tenant has activated.
 */
export interface DiscoveredSource {
  id: string;
  name: string;
  kind: string;
  via: string;
  authorization: "authorized" | "requires_auth";
  health: "active" | "connected" | "unknown";
  capabilityIds: string[];
}

export type ProjectionInvalidationOutcome =
  | { ok: true; keys: string[] }
  | { ok: false; reason: string };

export interface ActivationConnectionSource extends Omit<DiscoveredSource, "health"> {
  health: "healthy";
  grantedScopes: string[];
  grantIds: string[];
  hydrationBinding?: { id: string; confirmedAt: string };
}

export interface ActivationRunDeps {
  db?: D1Database;
  resolveWorkspaceId: (tenantId: string) => Promise<string>;
  /** Work role from the verified membership record, never from the request. */
  loadWorkRole: (tenantId: string, actorId: string) => Promise<string | null>;
  /** Authorized connections this tenant already holds. */
  discoverSources: (tenantId: string, actorId: string) => Promise<DiscoveredSource[]>;
  listConnectionSources?: (
    tenantId: string,
    workspaceId: string,
    actorId: string
  ) => Promise<ActivationConnectionSource[]>;
  readConnectionSource?: (
    tenantId: string,
    workspaceId: string,
    actorId: string,
    id: string
  ) => Promise<ActivationConnectionSource | null>;
  /**
   * Per-domain facts from the owning services. Throws when they are
   * unavailable; activation then blocks rather than inventing coverage.
   */
  readHydrationCoverage: (input: {
    tenantId: string;
    workspaceId: string;
    sourceId: string;
    connection?: ActivationConnectionSource;
  }) => Promise<HydrationCoverageReport>;
  /** Independent readback of the persisted activation config. */
  readPersistedActivation: (
    tenantId: string,
    workspaceId: string
  ) => Promise<{ version: number; contentHash: string } | null>;
  /** Projection invalidation hop. Reports unavailability instead of hiding it. */
  invalidateProjections: (input: {
    tenantId: string;
    workspaceId: string;
    configSha: string | null;
  }) => Promise<ProjectionInvalidationOutcome>;
  now?: () => string;
  newId?: () => string;
}

export interface ActivationRunScope {
  tenantId: string | null;
  actorId: string;
  /** Verified tenant membership role (owner/admin/member…). */
  membershipRole: string | null;
}

/** Any active membership may read a run; only workspace authorities may write. */
export function canReadActivation(membershipRole: string | null): boolean {
  return (
    typeof membershipRole === "string" &&
    membershipRole.length > 0 &&
    membershipRole.toLowerCase() !== "host"
  );
}

// ---------------------------------------------------------------------------
// Step outcomes
// ---------------------------------------------------------------------------

interface EvidenceInput {
  kind: string;
  source: string;
  digest?: string | null;
  payload: Record<string, unknown>;
}

type StepOutcome =
  | {
      status: "succeeded";
      detail: string;
      evidence: EvidenceInput[];
      patch?: { planHash?: string; configVersion?: number };
      statements?: D1PreparedStatement[];
    }
  | {
      status: "partial";
      detail: string;
      evidence: EvidenceInput[];
      clearCoverage?: boolean;
      statements?: D1PreparedStatement[];
    }
  | { status: "awaiting_input"; detail: string; evidence?: EvidenceInput[] }
  | { status: "blocked"; detail: string; code: string; evidence?: EvidenceInput[] }
  | { status: "failed"; detail: string; code: string; evidence?: EvidenceInput[] };

function succeeded(
  detail: string,
  evidence: EvidenceInput[],
  patch?: { planHash?: string; configVersion?: number },
  statements?: D1PreparedStatement[]
): StepOutcome {
  return {
    status: "succeeded",
    detail,
    evidence,
    ...(patch ? { patch } : {}),
    ...(statements ? { statements } : {}),
  };
}

function partial(
  detail: string,
  evidence: EvidenceInput[],
  statements?: D1PreparedStatement[]
): StepOutcome {
  return { status: "partial", detail, evidence, ...(statements ? { statements } : {}) };
}

function awaitingInput(detail: string, evidence?: EvidenceInput[]): StepOutcome {
  return { status: "awaiting_input", detail, ...(evidence ? { evidence } : {}) };
}

function blocked(detail: string, code: string, evidence?: EvidenceInput[]): StepOutcome {
  return { status: "blocked", detail, code, ...(evidence ? { evidence } : {}) };
}

function failed(detail: string, code: string, evidence?: EvidenceInput[]): StepOutcome {
  return { status: "failed", detail, code, ...(evidence ? { evidence } : {}) };
}

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function trimmedString(value: unknown, max = 512): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}

function stringList(value: unknown, max = 64): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const entry of value) {
    const item = trimmedString(entry, 256);
    if (!item) return null;
    out.push(item);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Step execution
// ---------------------------------------------------------------------------

interface StepContext {
  run: ActivationRunRow;
  steps: ActivationStepRow[];
  evidence: ActivationEvidenceRow[];
  body: Record<string, unknown>;
  deps: ActivationRunDeps;
  scope: ActivationRunScope;
}

function evidenceFor(
  stepId: ActivationStepId,
  rows: ActivationEvidenceRow[]
): ActivationEvidenceRow[] {
  return rows.filter((row) => row.step_id === stepId);
}

function parseEvidencePayload(row: ActivationEvidenceRow): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(row.payload_json));
  } catch {
    return {};
  }
}

async function readExactSource(ctx: StepContext): Promise<ActivationConnectionSource | null> {
  if (!ctx.deps.readConnectionSource) throw new Error("activation_sources_unavailable");
  return ctx.deps.readConnectionSource(
    ctx.run.tenant_id,
    ctx.run.workspace_id,
    ctx.scope.actorId,
    ctx.run.source_ref
  );
}

function exactGrantsMatch(
  recorded: Record<string, unknown> | undefined,
  source: ActivationConnectionSource
): boolean {
  const sameSet = (left: unknown, right: string[]) =>
    Array.isArray(left) && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  return (
    sameSet(recorded?.grantIds, source.grantIds) &&
    sameSet(recorded?.grantedScopes, source.grantedScopes)
  );
}

function unavailableSource(): StepOutcome {
  return blocked(
    "The connection owner no longer confirms this workspace connection and its grants.",
    "activation_connection_unavailable"
  );
}

async function runDiscoveryStep(ctx: StepContext): Promise<StepOutcome> {
  let sources: DiscoveredSource[];
  try {
    if (ctx.run.source_kind === "connection") {
      const source = await readExactSource(ctx);
      if (!source) return unavailableSource();
      return succeeded("The connection owner confirmed this exact workspace connection.", [
        {
          kind: "discovered_source",
          source: source.via,
          payload: {
            id: source.id,
            name: source.name,
            health: source.health,
            authorization: source.authorization,
            grantIds: source.grantIds,
            grantedScopes: source.grantedScopes,
          },
        },
      ]);
    }
    sources = await ctx.deps.discoverSources(ctx.run.tenant_id, ctx.scope.actorId);
  } catch {
    return blocked(
      "The connected-ecosystem read is unavailable, so no source can be confirmed.",
      "discovery_unavailable"
    );
  }

  const usable = sources.filter((s) => s.authorization === "authorized");
  const evidence: EvidenceInput[] = sources.map((source) => ({
    kind: "discovered_source",
    source: "connected_ecosystem",
    payload: {
      id: source.id,
      name: source.name,
      kind: source.kind,
      via: source.via,
      authorization: source.authorization,
      health: source.health,
      capabilityCount: source.capabilityIds.length,
      // A discovered connection is a hint. Binding and verification re-check it.
      contextHint: true,
      executionAuthority: "none",
    },
  }));

  if (usable.length === 0) {
    return awaitingInput(
      sources.length === 0
        ? "No connection is authorized for this tenant yet. Connect a source, then retry discovery."
        : "Connections exist but none is authorized. Grant access, then retry discovery.",
      evidence
    );
  }

  return succeeded(
    `${usable.length} authorized source${usable.length === 1 ? "" : "s"} discovered as a context hint. Nothing is bound yet.`,
    evidence
  );
}

/** The source this run consented to, from the latest consent evidence. */
function consentedSourceId(ctx: StepContext): string | null {
  const rows = evidenceFor("consent", ctx.evidence);
  const latest = rows[rows.length - 1];
  return latest ? (trimmedString(parseEvidencePayload(latest).sourceId) ?? null) : null;
}

/** Keys that must never cross the activation boundary in either direction. */
const CREDENTIAL_KEY = /credential|secret|token|password|api[_-]?key|handle|authorization_header/i;

export function containsCredentialField(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((entry) => containsCredentialField(entry, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(
    ([key, entry]) => CREDENTIAL_KEY.test(key) || containsCredentialField(entry, depth + 1)
  );
}

function redactCredentialFields(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !CREDENTIAL_KEY.test(key)));
}

async function runConsentStep(ctx: StepContext): Promise<StepOutcome> {
  if (ctx.run.source_kind === "connection") {
    if (ctx.body.confirm !== true)
      return awaitingInput(
        "Confirm use of the existing workspace connection and its current grants."
      );
    let source: ActivationConnectionSource | null;
    try {
      source = await readExactSource(ctx);
    } catch {
      return blocked(
        "Current grants could not be read from the connection owner.",
        "activation_sources_unavailable"
      );
    }
    if (!source) return unavailableSource();
    const discovered = evidenceFor("discovery", ctx.evidence).map(parseEvidencePayload).pop();
    if (discovered?.id !== source.id || !exactGrantsMatch(discovered, source)) {
      return blocked(
        "The owner grants changed since discovery. Start a new activation run to review the current grants.",
        "activation_connection_grants_changed"
      );
    }
    return succeeded("Confirmed use of the workspace connection’s existing owner grants.", [
      {
        kind: "consent",
        source: source.via,
        payload: {
          sourceId: source.id,
          grantedScopes: source.grantedScopes,
          grantIds: source.grantIds,
        },
      },
    ]);
  }

  const sourceId = trimmedString(ctx.body.sourceId);
  const grantedScopes = stringList(ctx.body.grantedScopes);
  if (!sourceId) return awaitingInput("Select the source this activation consents to.");
  if (!grantedScopes) return awaitingInput("Provide the granted scopes as a list of strings.");

  const discovered = evidenceFor("discovery", ctx.evidence)
    .map(parseEvidencePayload)
    .filter((payload) => payload.id === sourceId);
  if (discovered.length === 0) {
    return failed(
      `Source ${sourceId} was not reported by discovery for this run.`,
      "consent_source_not_discovered"
    );
  }
  if (discovered.every((payload) => payload.authorization !== "authorized")) {
    return failed(
      `Source ${sourceId} is not authorized, so consent cannot be recorded against it.`,
      "consent_source_not_authorized"
    );
  }
  if (grantedScopes.length === 0) {
    return awaitingInput("No scope was granted, so consent is not recorded.");
  }

  const consentPayload = asRecord(ctx.body.consentPayload);
  return succeeded(
    `Consent recorded for ${sourceId} with ${grantedScopes.length} scope(s). Consent is not execution authority.`,
    [
      {
        kind: "consent",
        source: "operator",
        payload: {
          sourceId,
          grantedScopes,
          consentPayloadKeys: Object.keys(consentPayload).sort(),
        },
      },
    ]
  );
}

async function runConfigurationStep(ctx: StepContext): Promise<StepOutcome> {
  if (ctx.run.source_kind === "connection") {
    const current = await recheckConsentedSource(ctx, false);
    if (!current.ok) return current.outcome;
  }
  const validation = validateActivationConfig(ctx.body.config);
  if (!validation.ok) {
    return failed(validation.issues.join("; "), "configuration_invalid");
  }

  const workRole = await ctx.deps.loadWorkRole(ctx.run.tenant_id, ctx.scope.actorId);
  const decision = authorizeActivationAgents(workRole, validation.config.agents);
  if (!decision.ok) {
    return failed(
      `Agents not authorized for this role: ${decision.unauthorized.join(", ")}`,
      "configuration_agents_not_authorized"
    );
  }

  const config: ActivationConfig = { ...validation.config, agents: decision.agents };
  const contentHash = await hashActivationConfig(config);
  const db = ctx.deps.db;
  if (!db) return blocked("The activation store is unavailable.", "activation_store_unavailable");

  const latest = await db
    .prepare(
      `SELECT version, content_hash FROM workspace_activations
        WHERE tenant_id = ? AND workspace_id = ?
        ORDER BY version DESC LIMIT 1`
    )
    .bind(ctx.run.tenant_id, ctx.run.workspace_id)
    .first<{ version: number; content_hash: string }>();

  const plan = planActivationWrite(
    latest ? { version: latest.version, contentHash: latest.content_hash } : null,
    contentHash
  );

  const statements: D1PreparedStatement[] = [];
  if (plan.kind === "insert") {
    statements.push(
      db
        .prepare(
          `INSERT INTO workspace_activations
           (workspace_id, version, tenant_id, actor_id, config_json, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          ctx.run.workspace_id,
          plan.version,
          ctx.run.tenant_id,
          ctx.scope.actorId,
          JSON.stringify(config),
          contentHash,
          (ctx.deps.now ?? (() => new Date().toISOString()))()
        )
    );
  }

  return succeeded(
    plan.kind === "reuse"
      ? `Configuration unchanged — reusing version ${plan.version}.`
      : `Configuration saved as version ${plan.version}. Activation is not active until verification closes.`,
    [
      {
        kind: "configuration",
        source: "workspace_activations",
        digest: contentHash,
        payload: {
          version: plan.version,
          contentHash,
          idempotent: plan.kind === "reuse",
          governancePosture: config.governancePosture,
          projectionDepth: config.projectionDepth,
          agentCount: config.agents.length,
        },
      },
    ],
    { planHash: contentHash, configVersion: plan.version },
    statements
  );
}

/**
 * Re-resolve the consented source from the connected ecosystem at this moment.
 * Activation never trusts the earlier discovery hint, and the browser supplies
 * nothing here — no binding id, no connection id, no credential.
 */
async function recheckConsentedSource(
  ctx: StepContext,
  requireCapability = true
): Promise<
  | { ok: true; source: DiscoveredSource | ActivationConnectionSource; sourceId: string }
  | { ok: false; outcome: StepOutcome }
> {
  const sourceId = consentedSourceId(ctx);
  if (!sourceId) {
    return {
      ok: false,
      outcome: failed(
        "No consent is recorded for this run, so there is no source to bind.",
        "binding_no_consent"
      ),
    };
  }
  if (ctx.run.source_kind === "connection") {
    let source: ActivationConnectionSource | null;
    try {
      source = await readExactSource(ctx);
    } catch {
      return {
        ok: false,
        outcome: blocked(
          "The connection owner could not recheck current grants.",
          "activation_sources_unavailable"
        ),
      };
    }
    if (!source || source.id !== sourceId) return { ok: false, outcome: unavailableSource() };
    const consent = evidenceFor("consent", ctx.evidence).map(parseEvidencePayload).pop();
    if (!exactGrantsMatch(consent, source)) {
      return {
        ok: false,
        outcome: blocked(
          "The connection grants changed after consent. Start a new activation run for the current grants.",
          "activation_connection_grants_changed"
        ),
      };
    }
    if (requireCapability && !source.capabilityIds.length) {
      return {
        ok: false,
        outcome: blocked(
          "The owner has not confirmed a resolved capability on this connection.",
          "binding_no_activated_capability"
        ),
      };
    }
    return { ok: true, source, sourceId };
  }

  let sources: DiscoveredSource[];
  try {
    sources = await ctx.deps.discoverSources(ctx.run.tenant_id, ctx.scope.actorId);
  } catch {
    return {
      ok: false,
      outcome: blocked(
        "The connected-ecosystem read is unavailable, so the source cannot be re-checked.",
        "binding_recheck_unavailable"
      ),
    };
  }
  const source = sources.find((candidate) => candidate.id === sourceId);
  if (!source) {
    return {
      ok: false,
      outcome: failed(
        `Source ${sourceId} is no longer reported by the connected ecosystem.`,
        "binding_source_not_discovered"
      ),
    };
  }
  if (source.authorization !== "authorized") {
    return {
      ok: false,
      outcome: blocked(
        `Source ${sourceId} is no longer authorized. Re-authorize it, then retry.`,
        "binding_source_not_authorized"
      ),
    };
  }
  if (source.capabilityIds.length === 0) {
    return {
      ok: false,
      outcome: blocked(
        `Source ${sourceId} is connected but this tenant has activated no capability on it.`,
        "binding_no_activated_capability"
      ),
    };
  }
  return { ok: true, source, sourceId };
}

async function runBindingStep(ctx: StepContext): Promise<StepOutcome> {
  const checked = await recheckConsentedSource(ctx);
  if (!checked.ok) return checked.outcome;

  const consent = evidenceFor("consent", ctx.evidence).map(parseEvidencePayload).pop() ?? {};
  // A governed reference, not a handle: provider key, authorization state,
  // health and scope. Capability resolution re-checks all of it at use time.
  return succeeded(
    `Governed reference recorded for ${checked.sourceId}. It grants no execution authority; capability resolution re-checks it at use time.`,
    [
      {
        kind: "binding",
        source: "connected_ecosystem",
        payload: {
          providerKey: checked.sourceId,
          authorizationState: checked.source.authorization,
          health: checked.source.health,
          scope: Array.isArray(consent.grantedScopes) ? consent.grantedScopes : [],
          activatedCapabilityCount: checked.source.capabilityIds.length,
          executionAuthority: "none",
        },
      },
    ]
  );
}

async function runHydrationStep(ctx: StepContext): Promise<StepOutcome> {
  let connection: ActivationConnectionSource | undefined;
  if (ctx.run.source_kind === "connection") {
    const current = await recheckConsentedSource(ctx);
    if (!current.ok) return current.outcome;
    if ("grantedScopes" in current.source) connection = current.source;
  }
  const sourceId = consentedSourceId(ctx);
  if (!sourceId) {
    return failed("No consent is recorded for this run.", "hydration_no_consent");
  }
  const db = ctx.deps.db;
  if (!db) return blocked("The activation store is unavailable.", "activation_store_unavailable");

  let report: HydrationCoverageReport;
  try {
    report = await ctx.deps.readHydrationCoverage({
      tenantId: ctx.run.tenant_id,
      workspaceId: ctx.run.workspace_id,
      sourceId,
      connection,
    });
  } catch {
    return blocked(
      "Coverage could not be read from the owning services, so none is claimed.",
      "hydration_coverage_unavailable"
    );
  }
  if (report.domains.length === 0) {
    return blocked(
      "No context domains were reported, so coverage cannot be planned.",
      "hydration_no_domains"
    );
  }

  const evaluatedAt = (ctx.deps.now ?? (() => new Date().toISOString()))();
  const views: HydrationDomainView[] = report.domains.map((input) => {
    const stored = classifyDomainCoverage(input);
    return {
      domain: input.domain,
      requirement: input.requirement,
      sourceIds: input.sourceIds,
      ...stored,
      freshness: resolveFreshness(stored, report.freshnessWindowSeconds, evaluatedAt),
      freshnessWindowSeconds: report.freshnessWindowSeconds,
      evaluatedAt,
    };
  });

  const writes = views.map((view) =>
    db
      .prepare(
        `INSERT OR REPLACE INTO platform_hydration_plans
         (run_id, tenant_id, workspace_id, domain, requirement, coverage_state,
          freshness_at, context_hash, expires_at, confidence, freshness_window_seconds,
          source_ids_json, basis, evaluated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        ctx.run.run_id,
        ctx.run.tenant_id,
        ctx.run.workspace_id,
        view.domain,
        view.requirement,
        view.coverageState,
        view.freshnessAt,
        view.contextHash,
        view.expiresAt,
        view.confidence,
        view.freshnessWindowSeconds,
        JSON.stringify(view.sourceIds),
        view.basis,
        view.evaluatedAt
      )
  );
  let statements: D1PreparedStatement[] | undefined;
  if (ctx.run.source_kind === "connection") {
    // The owner reports the full current domain set. A refresh must remove
    // previously covered domains that are absent from the new report.
    const clear = db
      .prepare(
        "DELETE FROM platform_hydration_plans WHERE run_id = ? AND tenant_id = ? AND workspace_id = ?"
      )
      .bind(ctx.run.run_id, ctx.run.tenant_id, ctx.run.workspace_id);
    statements = [clear, ...writes];
  } else {
    for (const write of writes) await write.run();
  }

  const summary = summarizeCoverage(views);
  const evidence: EvidenceInput[] = [
    {
      kind: "coverage_evaluation",
      source: "hydration_plan",
      payload: {
        overall: summary.overall,
        required: summary.required,
        freshnessWindowSeconds: report.freshnessWindowSeconds,
        qualityAssessed: false,
      },
    },
  ];

  if (summary.overall === "covered") {
    return succeeded(
      `All ${summary.required.total} required domain(s) are covered. Coverage is not a quality assessment.`,
      evidence,
      undefined,
      statements
    );
  }
  const r = summary.required;
  return partial(
    `Required coverage is ${summary.overall}: ${r.covered} current, ${r.stale} stale, ${r.unknown} unknown, ${r.unmet} unmet of ${r.total}. Only current domains count; the rest are not shown as current.`,
    evidence,
    statements
  );
}

async function runProjectionStep(ctx: StepContext): Promise<StepOutcome> {
  if (ctx.run.source_kind === "connection") {
    const current = await recheckConsentedSource(ctx);
    if (!current.ok) return current.outcome;
  }
  const outcome = await ctx.deps.invalidateProjections({
    tenantId: ctx.run.tenant_id,
    workspaceId: ctx.run.workspace_id,
    configSha: ctx.run.plan_hash,
  });

  if (!outcome.ok) {
    return blocked(
      `Projection invalidation is unavailable (${outcome.reason}). Projections may be stale.`,
      "projection_invalidation_unavailable",
      [
        {
          kind: "projection_invalidation",
          source: "context_fetch",
          payload: { ok: false, reason: outcome.reason },
        },
      ]
    );
  }

  return succeeded(`Projection invalidation accepted for ${outcome.keys.length} key(s).`, [
    {
      kind: "projection_invalidation",
      source: "context_fetch",
      payload: { ok: true, keys: outcome.keys },
    },
  ]);
}

async function runVerificationStep(ctx: StepContext): Promise<StepOutcome> {
  if (!ctx.run.plan_hash) {
    return failed(
      "No configuration plan hash is recorded for this run, so there is nothing to verify.",
      "verification_no_plan"
    );
  }

  let persisted: { version: number; contentHash: string } | null;
  try {
    persisted = await ctx.deps.readPersistedActivation(ctx.run.tenant_id, ctx.run.workspace_id);
  } catch {
    return blocked(
      "The persisted activation record could not be read back.",
      "verification_readback_unavailable"
    );
  }

  if (!persisted) {
    return failed(
      "Readback found no persisted activation record for this workspace.",
      "verification_record_missing"
    );
  }

  const bindingEvidence = evidenceFor("binding", ctx.evidence);
  if (bindingEvidence.length === 0) {
    return failed(
      "Readback found no recorded binding for this run, so the connection is not verified.",
      "verification_binding_missing"
    );
  }

  if (persisted.contentHash !== ctx.run.plan_hash || persisted.version !== ctx.run.config_version) {
    return failed(
      `Readback version ${persisted.version} and hash ${persisted.contentHash.slice(0, 12)} do not match planned version ${ctx.run.config_version} and hash ${ctx.run.plan_hash.slice(0, 12)}.`,
      "verification_mismatch",
      [
        {
          kind: "readback",
          source: "workspace_activations",
          digest: persisted.contentHash,
          payload: { version: persisted.version, matchesPlan: false },
        },
      ]
    );
  }

  // Use-time re-check: the source must still be authorized with an activated
  // capability. A stale hint from earlier in the run is not enough.
  const recheck = await recheckConsentedSource(ctx);
  if (!recheck.ok) return recheck.outcome;

  const db = ctx.deps.db;
  if (!db) return blocked("The activation store is unavailable.", "activation_store_unavailable");
  const plans = await readPlans(db, ctx.run.tenant_id, ctx.run.run_id);
  if (plans.length === 0) {
    return failed(
      "No hydration coverage is recorded for this run, so nothing can be verified.",
      "verification_coverage_missing"
    );
  }

  // Staleness is derived now, so a domain that was current at hydration but has
  // since passed its expiry does not carry the run to ready.
  const verifiedAt = (ctx.deps.now ?? (() => new Date().toISOString()))();
  const coverage = toCoverageSummary(plans, verifiedAt);
  const readbackEvidence: EvidenceInput[] = [
    {
      kind: "readback",
      source: "workspace_activations",
      digest: persisted.contentHash,
      payload: {
        version: persisted.version,
        matchesPlan: true,
        sourceAuthorization: recheck.source.authorization,
        sourceHealth: recheck.source.health,
        coverageOverall: coverage?.overall ?? null,
        coverageEvaluatedAt: verifiedAt,
      },
    },
  ];
  if (coverage && coverage.overall !== "covered") {
    const r = coverage.required;
    return partial(
      `Configuration readback matches, but required coverage is ${coverage.overall} at verification: ${r.covered} current, ${r.stale} stale, ${r.unknown} unknown, ${r.unmet} unmet of ${r.total}.`,
      readbackEvidence
    );
  }

  if (ctx.run.source_kind === "connection" && "grantedScopes" in recheck.source) {
    let report: HydrationCoverageReport;
    try {
      report = await ctx.deps.readHydrationCoverage({
        tenantId: ctx.run.tenant_id,
        workspaceId: ctx.run.workspace_id,
        sourceId: recheck.sourceId,
        connection: recheck.source,
      });
    } catch {
      return blocked(
        "The hydration owner could not recheck coverage.",
        "verification_coverage_unavailable"
      );
    }
    const matches =
      plans.length === report.domains.length &&
      plans.every((plan) => {
        const domain = report.domains.find((item) => item.domain === plan.domain);
        return (
          domain?.requirement === plan.requirement &&
          domain.contextHash === plan.context_hash &&
          domain.freshnessAt === plan.freshness_at &&
          domain.expiresAt === plan.expires_at &&
          report.freshnessWindowSeconds === plan.freshness_window_seconds &&
          JSON.stringify(domain.sourceIds) === plan.source_ids_json
        );
      });
    if (!matches) {
      return {
        status: "partial",
        detail:
          "Hydration evidence changed during activation. Re-evaluate coverage before verifying.",
        evidence: readbackEvidence,
        clearCoverage: true,
      };
    }
    readbackEvidence.push({
      kind: "readback",
      source: "hydration_coverage_owner",
      payload: { matchesPlan: true, checkedDomains: plans.length, checkedAt: verifiedAt },
    });
  }

  return succeeded(`Readback matches the plan at version ${persisted.version}.`, readbackEvidence);
}

async function executeStep(stepId: ActivationStepId, ctx: StepContext): Promise<StepOutcome> {
  switch (stepId) {
    case "discovery":
      return runDiscoveryStep(ctx);
    case "consent":
      return runConsentStep(ctx);
    case "configuration":
      return runConfigurationStep(ctx);
    case "binding":
      return runBindingStep(ctx);
    case "hydration":
      return runHydrationStep(ctx);
    case "projection":
      return runProjectionStep(ctx);
    case "verification":
      return runVerificationStep(ctx);
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function respond(body: unknown, status: number, corsOrigin: string): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
  });
}

function parseSourceIds(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Builds the coverage view, deriving freshness against `now` rather than trusting a stored label. */
function toCoverageSummary(
  plans: HydrationPlanRow[],
  now: string
): HydrationCoverageSummary | null {
  if (plans.length === 0) return null;
  return summarizeCoverage(
    plans.map((plan) => ({
      domain: plan.domain,
      requirement: plan.requirement,
      coverageState: plan.coverage_state,
      freshnessAt: plan.freshness_at,
      contextHash: plan.context_hash,
      expiresAt: plan.expires_at,
      confidence: plan.confidence,
      freshness: resolveFreshness(
        {
          coverageState: plan.coverage_state,
          freshnessAt: plan.freshness_at,
          expiresAt: plan.expires_at,
        },
        plan.freshness_window_seconds,
        now
      ),
      freshnessWindowSeconds: plan.freshness_window_seconds,
      sourceIds: parseSourceIds(plan.source_ids_json),
      basis: plan.basis,
      evaluatedAt: plan.evaluated_at,
    }))
  );
}

function toRunView(
  run: ActivationRunRow,
  steps: ActivationStepRow[],
  evidence: ActivationEvidenceRow[],
  plans: HydrationPlanRow[] = [],
  now: string = new Date().toISOString()
): ActivationRunView {
  const coverage = toCoverageSummary(plans, now);
  // A run verified `ready` whose required coverage has since lapsed is shown
  // partial. The stored row is left as the historical verification record.
  const coverageLapsed =
    run.status === "ready" && coverage !== null && coverage.overall !== "covered";
  const stepViews: ActivationStepView[] = ACTIVATION_STEP_DEFINITIONS.map((definition) => {
    const row = steps.find((candidate) => candidate.step_id === definition.id);
    return {
      stepId: definition.id,
      ordinal: definition.ordinal,
      label: definition.label,
      description: definition.description,
      input: definition.input,
      status: row?.status ?? "pending",
      attempt: row?.attempt ?? 0,
      detail: row?.detail ?? null,
      failure:
        row?.failure_code && row.failure_message
          ? { code: row.failure_code, message: row.failure_message }
          : null,
      startedAt: row?.started_at ?? null,
      finishedAt: row?.finished_at ?? null,
      evidence: evidence
        .filter((item) => item.step_id === definition.id)
        .map((item) => ({
          evidenceId: item.evidence_id,
          stepId: item.step_id,
          kind: item.kind,
          source: item.source,
          digest: item.digest,
          payload: redactCredentialFields(parseEvidencePayload(item)),
          recordedAt: item.recorded_at,
        })),
    };
  });

  return {
    runId: run.run_id,
    workspaceId: run.workspace_id,
    sourceKind: run.source_kind,
    sourceRef: run.source_ref,
    status: coverageLapsed ? "partial" : run.status,
    currentStep: run.current_step,
    planHash: run.plan_hash,
    configVersion: run.config_version,
    failure:
      run.failure_code && run.failure_message
        ? { code: run.failure_code, message: run.failure_message }
        : null,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    completedAt: run.completed_at,
    steps: stepViews,
    coverage,
    nextAction: deriveNextAction(run, stepViews, coverageLapsed),
  };
}

/**
 * The single actionable next step for the operator. The UI renders this
 * verbatim so a partial state is never a dead end and never a false "ready".
 */
export function deriveNextAction(
  run: ActivationRunRow,
  steps: ActivationStepView[],
  coverageLapsed = false
): ActivationNextAction {
  if (coverageLapsed) {
    return {
      kind: "execute",
      stepId: "hydration",
      label: "Coverage has gone stale since verification — re-evaluate hydration",
    };
  }
  if (run.status === "ready") {
    return { kind: "none", stepId: null, label: "Activation verified" };
  }
  if (run.status === "rolled_back") {
    return { kind: "none", stepId: null, label: "Run rolled back" };
  }
  if (run.status === "partial") {
    return {
      kind: "execute",
      stepId: "hydration",
      label: "Re-evaluate hydration coverage — required domains are not all covered",
    };
  }

  const current = steps.find((step) => step.stepId === run.current_step);
  if (!current) return { kind: "none", stepId: null, label: "No step to run" };

  if (current.status === "failed" || current.status === "blocked") {
    return {
      kind: "retry",
      stepId: current.stepId,
      label: `Retry ${current.label.toLowerCase()} from the failed step`,
    };
  }
  if (current.status === "awaiting_input") {
    return {
      kind: "execute",
      stepId: current.stepId,
      label: `Provide input for ${current.label.toLowerCase()}`,
    };
  }
  return {
    kind: "execute",
    stepId: current.stepId,
    label: `Run ${current.label.toLowerCase()}`,
  };
}

async function readRun(
  db: D1Database,
  tenantId: string,
  workspaceId: string,
  runId: string
): Promise<ActivationRunRow | null> {
  return db
    .prepare(
      `SELECT * FROM platform_activation_runs WHERE run_id = ? AND tenant_id = ? AND workspace_id = ?`
    )
    .bind(runId, tenantId, workspaceId)
    .first<ActivationRunRow>();
}

async function readSteps(
  db: D1Database,
  tenantId: string,
  runId: string
): Promise<ActivationStepRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM platform_activation_steps
        WHERE run_id = ? AND tenant_id = ? ORDER BY ordinal ASC`
    )
    .bind(runId, tenantId)
    .all<ActivationStepRow>();
  return result.results ?? [];
}

async function readPlans(
  db: D1Database,
  tenantId: string,
  runId: string
): Promise<HydrationPlanRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM platform_hydration_plans
        WHERE run_id = ? AND tenant_id = ? ORDER BY domain ASC`
    )
    .bind(runId, tenantId)
    .all<HydrationPlanRow>();
  return result.results ?? [];
}

async function readEvidence(
  db: D1Database,
  tenantId: string,
  runId: string
): Promise<ActivationEvidenceRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM platform_activation_evidence
        WHERE run_id = ? AND tenant_id = ? ORDER BY recorded_at ASC`
    )
    .bind(runId, tenantId)
    .all<ActivationEvidenceRow>();
  return result.results ?? [];
}

async function writeActivationStatement(
  statement: D1PreparedStatement,
  batch?: D1PreparedStatement[]
) {
  if (batch) batch.push(statement);
  else await statement.run();
}

async function writeEvidence(
  db: D1Database,
  run: ActivationRunRow,
  stepId: ActivationStepId,
  items: EvidenceInput[],
  now: string,
  newId: () => string,
  batch?: D1PreparedStatement[]
): Promise<void> {
  for (const item of items) {
    const statement = db
      .prepare(
        `INSERT INTO platform_activation_evidence
           (evidence_id, run_id, tenant_id, step_id, kind, source, digest, payload_json, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        newId(),
        run.run_id,
        run.tenant_id,
        stepId,
        item.kind,
        item.source,
        item.digest ?? null,
        JSON.stringify(item.payload),
        now
      );
    await writeActivationStatement(statement, batch);
  }
}

async function updateStep(
  db: D1Database,
  run: ActivationRunRow,
  stepId: ActivationStepId,
  patch: {
    status: ActivationStepStatus;
    attempt: number;
    detail: string | null;
    failureCode?: string | null;
    failureMessage?: string | null;
    startedAt?: string | null;
    finishedAt?: string | null;
  },
  batch?: D1PreparedStatement[]
): Promise<void> {
  const statement = db
    .prepare(
      `UPDATE platform_activation_steps
          SET status = ?, attempt = ?, detail = ?, failure_code = ?, failure_message = ?,
              started_at = COALESCE(?, started_at), finished_at = ?
        WHERE run_id = ? AND tenant_id = ? AND step_id = ?`
    )
    .bind(
      patch.status,
      patch.attempt,
      patch.detail,
      patch.failureCode ?? null,
      patch.failureMessage ?? null,
      patch.startedAt ?? null,
      patch.finishedAt ?? null,
      run.run_id,
      run.tenant_id,
      stepId
    );
  await writeActivationStatement(statement, batch);
}

async function updateRun(
  db: D1Database,
  run: ActivationRunRow,
  patch: {
    status: ActivationRunStatus;
    currentStep: ActivationStepId;
    planHash?: string | null;
    configVersion?: number | null;
    failureCode?: string | null;
    failureMessage?: string | null;
    completedAt?: string | null;
    updatedAt: string;
  },
  batch?: D1PreparedStatement[]
): Promise<void> {
  const statement = db
    .prepare(
      `UPDATE platform_activation_runs
          SET status = ?, current_step = ?,
              plan_hash = COALESCE(?, plan_hash),
              config_version = COALESCE(?, config_version),
              failure_code = ?, failure_message = ?,
              completed_at = ?, updated_at = ?
        WHERE run_id = ? AND tenant_id = ?`
    )
    .bind(
      patch.status,
      patch.currentStep,
      patch.planHash ?? null,
      patch.configVersion ?? null,
      patch.failureCode ?? null,
      patch.failureMessage ?? null,
      patch.completedAt ?? null,
      patch.updatedAt,
      run.run_id,
      run.tenant_id
    );
  await writeActivationStatement(statement, batch);
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

const SOURCE_KINDS = ["connector", "host", "provider", "connection"] as const;
const CONNECTION_ID = /^[a-z0-9_-]{1,256}$/i;
const OPERATION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type WorkspaceActivationScope = ActivationRunScope & { tenantId: string; workspaceId: string };

async function exactRunId(scope: WorkspaceActivationScope, operationId: string): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([scope.tenantId, scope.workspaceId, scope.actorId, operationId.toLowerCase()])
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function startRun(
  request: Request,
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  corsOrigin: string
): Promise<Response> {
  if (!canWriteActivation(scope.membershipRole)) {
    return respond({ error: "activation_forbidden" }, 403, corsOrigin);
  }
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  const body = asRecord(await request.json().catch(() => null));
  const sourceKind = trimmedString(body.sourceKind, 32);
  const sourceRef = trimmedString(body.sourceRef);
  if (!sourceKind || !(SOURCE_KINDS as readonly string[]).includes(sourceKind)) {
    return respond(
      {
        error: "activation_invalid",
        issues: [`sourceKind must be one of ${SOURCE_KINDS.join(", ")}`],
      },
      422,
      corsOrigin
    );
  }
  if (!sourceRef) {
    return respond(
      { error: "activation_invalid", issues: ["sourceRef is required"] },
      422,
      corsOrigin
    );
  }

  const exact = sourceKind === "connection";
  const operationId = trimmedString(body.operationId, 36);
  if (
    exact &&
    (!operationId ||
      !OPERATION_ID.test(operationId) ||
      !CONNECTION_ID.test(sourceRef) ||
      Object.keys(body).some((key) => !["sourceKind", "sourceRef", "operationId"].includes(key)))
  ) {
    return respond({ error: "activation_invalid" }, 422, corsOrigin);
  }

  const now = (deps.now ?? (() => new Date().toISOString()))();
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const runId = exact && operationId ? await exactRunId(scope, operationId) : newId();
  if (exact) {
    const existing = await readRun(db, scope.tenantId, scope.workspaceId, runId);
    if (existing) {
      if (existing.source_ref !== sourceRef)
        return respond({ error: "activation_operation_conflict" }, 409, corsOrigin);
      return getRun(scope, deps, runId, corsOrigin);
    }
    if (!deps.readConnectionSource)
      return respond({ error: "activation_sources_unavailable", retryable: true }, 503, corsOrigin);
    const source = await deps.readConnectionSource(
      scope.tenantId,
      scope.workspaceId,
      scope.actorId,
      sourceRef
    );
    if (!source) return respond({ error: "activation_connection_unavailable" }, 404, corsOrigin);
  }

  const run: ActivationRunRow = {
    run_id: runId,
    tenant_id: scope.tenantId,
    workspace_id: scope.workspaceId,
    actor_id: scope.actorId,
    source_kind: sourceKind,
    source_ref: sourceRef,
    status: "in_progress",
    current_step: "discovery",
    plan_hash: null,
    config_version: null,
    failure_code: null,
    failure_message: null,
    created_at: now,
    updated_at: now,
    completed_at: null,
  };

  const insert = exact ? "INSERT OR IGNORE INTO" : "INSERT INTO";
  const insertRun = db
    .prepare(
      `${insert} platform_activation_runs
         (run_id, tenant_id, workspace_id, actor_id, source_kind, source_ref, status,
          current_step, plan_hash, config_version, failure_code, failure_message,
          created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      run.run_id,
      run.tenant_id,
      run.workspace_id,
      run.actor_id,
      run.source_kind,
      run.source_ref,
      run.status,
      run.current_step,
      null,
      null,
      null,
      null,
      run.created_at,
      run.updated_at,
      null
    );

  const insertSteps = ACTIVATION_STEP_DEFINITIONS.map((definition) =>
    db
      .prepare(
        `${insert} platform_activation_steps
         (run_id, tenant_id, step_id, ordinal, status, attempt, detail,
          failure_code, failure_message, started_at, finished_at)
       VALUES (?, ?, ?, ?, 'pending', 0, NULL, NULL, NULL, NULL, NULL)`
      )
      .bind(run.run_id, run.tenant_id, definition.id, definition.ordinal)
  );
  if (exact) {
    const [created] = await db.batch([insertRun, ...insertSteps]);
    if (created.meta.changes === 0) {
      const existing = await readRun(db, scope.tenantId, scope.workspaceId, runId);
      if (existing?.source_ref !== sourceRef)
        return respond({ error: "activation_operation_conflict" }, 409, corsOrigin);
      return getRun(scope, deps, runId, corsOrigin);
    }
  } else {
    await insertRun.run();
    for (const statement of insertSteps) await statement.run();
  }

  const steps = await readSteps(db, run.tenant_id, run.run_id);
  return respond({ run: toRunView(run, steps, []) }, 201, corsOrigin);
}

async function listRuns(
  request: Request,
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  corsOrigin: string
): Promise<Response> {
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("limit") ?? "20");
  const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 50) : 20;

  const result = await db
    .prepare(
      `SELECT * FROM platform_activation_runs
        WHERE tenant_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT ?`
    )
    .bind(scope.tenantId, scope.workspaceId, limit)
    .all<ActivationRunRow>();

  const runs = result.results ?? [];
  return respond(
    {
      runs: runs.map((run) => ({
        runId: run.run_id,
        workspaceId: run.workspace_id,
        sourceKind: run.source_kind,
        sourceRef: run.source_ref,
        status: run.status,
        currentStep: run.current_step,
        configVersion: run.config_version,
        failure:
          run.failure_code && run.failure_message
            ? { code: run.failure_code, message: run.failure_message }
            : null,
        createdAt: run.created_at,
        updatedAt: run.updated_at,
        completedAt: run.completed_at,
      })),
    },
    200,
    corsOrigin
  );
}

async function getRun(
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  runId: string,
  corsOrigin: string
): Promise<Response> {
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  const run = await readRun(db, scope.tenantId, scope.workspaceId, runId);
  // A run belonging to another tenant is indistinguishable from a missing run.
  if (!run) return respond({ error: "activation_run_not_found" }, 404, corsOrigin);

  const [steps, evidence, plans] = await Promise.all([
    readSteps(db, run.tenant_id, run.run_id),
    readEvidence(db, run.tenant_id, run.run_id),
    readPlans(db, run.tenant_id, run.run_id),
  ]);
  const readAt = (deps.now ?? (() => new Date().toISOString()))();
  return respond({ run: toRunView(run, steps, evidence, plans, readAt) }, 200, corsOrigin);
}

/** Reconcile only expired claims whose current steps have repeatable owner effects. */
async function recoverExpiredConnectionClaim(
  db: D1Database,
  run: ActivationRunRow,
  now: string
): Promise<ActivationRunRow> {
  if (run.source_kind !== "connection") return run;
  const cutoff = new Date(Date.parse(now) - ACTIVATION_CLAIM_TIMEOUT_MS).toISOString();
  const steps = await readSteps(db, run.tenant_id, run.run_id);
  const stalled = steps.find(
    (step) =>
      step.status === "in_progress" &&
      step.started_at &&
      step.started_at <= cutoff &&
      RECOVERABLE_CONNECTION_STEPS.includes(step.step_id)
  );
  if (!stalled) return run;
  const code = "activation_step_interrupted",
    message =
      "The previous attempt did not finish. Retry this step to recheck current owner evidence.";
  const results = await db.batch([
    db
      .prepare(
        `UPDATE platform_activation_runs SET status='failed',current_step=?,failure_code=?,failure_message=?,updated_at=?
      WHERE run_id=? AND tenant_id=? AND workspace_id=? AND current_step=? AND status=? AND updated_at=?
      AND EXISTS(SELECT 1 FROM platform_activation_steps WHERE run_id=? AND tenant_id=? AND step_id=? AND attempt=? AND status='in_progress' AND started_at=? AND started_at<=?)`
      )
      .bind(
        stalled.step_id,
        code,
        message,
        now,
        run.run_id,
        run.tenant_id,
        run.workspace_id,
        run.current_step,
        run.status,
        run.updated_at,
        run.run_id,
        run.tenant_id,
        stalled.step_id,
        stalled.attempt,
        stalled.started_at,
        cutoff
      ),
    db
      .prepare(
        `UPDATE platform_activation_steps SET status='failed',detail=?,failure_code=?,failure_message=?,finished_at=?
      WHERE run_id=? AND tenant_id=? AND step_id=? AND attempt=? AND status='in_progress' AND started_at=? AND started_at<=?
      AND EXISTS(SELECT 1 FROM platform_activation_runs WHERE run_id=? AND tenant_id=? AND workspace_id=? AND current_step=? AND status='failed' AND failure_code=? AND updated_at=?)`
      )
      .bind(
        message,
        code,
        message,
        now,
        run.run_id,
        run.tenant_id,
        stalled.step_id,
        stalled.attempt,
        stalled.started_at,
        cutoff,
        run.run_id,
        run.tenant_id,
        run.workspace_id,
        stalled.step_id,
        code,
        now
      ),
  ]);
  if (results.some((result) => result.success !== true))
    throw new Error("activation_recovery_unavailable");
  const current = await readRun(db, run.tenant_id, run.workspace_id, run.run_id);
  if (!current) throw new Error("activation_recovery_unavailable");
  return current;
}

async function executeRunStep(
  request: Request,
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  runId: string,
  stepId: string,
  corsOrigin: string
): Promise<Response> {
  if (!canWriteActivation(scope.membershipRole)) {
    return respond({ error: "activation_forbidden" }, 403, corsOrigin);
  }
  if (!isActivationStepId(stepId)) {
    return respond({ error: "activation_step_unknown", stepId }, 404, corsOrigin);
  }
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  let run = await readRun(db, scope.tenantId, scope.workspaceId, runId);
  if (!run) return respond({ error: "activation_run_not_found" }, 404, corsOrigin);
  const now = (deps.now ?? (() => new Date().toISOString()))();
  run = await recoverExpiredConnectionClaim(db, run, now);
  // A verified run whose required coverage has since lapsed may re-evaluate
  // hydration; it is shown partial, so it must be actionable.
  let coverageLapsed = false;
  if (run.status === "ready" && stepId === "hydration") {
    const lapsedCoverage = toCoverageSummary(await readPlans(db, run.tenant_id, run.run_id), now);
    coverageLapsed = lapsedCoverage !== null && lapsedCoverage.overall !== "covered";
  }
  if (!isAdvanceableRun(run.status) && !coverageLapsed) {
    return respond({ error: "activation_run_closed", status: run.status }, 409, corsOrigin);
  }
  // A partial run may re-evaluate coverage even though the sequence moved past it.
  const reevaluatingCoverage =
    (run.status === "partial" || coverageLapsed) && stepId === "hydration";
  if (run.current_step !== stepId && !reevaluatingCoverage) {
    return respond(
      {
        error: "activation_step_out_of_order",
        expected: run.current_step,
        requested: stepId,
      },
      409,
      corsOrigin
    );
  }

  const steps = await readSteps(db, run.tenant_id, run.run_id);
  const evidence = await readEvidence(db, run.tenant_id, run.run_id);
  const stepRow = steps.find((candidate) => candidate.step_id === stepId);
  if (!stepRow) return respond({ error: "activation_step_unknown", stepId }, 404, corsOrigin);

  const body = asRecord(await request.json().catch(() => null));
  // The browser never supplies a credential, handle or secret reference.
  if (containsCredentialField(body)) {
    return respond({ error: "activation_credential_rejected" }, 422, corsOrigin);
  }
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const attempt = stepRow.attempt + 1;
  const hydrationWasPartial = steps.find((s) => s.step_id === "hydration")?.status === "partial";

  if (run.source_kind === "connection") {
    const inputKeys = [
      "expectedAttempt",
      ...(stepId === "consent" ? ["confirm"] : stepId === "configuration" ? ["config"] : []),
    ];
    if (
      !Number.isInteger(body.expectedAttempt) ||
      Object.keys(body).some((key) => !inputKeys.includes(key))
    ) {
      return respond({ error: "activation_invalid_step_input" }, 422, corsOrigin);
    }
    if (body.expectedAttempt !== stepRow.attempt)
      return respond({ error: "activation_step_changed" }, 409, corsOrigin);
    const claim = await db
      .prepare(
        `UPDATE platform_activation_steps SET status = 'in_progress', attempt = ?, started_at = ?, finished_at = NULL
       WHERE run_id = ? AND tenant_id = ? AND step_id = ? AND attempt = ?
         AND status <> 'in_progress'
         AND EXISTS (SELECT 1 FROM platform_activation_runs
           WHERE run_id = ? AND tenant_id = ? AND workspace_id = ? AND current_step = ? AND status = ? AND updated_at = ?)
         AND NOT EXISTS (SELECT 1 FROM platform_activation_steps WHERE run_id = ? AND status = 'in_progress')`
      )
      .bind(
        attempt,
        now,
        runId,
        run.tenant_id,
        stepId,
        stepRow.attempt,
        runId,
        run.tenant_id,
        run.workspace_id,
        run.current_step,
        run.status,
        run.updated_at,
        runId
      )
      .run();
    if (claim.meta.changes !== 1)
      return respond({ error: "activation_step_changed" }, 409, corsOrigin);
  } else {
    await updateStep(db, run, stepId, {
      status: "in_progress",
      attempt,
      detail: stepRow.detail,
      startedAt: now,
    });
  }

  let outcome: StepOutcome;
  try {
    outcome = await executeStep(stepId, { run, steps, evidence, body, deps, scope });
  } catch {
    outcome = failed("The step failed before it could report a result.", "activation_step_error");
  }

  // Close the claim together with its evidence and run transition. Readers never
  // see the step reopened while the previous attempt is still committing.
  // Publish the candidate and its run ownership together. Otherwise legacy
  // readers can briefly mistake an unlinked configuration for an active one.
  const batch =
    run.source_kind === "connection" || stepId === "configuration"
      ? ([] as D1PreparedStatement[])
      : undefined;
  if (run.source_kind === "connection") {
    const committedAt = (deps.now ?? (() => new Date().toISOString()))();
    batch!.push(
      db
        .prepare(
          `INSERT INTO platform_activation_step_commits(run_id,tenant_id,workspace_id,step_id,attempt,proof,committed_at)
      VALUES(?,?,?,?,?,(SELECT COUNT(*) FROM platform_activation_steps s JOIN platform_activation_runs r ON r.run_id=s.run_id AND r.tenant_id=s.tenant_id
        WHERE s.run_id=? AND s.tenant_id=? AND s.step_id=? AND s.attempt=? AND s.status='in_progress' AND s.started_at=? AND s.started_at>?
        AND r.workspace_id=? AND r.current_step=? AND r.status=? AND r.updated_at=?),?)`
        )
        .bind(
          run.run_id,
          run.tenant_id,
          run.workspace_id,
          stepId,
          attempt,
          run.run_id,
          run.tenant_id,
          stepId,
          attempt,
          now,
          new Date(Date.parse(committedAt) - ACTIVATION_CLAIM_TIMEOUT_MS).toISOString(),
          run.workspace_id,
          run.current_step,
          run.status,
          run.updated_at,
          committedAt
        )
    );
  }
  if ((outcome.status === "succeeded" || outcome.status === "partial") && outcome.statements)
    batch?.push(...outcome.statements);
  if (outcome.evidence && outcome.evidence.length > 0) {
    await writeEvidence(db, run, stepId, outcome.evidence, now, newId, batch);
  }

  if (outcome.status === "partial") {
    if (outcome.clearCoverage) {
      const clear = db
        .prepare(
          "DELETE FROM platform_hydration_plans WHERE run_id = ? AND tenant_id = ? AND workspace_id = ?"
        )
        .bind(run.run_id, run.tenant_id, run.workspace_id);
      if (batch) batch.push(clear);
      else await clear.run();
    }
    const following = nextStepId(stepId);
    await updateStep(
      db,
      run,
      stepId,
      {
        status: "partial",
        attempt,
        detail: outcome.detail,
        failureCode: null,
        failureMessage: null,
        finishedAt: now,
      },
      batch
    );
    await updateRun(
      db,
      run,
      {
        status: "partial",
        currentStep: following ?? stepId,
        failureCode: null,
        failureMessage: null,
        completedAt: null,
        updatedAt: now,
      },
      batch
    );
  } else if (outcome.status === "succeeded") {
    const following = nextStepId(stepId);
    // Only verification can reach `ready`, and only when every required domain
    // is covered. Otherwise the run stays partial, never green.
    let coverageCovered = !hydrationWasPartial || stepId === "hydration";
    if (stepId === "verification") {
      const plans = await readPlans(db, run.tenant_id, run.run_id);
      coverageCovered = toCoverageSummary(plans, now)?.overall === "covered";
    }
    const runStatus: ActivationRunStatus = !coverageCovered
      ? "partial"
      : following
        ? "in_progress"
        : "ready";
    await updateStep(
      db,
      run,
      stepId,
      {
        status: "succeeded",
        attempt,
        detail: outcome.detail,
        failureCode: null,
        failureMessage: null,
        finishedAt: now,
      },
      batch
    );
    if (stepId === "hydration" && reevaluatingCoverage) {
      // Coverage changed, so the projection refresh and verification no longer
      // describe the current state. Reopen them.
      for (const reopened of ["projection", "verification"] as const) {
        const row = steps.find((s) => s.step_id === reopened);
        await updateStep(
          db,
          run,
          reopened,
          {
            status: "pending",
            attempt: row?.attempt ?? 0,
            detail: null,
          },
          batch
        );
      }
    }
    await updateRun(
      db,
      run,
      {
        status: runStatus,
        currentStep: following ?? stepId,
        planHash: outcome.patch?.planHash ?? null,
        configVersion: outcome.patch?.configVersion ?? null,
        failureCode: null,
        failureMessage: null,
        completedAt: runStatus === "ready" ? now : null,
        updatedAt: now,
      },
      batch
    );
  } else {
    const runStatus: ActivationRunStatus =
      outcome.status === "awaiting_input"
        ? "awaiting_input"
        : outcome.status === "blocked"
          ? "blocked"
          : "failed";
    await updateStep(
      db,
      run,
      stepId,
      {
        status: outcome.status,
        attempt,
        detail: outcome.detail,
        failureCode: outcome.status === "awaiting_input" ? null : outcome.code,
        failureMessage: outcome.status === "awaiting_input" ? null : outcome.detail,
        finishedAt: now,
      },
      batch
    );
    await updateRun(
      db,
      run,
      {
        status: runStatus,
        // The run stays on the step that did not close, so resume re-enters here.
        currentStep: stepId,
        failureCode: outcome.status === "awaiting_input" ? null : outcome.code,
        failureMessage: outcome.status === "awaiting_input" ? null : outcome.detail,
        updatedAt: now,
      },
      batch
    );
  }

  if (batch) {
    try {
      const committed = await db.batch(batch);
      if (committed.some((result) => result.success !== true))
        throw new Error("activation_commit_unavailable");
    } catch (error) {
      // These steps read current owners, write scoped/idempotent coverage, or
      // invalidate caches. Configuration writes are in the failed atomic batch.
      // Keep this allowlist explicit: a future step with an uncertain external
      // effect needs owner reconciliation, not permission to repeat that effect.
      const retryableSteps = RECOVERABLE_CONNECTION_STEPS;
      if (retryableSteps.includes(stepId)) {
        const failureCode =
          stepId === "configuration"
            ? "configuration_persist_failed"
            : "activation_step_persist_failed";
        const failureMessage =
          stepId === "configuration"
            ? "Configuration could not be saved. Retry this step."
            : "The step outcome could not be saved. Retry to recheck current owner evidence.";
        // A rejected batch may be an acknowledgement lost after commit. Release
        // only this exact still-open claim; never overwrite a committed outcome
        // or a subsequent attempt. The run and claim move together atomically.
        await db.batch([
          db
            .prepare(
              `UPDATE platform_activation_runs SET status = 'failed', current_step = ?,
               failure_code = ?, failure_message = ?, updated_at = ?
             WHERE run_id = ? AND tenant_id = ? AND workspace_id = ?
               AND current_step = ? AND status = ? AND updated_at = ?
               AND EXISTS (SELECT 1 FROM platform_activation_steps
                 WHERE run_id = ? AND tenant_id = ? AND step_id = ? AND attempt = ? AND status = 'in_progress')`
            )
            .bind(
              stepId,
              failureCode,
              failureMessage,
              now,
              run.run_id,
              run.tenant_id,
              run.workspace_id,
              run.current_step,
              run.status,
              run.updated_at,
              run.run_id,
              run.tenant_id,
              stepId,
              attempt
            ),
          db
            .prepare(
              `UPDATE platform_activation_steps SET status = 'failed', detail = ?,
               failure_code = ?, failure_message = ?, finished_at = ?
             WHERE run_id = ? AND tenant_id = ? AND step_id = ? AND attempt = ? AND status = 'in_progress'
               AND EXISTS (SELECT 1 FROM platform_activation_runs
                 WHERE run_id = ? AND tenant_id = ? AND workspace_id = ? AND current_step = ?
                   AND status = 'failed' AND failure_code = ? AND updated_at = ?)`
            )
            .bind(
              failureMessage,
              failureCode,
              failureMessage,
              now,
              run.run_id,
              run.tenant_id,
              stepId,
              attempt,
              run.run_id,
              run.tenant_id,
              run.workspace_id,
              stepId,
              failureCode,
              now
            ),
        ]);
      }
      throw error;
    }
  }

  const [freshRun, freshSteps, freshEvidence, freshPlans] = await Promise.all([
    readRun(db, run.tenant_id, run.workspace_id, run.run_id),
    readSteps(db, run.tenant_id, run.run_id),
    readEvidence(db, run.tenant_id, run.run_id),
    readPlans(db, run.tenant_id, run.run_id),
  ]);
  return respond(
    { run: toRunView(freshRun ?? run, freshSteps, freshEvidence, freshPlans, now) },
    outcome.status === "succeeded" || outcome.status === "partial" ? 200 : 409,
    corsOrigin
  );
}

async function resumeRun(
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  runId: string,
  corsOrigin: string
): Promise<Response> {
  if (!canWriteActivation(scope.membershipRole)) {
    return respond({ error: "activation_forbidden" }, 403, corsOrigin);
  }
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  let run = await readRun(db, scope.tenantId, scope.workspaceId, runId);
  if (!run) return respond({ error: "activation_run_not_found" }, 404, corsOrigin);
  run = await recoverExpiredConnectionClaim(
    db,
    run,
    (deps.now ?? (() => new Date().toISOString()))()
  );
  if (!isAdvanceableRun(run.status)) {
    return respond({ error: "activation_run_closed", status: run.status }, 409, corsOrigin);
  }

  const steps = await readSteps(db, run.tenant_id, run.run_id);
  const firstOpen = ACTIVATION_STEP_IDS.find((id) => {
    const row = steps.find((candidate) => candidate.step_id === id);
    return !row || !isClosedStep(row.status);
  });
  if (!firstOpen) {
    return respond({ error: "activation_run_closed", status: run.status }, 409, corsOrigin);
  }

  const now = (deps.now ?? (() => new Date().toISOString()))();
  if (run.source_kind === "connection") {
    const result = await db
      .prepare(
        `UPDATE platform_activation_runs SET status = 'in_progress', current_step = ?,
           failure_code = NULL, failure_message = NULL, updated_at = ?
       WHERE run_id = ? AND tenant_id = ? AND workspace_id = ? AND current_step = ? AND status = ? AND updated_at = ?
         AND NOT EXISTS (SELECT 1 FROM platform_activation_steps WHERE run_id = ? AND status = 'in_progress')`
      )
      .bind(
        firstOpen,
        now,
        runId,
        run.tenant_id,
        run.workspace_id,
        run.current_step,
        run.status,
        run.updated_at,
        runId
      )
      .run();
    if (result.meta.changes !== 1)
      return respond({ error: "activation_step_in_progress_or_changed" }, 409, corsOrigin);
  } else {
    await updateRun(db, run, {
      status: "in_progress",
      currentStep: firstOpen,
      failureCode: null,
      failureMessage: null,
      updatedAt: now,
    });
  }

  const [freshRun, freshSteps, freshEvidence] = await Promise.all([
    readRun(db, run.tenant_id, run.workspace_id, run.run_id),
    readSteps(db, run.tenant_id, run.run_id),
    readEvidence(db, run.tenant_id, run.run_id),
  ]);
  return respond({ run: toRunView(freshRun ?? run, freshSteps, freshEvidence) }, 200, corsOrigin);
}

async function rollbackRun(
  scope: WorkspaceActivationScope,
  deps: ActivationRunDeps,
  runId: string,
  corsOrigin: string
): Promise<Response> {
  if (!canWriteActivation(scope.membershipRole)) {
    return respond({ error: "activation_forbidden" }, 403, corsOrigin);
  }
  const db = deps.db;
  if (!db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  const run = await readRun(db, scope.tenantId, scope.workspaceId, runId);
  if (!run) return respond({ error: "activation_run_not_found" }, 404, corsOrigin);
  if (run.source_kind === "connection")
    return respond({ error: "activation_rollback_unavailable" }, 409, corsOrigin);
  if (run.status === "rolled_back") {
    return respond({ error: "activation_run_closed", status: run.status }, 409, corsOrigin);
  }

  const steps = await readSteps(db, run.tenant_id, run.run_id);
  const now = (deps.now ?? (() => new Date().toISOString()))();
  const newId = deps.newId ?? (() => crypto.randomUUID());

  // Reverse order: the last thing that closed is the first thing undone.
  const completed = [...steps]
    .filter((step) => step.status === "succeeded")
    .sort((a, b) => b.ordinal - a.ordinal);

  for (const step of completed) {
    await updateStep(db, run, step.step_id, {
      status: "rolled_back",
      attempt: step.attempt,
      detail: `Rolled back at ${now}.`,
      failureCode: null,
      failureMessage: null,
      finishedAt: now,
    });
    await writeEvidence(
      db,
      run,
      step.step_id,
      [
        {
          kind: "rollback",
          source: "operator",
          payload: { stepId: step.step_id, previousStatus: step.status, rolledBackAt: now },
        },
      ],
      now,
      newId
    );
  }

  // The versioned configuration is append-only, so rollback supersedes the
  // intent rather than deleting a version. Projections must be invalidated so
  // nothing keeps serving the rolled-back configuration.
  const invalidation = await deps
    .invalidateProjections({
      tenantId: run.tenant_id,
      workspaceId: run.workspace_id,
      configSha: run.plan_hash,
    })
    .catch(() => ({ ok: false as const, reason: "invalidation_failed" }));

  await writeEvidence(
    db,
    run,
    run.current_step,
    [
      {
        kind: "rollback_invalidation",
        source: "context_fetch",
        payload: invalidation.ok
          ? { ok: true, keys: invalidation.keys }
          : { ok: false, reason: invalidation.reason },
      },
    ],
    now,
    newId
  );

  await updateRun(db, run, {
    status: "rolled_back",
    currentStep: run.current_step,
    failureCode: null,
    failureMessage: null,
    completedAt: now,
    updatedAt: now,
  });

  const [freshRun, freshSteps, freshEvidence] = await Promise.all([
    readRun(db, run.tenant_id, run.workspace_id, run.run_id),
    readSteps(db, run.tenant_id, run.run_id),
    readEvidence(db, run.tenant_id, run.run_id),
  ]);
  return respond({ run: toRunView(freshRun ?? run, freshSteps, freshEvidence) }, 200, corsOrigin);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const RUNS_PATH = "/api/v1/activation/runs";
export const ACTIVATION_SOURCES_PATH = "/api/v1/activation/sources";

export async function handleActivationRunRequest(
  request: Request,
  scope: ActivationRunScope,
  deps: ActivationRunDeps,
  corsOrigin: string
): Promise<Response> {
  if (!scope.tenantId) return respond({ error: "tenant_required" }, 409, corsOrigin);
  if (!canReadActivation(scope.membershipRole)) {
    return respond({ error: "activation_forbidden" }, 403, corsOrigin);
  }

  if (!deps.db)
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);
  let workspaceId: string;
  try {
    workspaceId = await deps.resolveWorkspaceId(scope.tenantId);
  } catch {
    return respond({ error: "workspace_unavailable", retryable: true }, 503, corsOrigin);
  }
  const expectedWorkspace = request.headers.get("x-expected-workspace-id");
  if (expectedWorkspace !== null && expectedWorkspace !== workspaceId) {
    return respond({ error: "activation_workspace_changed" }, 409, corsOrigin);
  }
  const resolvedScope = { ...scope, tenantId: scope.tenantId, workspaceId };
  const path = new URL(request.url).pathname;
  if (path === ACTIVATION_SOURCES_PATH) {
    if (request.method !== "GET") return respond({ error: "method_not_allowed" }, 405, corsOrigin);
    if (!canWriteActivation(scope.membershipRole))
      return respond({ error: "activation_forbidden" }, 403, corsOrigin);
    if (!deps.listConnectionSources)
      return respond({ error: "activation_sources_unavailable", retryable: true }, 503, corsOrigin);
    try {
      const sources = await deps.listConnectionSources(
        resolvedScope.tenantId,
        workspaceId,
        scope.actorId
      );
      return respond(
        { sources: sources.map(({ id, name, health }) => ({ id, name, health })) },
        200,
        corsOrigin
      );
    } catch {
      return respond({ error: "activation_sources_unavailable", retryable: true }, 503, corsOrigin);
    }
  }

  const rest = path.slice(RUNS_PATH.length).replace(/^\/+|\/+$/g, "");
  const segments = rest.length > 0 ? rest.split("/") : [];

  try {
    if (segments.length === 0) {
      if (request.method === "GET") return await listRuns(request, resolvedScope, deps, corsOrigin);
      if (request.method === "POST")
        return await startRun(request, resolvedScope, deps, corsOrigin);
      return respond({ error: "method_not_allowed" }, 405, corsOrigin);
    }

    const [runId, action, stepId] = segments;

    if (segments.length === 1) {
      if (request.method !== "GET")
        return respond({ error: "method_not_allowed" }, 405, corsOrigin);
      return await getRun(resolvedScope, deps, runId, corsOrigin);
    }

    if (request.method !== "POST") return respond({ error: "method_not_allowed" }, 405, corsOrigin);

    if (action === "steps" && stepId) {
      return await executeRunStep(request, resolvedScope, deps, runId, stepId, corsOrigin);
    }
    if (action === "resume" && segments.length === 2) {
      return await resumeRun(resolvedScope, deps, runId, corsOrigin);
    }
    if (action === "rollback" && segments.length === 2) {
      return await rollbackRun(resolvedScope, deps, runId, corsOrigin);
    }
    return respond({ error: "activation_route_unknown" }, 404, corsOrigin);
  } catch {
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);
  }
}
