/**
 * Response shapes for the shared Workbench services, mirrored from the Gateway
 * handlers that serve them (services/gateway/src). Optional fields are optional
 * because the Gateway omits them — callers must not substitute defaults.
 */

// ─── Session (One Access) ────────────────────────────────────────────────────

export interface SessionUser {
  id: string;
  email?: string;
  name?: string;
  role?: string;
}

export interface SessionTenant {
  id: string;
  name?: string | null;
  slug?: string | null;
  plan?: string | null;
}

export interface WorkProfile {
  projectionId: string;
  [key: string]: unknown;
}

/** `GET /api/v1/auth/me` */
export interface SessionResponse {
  user: SessionUser;
  tenant: SessionTenant | null;
  tenant_id: string | null;
  needsTenantSelection: boolean;
  tenants?: ReadonlyArray<{ id: string; name: string }>;
  work_profile: WorkProfile | null;
  needs_work_profile: boolean;
  [key: string]: unknown;
}

/** `GET /api/v1/workbench/actor` — execution authority resolved by the Gateway. */
export interface WorkbenchActor {
  actor_id: string;
  actor_type: "human";
  tenant_id: string;
  workspace_id: string;
  roles: readonly string[];
}

// ─── Work ────────────────────────────────────────────────────────────────────

export interface WorkItem {
  id: string;
  title?: string;
  status?: string;
  objective?: string | null;
  due_date?: string | null;
  owner_user_id?: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

/** `GET /api/v1/work` */
export interface WorkListResponse {
  scope: "mine" | "all";
  items: readonly WorkItem[];
  total: number;
  workbench_state?: string;
  empty?: true;
  next_actions?: readonly string[];
}

export interface CreateWorkInput {
  title: string;
  objective?: string;
  note?: string;
  /** ISO date, `YYYY-MM-DD`. */
  dueDate?: string;
  /** Must be an active member of the caller's tenant; checked by the Gateway. */
  ownerId?: string;
}

// ─── Twin ────────────────────────────────────────────────────────────────────

/** What the user is looking at, so Twin answers about the current item. */
export interface TwinFocus {
  workId?: string;
  entityType?: string;
  entityId?: string;
  entityName?: string;
  route?: string;
}

export interface TwinAskInput {
  query: string;
  focus?: TwinFocus;
  accountId?: string;
}

export interface TwinWorkspaceScope {
  tenantId: string;
  workspaceId: string;
  principalId: string;
}

export interface TwinAskResponse {
  version: "workspace-twin-answer.v1";
  scope: TwinWorkspaceScope;
  response: string;
  citations: readonly string[];
  canonicalAuthority: false;
}

export interface TwinPlanInput {
  /** Reuse this key when retrying one proposal request; uncertain inference is never repeated automatically. */
  requestKey?: string;
  objective: string;
  focus?: TwinFocus;
}

/** A saved reasoning proposal; it neither creates Work nor authorizes execution. */
export interface TwinPlanResponse {
  version: "workspace-twin-plan.v1";
  scope: TwinWorkspaceScope;
  planId: string;
  createdAt: string;
  policyRevision: number;
  proposal: {
    type: "read_only_plan";
    text: string;
    executionAuthorized: false;
    canonicalAuthority: false;
  };
}

export interface TwinEvidenceItem {
  id: string;
  sourceRef: string;
  summary?: string;
  freshness?: string;
  authority?: string;
}

export interface TwinProposalAction {
  kind: string;
  target: string;
  params: Record<string, unknown>;
  capabilities: readonly string[];
}

export type TwinApprovalPosture = "not_executable" | "auto_read" | "requires_approval";

/** Exact body the Gateway accepts at `POST /api/v1/handoff/prepare`. */
export interface HandoffPrepareBody {
  capabilities: readonly string[];
  action: { kind: string; target: string; params: Record<string, unknown> };
  work: { id: string };
}

/** `POST /api/v1/twin/propose` — an evidence-grounded, bounded proposal. */
export interface TwinProposal {
  proposal_id: string;
  work: { id: string; title?: string; status?: string };
  executable: boolean;
  non_executable_reason?: "no_bound_capability" | "capabilities_unresolved" | string;
  intent: string;
  action: TwinProposalAction;
  capabilities: readonly string[];
  resolved_routes: ReadonlyArray<{ capabilityId: string; provider: string; adapter: string }>;
  governance: { approval: TwinApprovalPosture; note: string };
  evidence_basis: unknown;
  rationale: string;
  prepare_body: HandoffPrepareBody | null;
  next_actions?: readonly string[];
}

export interface TwinProposalResponse {
  proposal: TwinProposal;
  reason?: string;
}

export interface TwinHandoffInput {
  domain: string;
  source?: string;
  entityId?: string;
  entityType?: string;
  entityName?: string;
  insightId?: string;
  insightTitle?: string;
  prompt?: string;
}

// ─── Governed execution (handoff packages) ───────────────────────────────────

export type HandoffState =
  | "PROPOSED"
  | "APPROVED"
  | "EXECUTING"
  | "AWAITING_OUTCOME"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

/** `POST /api/v1/handoff/prepare` */
export interface PreparedHandoff {
  package_id: string;
  state: HandoffState;
  adapter_target: string;
  resolved_routes: ReadonlyArray<{ capabilityId: string; provider?: string; adapter?: string }>;
  approval_mode: "auto_read" | "requires_approval";
  expires_at: string;
}

/** `POST /api/v1/handoff/:id/approve` */
export interface HandoffDecisionResult {
  package_id: string;
  state: HandoffState;
  from_state: HandoffState;
}

export interface HandoffHistoryEntry {
  id?: string;
  from_state: HandoffState | null;
  to_state: HandoffState;
  actor?: string;
  reason?: string;
  occurred_at?: string;
}

export interface HandoffOutcome {
  id?: string;
  status?: "success" | "failure" | "partial" | string;
  source?: string;
  evidence?: unknown;
  occurred_at?: string;
  verified_at?: string | null;
  [key: string]: unknown;
}

/** `GET /api/v1/handoff/:id/state` — reconciliation view. */
export interface HandoffStateResponse {
  package_id: string;
  adapter_target: string;
  state: HandoffState;
  payload: unknown;
  created_at: string;
  updated_at: string;
  expires_at: string;
  history: readonly HandoffHistoryEntry[];
  outcomes: readonly HandoffOutcome[];
}

// ─── Connectors ──────────────────────────────────────────────────────────────

export interface ConnectorCatalogEntry {
  id: string;
  name: string;
  category: string;
  connectionMethod?: string;
  domains?: readonly string[];
  capabilities?: { auth: boolean; webhook: boolean; mcp: readonly string[] };
  connected?: boolean;
  [key: string]: unknown;
}

// ─── Continuity ──────────────────────────────────────────────────────────────

/** `GET /api/v1/continuity` */
export interface ContinuityStatus {
  contract: "continuity-status.v1";
  tenant_id: string;
  state: "active" | "none" | "unavailable";
  active_work: {
    work_id: string | null;
    entity_id: string | null;
    entity_type: string | null;
    route: string | null;
    view_id: string | null;
    last_event: string | null;
    occurred_at: string | null;
    expires_at: string | null;
  } | null;
  links: Record<string, string>;
}

/** Actual canonical-admission observations, not generated business alerts. */
export interface TwinAdmissionSignals {
  version: "workspace-twin-signals.v1";
  scope: TwinWorkspaceScope;
  source: "canonical_admission";
  observedAt: string;
  inferencePerformed: false;
  truncated: boolean;
  signals: ReadonlyArray<{ id: string; entityId: string; label: string; entityType: string; version: number; admittedAt: string; evidenceRef: string }>;
}
