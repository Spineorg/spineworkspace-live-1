import { describe, expect, it } from "vitest";

import type { ToolCapability } from "@spineworkspace/capability";
import app from "../src/routes/capability";

const TENANT = "ten_acme";
const WORKSPACE = "wsp_revenue";
const SERVICE_SECRET = "svc-secret";

const durableOnlyTool: ToolCapability = {
  id: "managed.acme.record.update@1",
  capabilityId: "crm.record.update",
  provider: "acme-managed",
  version: "1",
  connectionType: "acme_managed",
  operation: "records.update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_record", operation: "update", targetType: "record" },
  scopes: ["records:write"],
  enabled: true,
  sourceKind: "managed",
  route: "connector",
  transport: "host_api",
};

class FakeRegistry implements Fetcher {
  async fetch(): Promise<Response> {
    return Response.json({ tools: [durableOnlyTool], total: 1 });
  }
  connect(): Socket {
    throw new Error("not implemented");
  }
}

class FakeLoader implements Fetcher {
  request: Request | null = null;

  async fetch(input: Request | string | URL, init?: RequestInit): Promise<Response> {
    this.request = input instanceof Request ? input : new Request(String(input), init);
    return Response.json({ acknowledged: true, provider_reference: "provider_record_001" });
  }
  connect(): Socket {
    throw new Error("not implemented");
  }
}

class FakeD1 {
  connections: Record<string, unknown>[] = [];

  prepare(query: string) {
    const sql = query.replace(/\s+/g, " ").trim().toLowerCase();
    const self = this;
    let bindings: unknown[] = [];
    const statement = {
      bind(...values: unknown[]) {
        bindings = values;
        return statement;
      },
      async first<T>(): Promise<T | null> {
        if (sql.includes("from tenant_connections")) {
          const [id, tenantId] = bindings;
          return (self.connections.find((row) => row.id === id && row.tenant_id === tenantId) ??
            null) as T | null;
        }
        throw new Error(`FakeD1 cannot select: ${query}`);
      },
      async run() {
        if (sql.startsWith("insert into tenant_connections")) {
          const [
            id,
            tenant_id,
            workspace_id,
            connector_id,
            connection_type,
            provider,
            granted_scopes,
            status,
            owner_actor_id,
          ] = bindings;
          self.connections.push({
            id,
            tenant_id,
            workspace_id,
            connector_id,
            connection_type,
            provider,
            granted_scopes,
            status,
            owner_actor_id,
            last_checked_at: null,
            authorization_status: "active",
          });
          return { success: true };
        }
        throw new Error(`FakeD1 cannot run: ${query}`);
      },
      async all() {
        return { results: [] };
      },
    };
    return statement;
  }
}

const headers = {
  "content-type": "application/json",
  "x-service-secret": SERVICE_SECRET,
  "x-tenant-id": TENANT,
  "x-workspace-id": WORKSPACE,
};

describe("Connector durable capability metadata", () => {
  it("registers and dispatches a tool that exists only in the durable registry", async () => {
    const db = new FakeD1();
    const loader = new FakeLoader();
    const env = {
      EDGE_DB: db,
      LOADER: loader,
      INTEGRATION_MANAGEMENT: new FakeRegistry(),
      SERVICE_SECRET,
      ENVIRONMENT: "production",
    } as never;

    const registration = await app.request(
      "/internal/capability/connections",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          connection_id: "con_acme_managed",
          workspace_id: WORKSPACE,
          connector_id: "acme-managed",
          connection_type: durableOnlyTool.connectionType,
          provider: durableOnlyTool.provider,
          granted_scopes: [...durableOnlyTool.scopes],
          status: "healthy",
        }),
      },
      env
    );

    expect(registration.status).toBe(201);

    const dispatch = await app.request(
      "/internal/capability/dispatch",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          tool_capability_id: durableOnlyTool.id,
          connection_id: "con_acme_managed",
          idempotency_key: "idem_durable_001",
          input: { id: "rec_001", status: "active" },
          execution_plan_id: "xpl_durable_001",
        }),
      },
      env
    );

    expect(dispatch.status).toBe(200);
    expect(loader.request).not.toBeNull();
    expect(loader.request?.headers.get("x-service-secret")).toBe(SERVICE_SECRET);
    expect(loader.request?.headers.get("x-workspace-id")).toBe(WORKSPACE);
    expect(loader.request?.headers.get("x-tool-capability-id")).toBe(durableOnlyTool.id);
    expect(loader.request?.url).toContain(
      `/operations/${encodeURIComponent(durableOnlyTool.operation)}`
    );
    const dispatched = (await loader.request?.json()) as Record<string, unknown>;
    expect(dispatched.provider).toBe(durableOnlyTool.provider);
    expect(dispatched.operation).toBe(durableOnlyTool.operation);
  });
});
