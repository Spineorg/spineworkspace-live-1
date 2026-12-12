/**
 * Minimal in-memory D1 stand-in for governance tests.
 *
 * It understands only the statements this worker issues. Anything else throws,
 * so a test can never silently pass against a query the worker does not run.
 */

import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { D1Like, D1StatementLike } from "@spineworkspace/capability";

interface Tables {
  tenants: Record<string, unknown>[];
  workspaces: Record<string, unknown>[];
  tenant_users: Record<string, unknown>[];
  tenant_connections: Record<string, unknown>[];
  governance_policy_snapshots: Record<string, unknown>[];
  execution_plans: Record<string, unknown>[];
  governance_decisions: Record<string, unknown>[];
  approval_token_uses: Record<string, unknown>[];
  execution_idempotency: Record<string, unknown>[];
  execution_reconciliations: Record<string, unknown>[];
}

export class FakeD1 implements D1Like {
  readonly tables: Tables = {
    tenants: [],
    workspaces: [],
    tenant_users: [],
    tenant_connections: [],
    governance_policy_snapshots: [],
    execution_plans: [],
    governance_decisions: [],
    approval_token_uses: [],
    execution_idempotency: [],
    execution_reconciliations: [],
  };

  prepare(query: string): D1StatementLike {
    return new FakeStatement(this.tables, query, []);
  }
}

class FakeStatement implements D1StatementLike {
  constructor(
    private readonly tables: Tables,
    private readonly query: string,
    private readonly bindings: unknown[]
  ) {}

  bind(...values: unknown[]): D1StatementLike {
    return new FakeStatement(this.tables, this.query, values);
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
    if (sql.startsWith("insert into execution_idempotency")) {
      const [tenant_id, idempotency_key, execution_id, claimed_at] = this.bindings;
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

    throw new Error(`FakeD1 cannot run: ${this.query}`);
  }

  private insertUnique(
    table: keyof Tables,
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

  private rowForInsert(table: keyof Tables): Record<string, unknown> {
    if (table === "execution_plans") {
      return {
        id: this.bindings[0],
        tenant_id: this.bindings[1],
        plan_hash: this.bindings[11],
        plan_json: this.bindings[12],
      };
    }
    if (table === "governance_decisions") {
      return {
        id: this.bindings[0],
        tenant_id: this.bindings[1],
        decision_json: this.bindings[9],
      };
    }
    return {
      id: this.bindings[0],
      tenant_id: this.bindings[1],
      result_json: this.bindings[6],
    };
  }

  private async select(): Promise<Record<string, unknown>[]> {
    const sql = normalize(this.query);

    if (sql.includes("from tenant_users m")) {
      // Execute the real authority join: an unseeded, revoked or foreign identity
      // must not become authorized merely because this is a test double.
      const raw = new DatabaseSync(":memory:");
      try {
        raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);
          CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
          CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,status TEXT,role TEXT,metadata TEXT);`);
        for (const row of this.tables.tenants) raw.prepare("INSERT INTO tenants VALUES(?,?)").run(row.id as string,row.status as string);
        for (const row of this.tables.workspaces) raw.prepare("INSERT INTO workspaces VALUES(?,?)").run(row.id as string,row.tenant_id as string);
        for (const row of this.tables.tenant_users) raw.prepare("INSERT INTO tenant_users VALUES(?,?,?,?,?,?)").run(
          row.id as string,(row.principal_id ?? null) as SQLInputValue,row.tenant_id as string,row.status as string,row.role as string,(row.metadata ?? null) as SQLInputValue);
        return raw.prepare(this.query).all(...this.bindings as SQLInputValue[]);
      } finally { raw.close(); }
    }
    if (sql.includes("from tenant_connections")) {
      const [tenantId, workspaceId] = this.bindings;
      return this.tables.tenant_connections.filter(
        (row) => row.tenant_id === tenantId && row.workspace_id === workspaceId
      );
    }
    if (sql.includes("from governance_policy_snapshots")) {
      const [tenantId] = this.bindings;
      return this.tables.governance_policy_snapshots.filter((row) => row.tenant_id === tenantId);
    }
    if (sql.includes("from execution_plans")) {
      const [tenantId, id] = this.bindings;
      return this.tables.execution_plans.filter(
        (row) => row.tenant_id === tenantId && row.id === id
      );
    }
    if (sql.includes("from governance_decisions")) {
      const [tenantId, id] = this.bindings;
      return this.tables.governance_decisions.filter(
        (row) => row.tenant_id === tenantId && row.id === id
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

    throw new Error(`FakeD1 cannot select: ${this.query}`);
  }
}

function normalize(query: string): string {
  return query.replace(/\s+/g, " ").trim().toLowerCase();
}
