// Stores for the Spine Fabric SQL plane: the canonical Postgres tables (governed plans, receipts, sync journal,
// connector bindings and agent runs), reached from the API Worker through Hyperdrive. Any client that runs a
// parameterised query and returns rows will do: postgres.js in the Worker, PGlite in tests.
import type { GovernedExecutionStore } from "../../../database/src/governed-execution";
import type { ModelDelegationStore } from "../../../database/src/model-delegation";
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from "../../../../contracts/governed-execution";
import type { DelegationTrace, ModelDelegationRecord } from "../../../../contracts/model-delegation";

export type SqlClient = { query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]> };

/** Splits a migration file at its statement-breakpoint markers. */
export function migrationStatements(source: string): string[] {
  return source.split("--> statement-breakpoint").map((statement) => statement.trim()).filter((statement) => statement.replace(/^--.*$/gm, "").trim().length > 0);
}

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString());
/** JSON travels as text and is cast in SQL ($n::text::text::jsonb), so every driver stores an object, never a JSON string. */
const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
/** Key order is not preserved by jsonb, so plans are compared with keys sorted. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const parsed = (value: unknown) => (typeof value === "string" ? JSON.parse(value) as unknown : value ?? null);

type BindingRow = { id: string; tenant_id: string; workspace_id: string; provider_id: string; subject_type: string; subject_id: string; transport: string; capability_id: string; lifecycle_stage: string; oauth_custody: string; credential_ref: string; readback_state: string };
type PlanRow = { plan_hash: string; tenant_id: string; workspace_id: string; binding_id: string; capability_id: string; operation: string; payload: unknown; expected_state: unknown; state: string; correlation_id: string; created_by: string; approved_by: string | null; audit_reason: string | null; created_at: unknown; updated_at: unknown };
type ReceiptRow = { id: string; plan_hash: string; provider: string; idempotency_key: string; stage: string; evidence: string; provider_receipt: unknown; independent_readback: unknown; canonical_version: string | null; created_at: unknown; updated_at: unknown };
type SyncRow = { id: string; origin_event_id: string; tenant_id: string; workspace_id: string; provider_id: string; connection_id: string; direction: string; state: string; plan_hash: string | null; created_at: unknown };
type RunRow = { id: string; work_id: string; agent_id: string; tenant_id: string; workspace_id: string; model_route_id: string | null; context_revision: number; state: string; trace: unknown; created_at: unknown; updated_at: unknown };

const binding = (row: BindingRow): TenantConnectorBinding => ({
  id: row.id, tenantId: row.tenant_id, workspaceId: row.workspace_id, providerId: row.provider_id, subjectType: row.subject_type as TenantConnectorBinding["subjectType"],
  subjectId: row.subject_id, transport: row.transport as TenantConnectorBinding["transport"], capabilityId: row.capability_id as TenantConnectorBinding["capabilityId"],
  lifecycleStage: row.lifecycle_stage, oauthCustody: row.oauth_custody, credentialRef: row.credential_ref, readbackState: row.readback_state,
});

const plan = (row: PlanRow): GovernedActionPlan => ({
  planHash: row.plan_hash, tenantId: row.tenant_id, workspaceId: row.workspace_id, bindingId: row.binding_id, capabilityId: row.capability_id as GovernedActionPlan["capabilityId"],
  operation: row.operation as GovernedActionPlan["operation"], payload: parsed(row.payload) as Record<string, unknown>, expectedState: parsed(row.expected_state) as Record<string, unknown>,
  state: row.state as GovernedActionPlan["state"], correlationId: row.correlation_id, createdBy: row.created_by, approvedBy: row.approved_by, auditReason: row.audit_reason,
  createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});

const receipt = (row: ReceiptRow): GovernedExecutionReceipt => ({
  id: row.id, planHash: row.plan_hash, provider: row.provider, idempotencyKey: row.idempotency_key, stage: row.stage as GovernedExecutionReceipt["stage"],
  evidence: row.evidence as GovernedExecutionReceipt["evidence"], providerReceipt: parsed(row.provider_receipt), independentReadback: parsed(row.independent_readback),
  canonicalVersion: row.canonical_version, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});

const syncEvent = (row: SyncRow): SyncJournalEvent => ({
  id: row.id, originEventId: row.origin_event_id, tenantId: row.tenant_id, workspaceId: row.workspace_id, providerId: row.provider_id, connectionId: row.connection_id,
  direction: row.direction as SyncJournalEvent["direction"], state: row.state, planHash: row.plan_hash, createdAt: iso(row.created_at),
});

const planColumns = "plan_hash, tenant_id, workspace_id, binding_id, capability_id, operation, payload, expected_state, state, correlation_id, created_by, approved_by, audit_reason, created_at, updated_at";
const receiptColumns = "r.id, r.plan_hash, r.provider, r.idempotency_key, r.stage, r.evidence, r.provider_receipt, r.independent_readback, r.canonical_version, r.created_at, r.updated_at";
const bindingColumns = "id, tenant_id, workspace_id, provider_id, subject_type, subject_id, transport, capability_id, lifecycle_stage, oauth_custody, credential_ref, readback_state";
const syncColumns = "id, origin_event_id, tenant_id, workspace_id, provider_id, connection_id, direction, state, plan_hash, created_at";

export function createPostgresGovernedExecutionStore(sql: SqlClient): GovernedExecutionStore {
  /** Decides a plan only while it is still a proposal; the update is the claim, so two callers cannot both win. */
  const setDecision = async (planHash: string, state: "approved" | "rejected", approvedBy: string, auditReason: string) => {
    const rows = await sql.query(`update governed_action_plans set state = $2, approved_by = $3, audit_reason = $4, updated_at = now() where plan_hash = $1 and state = 'proposal' returning plan_hash`, [planHash, state, approvedBy, auditReason]);
    if (rows.length) return;
    const exists = await sql.query(`select 1 from governed_action_plans where plan_hash = $1`, [planHash]);
    throw new Error(exists.length ? "plan_not_approvable" : "plan_not_found");
  };
  return {
    kind: "postgres",
    async getBinding(tenantId, workspaceId, bindingId) {
      const rows = await sql.query<BindingRow>(`select ${bindingColumns} from tenant_connector_bindings where id = $1 and tenant_id = $2 and workspace_id = $3`, [bindingId, tenantId, workspaceId]);
      return rows[0] ? binding(rows[0]) : null;
    },
    async putBinding(value) {
      await sql.query(
        `insert into tenant_connector_bindings (${bindingColumns}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         on conflict (id) do update set lifecycle_stage = excluded.lifecycle_stage, readback_state = excluded.readback_state, updated_at = now()
         where tenant_connector_bindings.tenant_id = excluded.tenant_id and tenant_connector_bindings.workspace_id = excluded.workspace_id`,
        [value.id, value.tenantId, value.workspaceId, value.providerId, value.subjectType, value.subjectId, value.transport, value.capabilityId, value.lifecycleStage, value.oauthCustody, value.credentialRef, value.readbackState],
      );
      return { ...value };
    },
    async listBindings(tenantId, workspaceId) {
      return (await sql.query<BindingRow>(`select ${bindingColumns} from tenant_connector_bindings where tenant_id = $1 and workspace_id = $2 order by id`, [tenantId, workspaceId])).map(binding);
    },
    async putPlan(value) {
      await sql.query(
        `insert into governed_action_plans (${planColumns}) values ($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8::text::jsonb, $9, $10, $11, $12, $13, $14, $15) on conflict (plan_hash) do nothing`,
        [value.planHash, value.tenantId, value.workspaceId, value.bindingId, value.capabilityId, value.operation, json(value.payload), json(value.expectedState), value.state, value.correlationId, value.createdBy, value.approvedBy, value.auditReason, value.createdAt, value.updatedAt],
      );
      const stored = (await sql.query<PlanRow>(`select ${planColumns} from governed_action_plans where plan_hash = $1`, [value.planHash])).map(plan)[0];
      const same = stored && stored.tenantId === value.tenantId && stored.workspaceId === value.workspaceId && stored.bindingId === value.bindingId
        && stableJson(stored.payload) === stableJson(value.payload) && stableJson(stored.expectedState) === stableJson(value.expectedState);
      if (!same) throw new Error("plan_hash_conflict");
      return stored;
    },
    async getPlan(planHash) {
      return (await sql.query<PlanRow>(`select ${planColumns} from governed_action_plans where plan_hash = $1`, [planHash])).map(plan)[0] ?? null;
    },
    async listPlans(tenantId, workspaceId) {
      return (await sql.query<PlanRow>(`select ${planColumns} from governed_action_plans where tenant_id = $1 and workspace_id = $2 order by created_at desc`, [tenantId, workspaceId])).map(plan);
    },
    async listReceipts(tenantId, workspaceId) {
      return (await sql.query<ReceiptRow>(
        `select ${receiptColumns} from execution_receipts r join governed_action_plans p on p.plan_hash = r.plan_hash where p.tenant_id = $1 and p.workspace_id = $2 order by r.created_at desc`,
        [tenantId, workspaceId],
      )).map(receipt);
    },
    async markApproved(planHash, approvedBy, auditReason) { await setDecision(planHash, "approved", approvedBy, auditReason); },
    async markRejected(planHash, approvedBy, auditReason) { await setDecision(planHash, "rejected", approvedBy, auditReason); },
    async claimExecution(scope, planHash) {
      const owned = await sql.query<{ plan_hash: string }>(
        `select p.plan_hash from governed_action_plans p where p.plan_hash = $1 and p.tenant_id = $2 and p.workspace_id = $3 and p.state = 'approved' and not exists (select 1 from execution_receipts r where r.plan_hash = p.plan_hash)`,
        [planHash, scope.tenantId, scope.workspaceId],
      );
      return Boolean(owned[0]);
    },
    async putReceipt(scope, value) {
      const owned = await sql.query<{ plan_hash: string }>(
        `select plan_hash from governed_action_plans where plan_hash = $1 and tenant_id = $2 and workspace_id = $3`,
        [value.planHash, scope.tenantId, scope.workspaceId],
      );
      if (!owned[0]) throw new Error("receipt_scope_conflict");
      await sql.query(
        `insert into execution_receipts (id, plan_hash, provider, idempotency_key, stage, evidence, provider_receipt, independent_readback, canonical_version, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8::text::jsonb, $9, $10, $11)
         on conflict (idempotency_key) do update set stage = excluded.stage, provider_receipt = excluded.provider_receipt, independent_readback = excluded.independent_readback,
           canonical_version = excluded.canonical_version, updated_at = excluded.updated_at`,
        [value.id, value.planHash, value.provider, value.idempotencyKey, value.stage, value.evidence, json(value.providerReceipt), json(value.independentReadback), value.canonicalVersion, value.createdAt, value.updatedAt],
      );
      return { ...value };
    },
    async getReceipt(scope, planHash) {
      return (await sql.query<ReceiptRow>(
        `select ${receiptColumns} from execution_receipts r join governed_action_plans p on p.plan_hash = r.plan_hash where r.plan_hash = $1 and p.tenant_id = $2 and p.workspace_id = $3 order by r.updated_at desc limit 1`,
        [planHash, scope.tenantId, scope.workspaceId],
      )).map(receipt)[0] ?? null;
    },
    async appendSync(event) {
      const inserted = await sql.query<SyncRow>(
        `insert into sync_journal_events (id, origin_event_id, tenant_id, workspace_id, provider_id, connection_id, direction, state, plan_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (tenant_id, workspace_id, provider_id, connection_id, origin_event_id) do nothing returning ${syncColumns}`,
        [`sync_${crypto.randomUUID()}`, event.originEventId, event.tenantId, event.workspaceId, event.providerId, event.connectionId, event.direction, event.state, event.planHash],
      );
      if (inserted[0]) return syncEvent(inserted[0]);
      const existing = await sql.query<SyncRow>(
        `select ${syncColumns} from sync_journal_events where tenant_id = $1 and workspace_id = $2 and provider_id = $3 and connection_id = $4 and origin_event_id = $5`,
        [event.tenantId, event.workspaceId, event.providerId, event.connectionId, event.originEventId],
      );
      return syncEvent(existing[0]);
    },
    async listSync(tenantId, workspaceId) {
      return (await sql.query<SyncRow>(`select ${syncColumns} from sync_journal_events where tenant_id = $1 and workspace_id = $2 order by created_at`, [tenantId, workspaceId])).map(syncEvent);
    },
  };
}

/** What agent_runs keeps in its trace column beyond its own columns, as the Console's Postgres store does. */
type StoredTrace = { agentName: string; provider: string | null; model: string | null; reason: string | null; output: string | null; usage: unknown; events: DelegationTrace[] };

const run = (row: RunRow): ModelDelegationRecord => {
  const trace = (parsed(row.trace) ?? {}) as Partial<StoredTrace>;
  return {
    id: row.id, workId: row.work_id, agentId: row.agent_id, agentName: trace.agentName ?? row.agent_id, tenantId: row.tenant_id, workspaceId: row.workspace_id,
    modelRouteId: row.model_route_id, provider: trace.provider ?? null, model: trace.model ?? null, contextRevision: Number(row.context_revision), autonomy: "read",
    state: row.state as ModelDelegationRecord["state"], reason: trace.reason ?? null, output: trace.output ?? null, usage: trace.usage ?? null,
    trace: Array.isArray(trace.events) ? trace.events : [], simulated: false, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  };
};

const runColumns = "id, work_id, agent_id, tenant_id, workspace_id, model_route_id, context_revision, state, trace, created_at, updated_at";

export function createPostgresModelDelegationStore(sql: SqlClient): ModelDelegationStore {
  return {
    kind: "postgres",
    async put(record) {
      const trace: StoredTrace = { agentName: record.agentName, provider: record.provider, model: record.model, reason: record.reason, output: record.output, usage: record.usage, events: record.trace };
      await sql.query(
        `insert into agent_runs (id, work_id, agent_id, tenant_id, workspace_id, model_route_id, context_revision, autonomy, state, trace, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'read', $8, $9::text::jsonb, $10, $11)
         on conflict (id) do update set model_route_id = excluded.model_route_id, state = excluded.state, trace = excluded.trace, updated_at = excluded.updated_at
         where agent_runs.tenant_id = excluded.tenant_id and agent_runs.workspace_id = excluded.workspace_id`,
        [record.id, record.workId, record.agentId, record.tenantId, record.workspaceId, record.modelRouteId, record.contextRevision, record.state, json(trace), record.createdAt, record.updatedAt],
      );
      return structuredClone(record);
    },
    async get(tenantId, workspaceId, id) {
      return (await sql.query<RunRow>(`select ${runColumns} from agent_runs where id = $1 and tenant_id = $2 and workspace_id = $3`, [id, tenantId, workspaceId])).map(run)[0] ?? null;
    },
    async list(tenantId, workspaceId, limit = 30) {
      return (await sql.query<RunRow>(`select ${runColumns} from agent_runs where tenant_id = $1 and workspace_id = $2 order by created_at desc limit $3`, [tenantId, workspaceId, Math.min(Math.max(limit, 1), 100)])).map(run);
    },
  };
}
