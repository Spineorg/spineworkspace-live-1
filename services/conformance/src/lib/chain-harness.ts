/**
 * Cross-service execution-chain harness.
 *
 * Composes the real service entrypoints — Govern, Hermes, Connector, Pipeline —
 * in-process over in-memory platform primitives. The only test double standing
 * in for an external system is {@link ProviderTransport}, which occupies the
 * LOADER seam: the documented provider-transport boundary where a managed
 * integration or native adapter would call Salesforce/HubSpot.
 *
 * Everything else is the real code path:
 *   Govern prepare → authority store → Hermes verify → Connector rebind →
 *   provider transport → Connector observe → reconcile → Pipeline promote.
 */

import type { D1Like, D1StatementLike } from "@spineworkspace/capability";

// ── Shared identifiers ──────────────────────────────────────────────────────

export const TENANT = "ten_acme";
export const WORKSPACE = "wsp_revenue";
export const ACTOR = "act_rep";
export const APPROVER = "act_manager";
export const SERVICE_SECRET = "svc-secret";
export const APPROVAL_SIGNING_SECRET = "approval-secret";

export const SALESFORCE_CONNECTION = {
  id: "con_sfdc_acme",
  tenant_id: TENANT,
  workspace_id: WORKSPACE,
  connector_id: "cnr_salesforce",
  connection_type: "salesforce",
  provider: "salesforce",
  granted_scopes: JSON.stringify(["api", "refresh_token"]),
  status: "healthy",
  authorization_status: "active",
  owner_actor_id: null,
  last_checked_at: null,
};

export const SPINE_PROOF_CONNECTION = {
  id: "con_spine_proof_acme",
  tenant_id: TENANT,
  workspace_id: WORKSPACE,
  connector_id: "cnr_spine_proof",
  connection_type: "spine_proof",
  provider: "spine",
  granted_scopes: JSON.stringify([]),
  status: "healthy",
  authorization_status: "active",
  owner_actor_id: null,
  last_checked_at: null,
};

// ── ChainDb ─────────────────────────────────────────────────────────────────
// One logical edge database shared by Govern (authority store + connection
// lookup + policy snapshots) and Connector (connection verification). This
// mirrors the deployed topology: authority records live in the govern DB,
// connection bindings in the shared edge DB; the conformance seam treats them
// as one store because the queries never overlap.

interface ChainTables {
  tenants: Record<string, unknown>[];
  tenant_users: Record<string, unknown>[];
  workspaces: Record<string, unknown>[];
  tenant_integrations: Record<string, unknown>[];
  tenant_connections: Record<string, unknown>[];
  governance_policy_snapshots: Record<string, unknown>[];
  execution_plans: Record<string, unknown>[];
  governance_decisions: Record<string, unknown>[];
  governance_human_decisions: Record<string, unknown>[];
  execution_refusals: Record<string, unknown>[];
  approval_token_uses: Record<string, unknown>[];
  execution_idempotency: Record<string, unknown>[];
  execution_reconciliations: Record<string, unknown>[];
}

export class ChainDb implements D1Like {
  readonly tables: ChainTables = {
    tenants: [],
    tenant_users: [],
    workspaces: [],
    tenant_integrations: [],
    tenant_connections: [],
    governance_policy_snapshots: [],
    execution_plans: [],
    governance_decisions: [],
    governance_human_decisions: [],
    execution_refusals: [],
    approval_token_uses: [],
    execution_idempotency: [],
    execution_reconciliations: [],
  };

  /** Explicit human membership fixture, separate from connection registration. */
  seedHumanAuthority(tenantId: string, workspaceId: string, actorIds: string[]): void {
    if (!this.tables.tenants.some(row => row.id === tenantId)) this.tables.tenants.push({ id: tenantId, status: "active" });
    this.tables.workspaces.push({ id: workspaceId, tenant_id: tenantId, created_at: "2026-01-01T00:00:00Z" });
    for (const actorId of new Set(actorIds)) {
      this.tables.tenant_users.push({
        id: `membership:${tenantId}:${actorId}`, principal_id: actorId,
        tenant_id: tenantId, role: "Manager", status: "active", metadata: null,
      });
    }
  }

  seedConnection(row: Record<string, unknown>): void {
    this.tables.tenant_connections.push(row);
  }

  prepare(query: string): D1StatementLike {
    return new ChainStatement(this.tables, query, []);
  }
}

class ChainStatement implements D1StatementLike {
  constructor(
    private readonly tables: ChainTables,
    private readonly query: string,
    private readonly bindings: unknown[]
  ) {}

  bind(...values: unknown[]): D1StatementLike {
    return new ChainStatement(this.tables, this.query, values);
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const rows = await this.select();
    return (rows[0] as T) ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> {
    return { results: (await this.select()) as T[] };
  }

  async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
    const sql = normalize(this.query);

    if (sql.startsWith("insert into execution_plans")) {
      return this.insertUnique("execution_plans", "id", 0);
    }
    if (sql.startsWith("insert into governance_decisions")) {
      return this.insertUnique("governance_decisions", "id", 0);
    }
    if (sql.startsWith("insert into approval_token_uses")) {
      return this.insertUnique("approval_token_uses", "jti", 0, {
        jti: this.bindings[0],
        expires_at_ms: this.bindings[1],
        used_at: this.bindings[2],
      });
    }
    if (sql.startsWith("insert into governance_human_decisions")) {
      const [id, tenant_id, workspace_id, execution_plan_id, governance_decision_id, plan_hash,
        decision, decided_by, decided_at, reason, request_id, request_hash] = this.bindings;
      const plan = this.tables.execution_plans.find(row => row.tenant_id === tenant_id && row.id === execution_plan_id && row.plan_hash === plan_hash);
      const denied = !plan || this.tables.governance_human_decisions.some(row => row.tenant_id === tenant_id &&
        (row.request_id === request_id || (row.execution_plan_id === execution_plan_id && (row.decision === "reject" || row.decision === decision)))) ||
        this.tables.execution_idempotency.some(row => row.tenant_id === tenant_id && row.idempotency_key === plan?.idempotency_key);
      if (denied) return { success: true, meta: { changes: 0 } };
      this.tables.governance_human_decisions.push({ id, tenant_id, workspace_id, execution_plan_id, governance_decision_id,
        plan_hash, decision, decided_by, decided_at, reason, request_id, request_hash });
      return { success: true, meta: { changes: 1 } };
    }
    if (sql.startsWith("insert into execution_idempotency")) {
      const [tenant_id, idempotency_key, execution_id, claimed_at] = this.bindings;
      if (sql.includes("where not exists")) {
        const plans = this.tables.execution_plans.filter(row => row.tenant_id === tenant_id && row.idempotency_key === idempotency_key);
        const plan = plans[0];
        const rejected = this.tables.governance_human_decisions.some(row => row.tenant_id === tenant_id && row.execution_plan_id === plan?.id && row.decision === "reject");
        const allowed = this.tables.governance_decisions.some(row => row.tenant_id === tenant_id && row.execution_plan_id === plan?.id &&
          row.workspace_id === plan.workspace_id && row.actor_id === plan.actor_id && row.plan_hash === plan.plan_hash &&
          Date.parse(String(row.issued_at)) <= Date.now() && Date.parse(String(row.expires_at)) > Date.now() &&
          (row.decision === "allowed" || (row.decision === "approval_required" && this.tables.governance_human_decisions.some(h =>
            h.tenant_id === tenant_id && h.execution_plan_id === plan.id && h.governance_decision_id === row.id &&
            h.workspace_id === row.workspace_id && h.plan_hash === row.plan_hash && h.decision === "approve"))));
        if (plans.length !== 1 || rejected || !allowed) return { success: true, meta: { changes: 0 } };
      }
      const existing = this.tables.execution_idempotency.find(
        (row) => row.tenant_id === tenant_id && row.idempotency_key === idempotency_key
      );
      if (existing) return { success: true, meta: { changes: 0 } };
      this.tables.execution_idempotency.push({
        tenant_id,
        idempotency_key,
        execution_id,
        claimed_at,
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (sql.startsWith("insert into execution_reconciliations")) {
      return this.insertUnique("execution_reconciliations", "id", 0);
    }

    throw new Error(`ChainDb cannot run: ${this.query}`);
  }

  private insertUnique(
    table: keyof ChainTables,
    keyColumn: string,
    keyIndex: number,
    explicitRow?: Record<string, unknown>
  ): { success: boolean; meta: { changes: number } } {
    const key = this.bindings[keyIndex];
    const rows = this.tables[table];
    if (rows.some((row) => row[keyColumn] === key)) {
      return { success: true, meta: { changes: 0 } };
    }
    rows.push(explicitRow ?? this.rowForInsert(table));
    return { success: true, meta: { changes: 1 } };
  }

  private rowForInsert(table: keyof ChainTables): Record<string, unknown> {
    if (table === "execution_plans") {
      return {
        id: this.bindings[0],
        tenant_id: this.bindings[1],
        workspace_id: this.bindings[2], actor_id: this.bindings[3], idempotency_key: this.bindings[7],
        plan_hash: this.bindings[11],
        plan_json: this.bindings[12],
      };
    }
    if (table === "governance_decisions") {
      return {
        id: this.bindings[0],
        tenant_id: this.bindings[1],
        workspace_id: this.bindings[2], actor_id: this.bindings[3], execution_plan_id: this.bindings[4],
        plan_hash: this.bindings[5], decision: this.bindings[6], issued_at: this.bindings[10], expires_at: this.bindings[11],
        decision_json: this.bindings[9],
      };
    }
    // execution_reconciliations
    return {
      id: this.bindings[0],
      tenant_id: this.bindings[1],
      workspace_id: this.bindings[2], execution_id: this.bindings[3], execution_plan_id: this.bindings[4],
      state: this.bindings[5], reconciled_at: this.bindings[7], result_json: this.bindings[6],
    };
  }

  private async select(): Promise<Record<string, unknown>[]> {
    const sql = normalize(this.query);

    if (sql.startsWith("select m.metadata, m.role from tenant_users m")) {
      const [workspaceId, tenantId, principalId, legacyId] = this.bindings;
      if (!this.tables.tenants.some(row => row.id === tenantId && row.status === "active") ||
          !this.tables.workspaces.some(row => row.id === workspaceId && row.tenant_id === tenantId)) return [];
      return this.tables.tenant_users.filter(row => row.tenant_id === tenantId && row.status === "active" &&
        (row.principal_id === principalId || (!row.principal_id && row.id === legacyId)));
    }
    if (sql.includes("from tenant_users")) {
      const [tenantId, principalId, legacyId] = this.bindings;
      return this.tables.tenant_users.filter(row => row.tenant_id === tenantId && row.status === "active" &&
        (row.principal_id === principalId || ((!row.principal_id) && row.id === legacyId)));
    }
    if (sql.includes("from workspaces")) {
      return this.tables.workspaces.filter(row => row.tenant_id === this.bindings[0] &&
        (!sql.includes("and id = ?") || row.id === this.bindings[1]))
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).slice(0, 1);
    }
    if (sql.includes("from tenant_integrations")) {
      return this.tables.tenant_integrations.filter(row => row.tenant_id === this.bindings[0]);
    }
    if (sql.startsWith("select authorization_status from tenant_connections")) {
      const [tenantId, workspaceId, id] = this.bindings;
      return this.tables.tenant_connections.filter(row => row.tenant_id === tenantId && row.workspace_id === workspaceId && row.id === id);
    }
    if (sql.includes("from tenant_connections")) {
      // Connector re-verification looks a connection up by (id, tenant).
      // Governance resolution lists connections by (tenant, workspace) with
      // optional connection_type / provider filters.
      if (sql.includes("where id = ? and tenant_id = ?")) {
        const [id, tenantId] = this.bindings;
        return this.tables.tenant_connections.filter(
          (row) => row.id === id && row.tenant_id === tenantId
        );
      }
      const [tenantId, workspaceId, ...rest] = this.bindings;
      return this.tables.tenant_connections.filter((row) => {
        if (row.tenant_id !== tenantId || row.workspace_id !== workspaceId) return false;
        let index = 0;
        if (sql.includes("connection_type = ?")) {
          if (row.connection_type !== rest[index]) return false;
          index += 1;
        }
        if (sql.includes("provider = ?")) {
          if (row.provider !== rest[index]) return false;
        }
        return true;
      });
    }
    if (sql.includes("from governance_policy_snapshots")) {
      const [tenantId] = this.bindings;
      return this.tables.governance_policy_snapshots.filter((row) => row.tenant_id === tenantId);
    }
    if (sql.includes("from governance_human_decisions")) {
      const [tenantId, value] = this.bindings;
      const column = sql.includes("request_id = ?") ? "request_id" : "execution_plan_id";
      return this.tables.governance_human_decisions.filter(row => row.tenant_id === tenantId && row[column] === value &&
        (!sql.includes("and decision = ?") || row.decision === this.bindings[2]))
        .sort((a, b) => (a.decision === "reject" ? 1 : 0) - (b.decision === "reject" ? 1 : 0));
    }
    if (sql.includes("from execution_refusals")) {
      const [tenantId, executionId] = this.bindings;
      return this.tables.execution_refusals.filter(row => row.tenant_id === tenantId && row.execution_id === executionId);
    }
    if (sql.includes("from execution_reconciliations")) {
      const [tenant, value, plan, execution] = this.bindings;
      return this.tables.execution_reconciliations.filter(row => row.tenant_id === tenant &&
        (sql.includes("workspace_id = ?") ? row.workspace_id === value && row.execution_plan_id === plan && row.execution_id === execution : row.id === value))
        .sort((a, b) => String(b.reconciled_at).localeCompare(String(a.reconciled_at))).slice(0, 1);
    }
    if (sql.includes("from execution_plans")) {
      const [tenantId, id] = this.bindings;
      return this.tables.execution_plans.filter(
        (row) => row.tenant_id === tenantId && (sql.includes("idempotency_key = ?") ? row.idempotency_key === id : row.id === id)
      );
    }
    if (sql.includes("from governance_decisions")) {
      const [tenantId, id] = this.bindings;
      return this.tables.governance_decisions.filter(
        (row) => row.tenant_id === tenantId && (sql.includes("execution_plan_id = ?") ? row.execution_plan_id === id : row.id === id)
      );
    }
    if (sql.includes("from approval_token_uses")) {
      const [jti] = this.bindings;
      return this.tables.approval_token_uses.filter((row) => row.jti === jti);
    }
    if (sql.includes("from execution_idempotency")) {
      const [tenantId, key] = this.bindings;
      return this.tables.execution_idempotency.filter(
        (row) => row.tenant_id === tenantId && row.idempotency_key === key
      );
    }

    throw new Error(`ChainDb cannot select: ${this.query}`);
  }
}

function normalize(query: string): string {
  return query.replace(/\s+/g, " ").trim().toLowerCase();
}

// ── ProviderTransport ───────────────────────────────────────────────────────
// The LOADER seam. Connector POSTs provider operations and GETs provider
// records here. `mode` models provider reality:
//   apply             — the operation mutates the provider record (real change)
//   acknowledge_only  — the provider 2xxs but the record never changes
//   reject            — the provider refuses the operation
//   unreachable       — the transport throws before returning a response

export type ProviderMode = "apply" | "acknowledge_only" | "reject" | "unreachable";

export interface ProviderDispatchRecord {
  readonly connectionId: string;
  readonly operation: string;
  readonly input: Record<string, unknown>;
  readonly idempotencyKey?: string;
  readonly executionPlanId?: string;
}

export class ProviderTransport {
  mode: ProviderMode = "apply";
  readonly dispatches: ProviderDispatchRecord[] = [];
  readonly records = new Map<string, Record<string, unknown>>();

  /** Seed provider state. `ref` is the reference the observe call reads back. */
  seedRecord(ref: string, record: Record<string, unknown>): void {
    this.records.set(ref, structuredClone(record));
  }

  get fetch() {
    return { fetch: (request: Request) => this.handle(request) };
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const match = url.pathname.match(
      /^\/internal\/connections\/([^/]+)\/(operations|records)\/(.+)$/
    );
    if (!match) return Response.json({ error: "not_found" }, { status: 404 });
    const [, connectionId, kind, key] = match;
    const decodedKey = decodeURIComponent(key);

    if (request.headers.get("x-service-secret") !== SERVICE_SECRET ||
        !request.headers.get("x-tenant-id") || !request.headers.get("x-workspace-id")) {
      return Response.json({ error: "fixture_transport_authority_missing" }, { status: 403 });
    }
    if (this.mode === "unreachable") throw new Error("provider transport unreachable");

    if (kind === "operations" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as {
        operation?: string;
        input?: Record<string, unknown>;
        idempotency_key?: string;
        execution_plan_id?: string;
      };
      this.dispatches.push({
        connectionId: decodeURIComponent(connectionId),
        operation: body.operation ?? decodedKey,
        input: body.input ?? {},
        idempotencyKey: body.idempotency_key,
        executionPlanId: body.execution_plan_id,
      });

      if (this.mode === "reject") {
        return Response.json(
          { error: { code: "provider_validation_failed", message: "Field is not writable" } },
          { status: 400 }
        );
      }

      const input = body.input ?? {};
      const operationName = body.operation ?? decodedKey;

      if (operationName === "proof.echo") {
        const anchor = String(input.proofAnchor ?? input.accountId ?? decodedKey);
        const message = String(input.message ?? "");
        const echoedAt = new Date().toISOString();
        if (this.mode === "apply") {
          this.records.set(anchor, {
            proofAnchor: anchor,
            message,
            echoedAt,
            provider_reference: anchor,
          });
        }
        return Response.json({
          acknowledged: true,
          id: anchor,
          provider_reference: anchor,
          proofAnchor: anchor,
          message,
          echoedAt,
        });
      }

      const accountId = String(input.accountId ?? decodedKey);
      if (this.mode === "apply") {
        const existing = this.records.get(accountId) ?? { Id: accountId };
        this.records.set(accountId, {
          ...existing,
          ...(typeof input.fields === "object" && input.fields !== null
            ? (input.fields as Record<string, unknown>)
            : {}),
        });
      }
      return Response.json({ acknowledged: true, id: accountId, provider_reference: accountId });
    }

    if (kind === "records" && request.method === "GET") {
      const record = this.records.get(decodedKey);
      if (!record) return Response.json({ error: "not_found" }, { status: 404 });
      // The fixture reads its independently held provider state, never echoes
      // approved assertions. An ACK-only write leaves the seeded record unchanged.
      const toolId = request.headers.get("x-tool-capability-id");
      const provider = toolId === "spine.proof.echo@1" ? "spine" :
        toolId === "salesforce.account.update@3" || toolId === "salesforce.account.read@3" ? "salesforce" : null;
      if (!provider) return Response.json({ error: "unsupported_fixture_tool" }, { status: 409 });
      return Response.json({ record, observation: {
        source: "provider_read_back", provider,
        tenant_id: request.headers.get("x-tenant-id"), workspace_id: request.headers.get("x-workspace-id"),
        connection_id: decodeURIComponent(connectionId), target_id: decodedKey,
        observed_at: new Date().toISOString(),
      } });
    }

    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
}

// ── Platform primitives ─────────────────────────────────────────────────────

export class RecordingQueue {
  readonly messages: unknown[] = [];
  async send(message: unknown): Promise<void> {
    this.messages.push(message);
  }
  async sendBatch(batch: Iterable<{ body: unknown }>): Promise<void> {
    for (const message of batch) this.messages.push(message.body);
  }
}

export class RecordingKv {
  readonly deleted: string[] = [];
  readonly stored = new Map<string, string>();
  async delete(key: string): Promise<void> {
    this.deleted.push(key);
  }
  async put(key: string, value: string): Promise<void> {
    this.stored.set(key, value);
  }
  async get(key: string): Promise<string | null> {
    return this.stored.get(key) ?? null;
  }
}

/** Collect waitUntil promises so the test can await the promotion tail. */
export function executionContext() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    passThroughOnException: () => {},
    props: {},
  };
  return {
    ctx,
    settled: () => Promise.allSettled(pending),
  };
}

/** Adapt a Hono app or worker fetch handler to a Fetcher binding. */
export function fetcherFor(
  handler: (request: Request, env: unknown, ctx: unknown) => Promise<Response>,
  env: unknown
): { fetch: (request: Request) => Promise<Response> } {
  return {
    fetch: (request: Request) => handler(request, env, executionContext().ctx),
  };
}

// ── Headers ─────────────────────────────────────────────────────────────────

export function actorHeaders(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-service-secret": SERVICE_SECRET,
    "x-actor-id": ACTOR,
    "x-actor-type": "human",
    "x-actor-roles": "Manager",
    "x-actor-permissions": "capability.execute",
    "x-tenant-id": TENANT,
    "x-workspace-id": WORKSPACE,
    ...overrides,
  };
}

export function approverHeaders(): Record<string, string> {
  return actorHeaders({
    "x-actor-id": APPROVER,
    "x-actor-roles": "Manager",
  });
}
