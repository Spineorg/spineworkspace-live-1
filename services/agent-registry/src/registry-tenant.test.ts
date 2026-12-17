import { describe, expect, it } from "vitest";
import worker from "./index";

type Row = Record<string, unknown>;

function fakeDb(rows: Row[]) {
  return {
    prepare(sql: string) {
      let binds: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          binds = args;
          return statement;
        },
        async first() {
          return select(sql, binds, rows)[0] ?? null;
        },
        async all() {
          return { results: select(sql, binds, rows) };
        },
        async run() {
          if (sql.startsWith("INSERT")) {
            const [
              id,
              tenant_id,
              agent_id,
              agent_type,
              name,
              description,
              status,
              capabilities,
              config,
              last_heartbeat,
              created_at,
              updated_at,
            ] = binds;
            rows.push({
              id,
              tenant_id,
              agent_id,
              agent_type,
              name,
              description,
              status,
              capabilities,
              config,
              last_heartbeat,
              created_at,
              updated_at,
            });
            return { success: true };
          }
          const where = sql.split(" WHERE ")[1] ?? "";
          const setPart = sql.split(" SET ")[1]?.split(" WHERE ")[0] ?? "";
          const assignments = setPart.split(",").map((part) => part.trim().split(" ")[0]);
          const whereCount = (where.match(/\?/g) ?? []).length;
          const setBinds = binds.slice(0, binds.length - whereCount);
          const whereBinds = binds.slice(binds.length - whereCount);
          let cursor = 0;
          let targets = rows;
          for (const clause of ["id = ?", "tenant_id = ?", "agent_id = ?"]) {
            if (!where.includes(clause)) continue;
            const column = clause.split(" ")[0];
            const value = whereBinds[cursor];
            cursor += 1;
            targets = targets.filter((row) => row[column] === value);
          }
          for (const row of targets) {
            assignments.forEach((column, index) => {
              row[column] = setBinds[index];
            });
          }
          return { success: true };
        },
      };
      return statement;
    },
  };
}

function select(sql: string, binds: unknown[], rows: Row[]): Row[] {
  const where = sql.split(" WHERE ")[1] ?? "";
  let cursor = 0;
  let targets = rows.slice();
  for (const clause of ["tenant_id = ?", "agent_id = ?"]) {
    if (!where.includes(clause)) continue;
    const column = clause.split(" ")[0];
    const value = binds[cursor];
    cursor += 1;
    targets = targets.filter((row) => row[column] === value);
  }
  return targets;
}

function contract(tenantId: string, lifecycle: "active" | "disabled" = "active") {
  return {
    agent_id: "twin",
    tenant_id: tenantId,
    owner_id: "platform",
    purpose: "The user-facing Twin",
    allowed_scopes: ["work"],
    capability_grants: ["context.read"],
    memory_namespace: `agent:${tenantId}:twin`,
    risk_policy: "governed-execution",
    lifecycle_status: lifecycle,
    policy_version: "2026-11-13",
  };
}

function storedAgent(tenantId: string, id: string) {
  return {
    id,
    tenant_id: tenantId,
    agent_id: "twin",
    agent_type: "twin",
    name: `Twin ${tenantId}`,
    description: "counterpart",
    status: "active",
    capabilities: JSON.stringify(["context.read"]),
    config: JSON.stringify({ target_workspace: `/repo/${tenantId}`, fail_closed: true }),
    last_heartbeat: "2026-11-13T00:00:00.000Z",
    created_at: "2026-11-13T00:00:00.000Z",
    updated_at: "2026-11-13T00:00:00.000Z",
  };
}

describe("agent registry tenant scope", () => {
  it("updates only the authorized tenant and keeps stored runtime settings", async () => {
    const rows = [storedAgent("tenant-a", "row-a"), storedAgent("tenant-b", "row-b")];
    const env = {
      DB: fakeDb(rows),
      PIPELINE: { fetch: async () => new Response("ok") },
    };

    const response = await worker.fetch(
      new Request("http://registry/api/agents/twin", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-tenant-id": "tenant-a" },
        body: JSON.stringify({ contract: contract("tenant-a", "disabled") }),
      }),
      env as never
    );

    expect(response.status).toBe(200);
    expect(rows[0]?.status).toBe("inactive");
    expect(JSON.parse(String(rows[0]?.config))).toMatchObject({
      target_workspace: "/repo/tenant-a",
      fail_closed: true,
    });
    expect(rows[1]?.status).toBe("active");
    expect(JSON.parse(String(rows[1]?.config)).target_workspace).toBe("/repo/tenant-b");
  });

  it("returns the calling tenant's agent and rejects a missing or mismatched tenant", async () => {
    const rows = [storedAgent("tenant-a", "row-a"), storedAgent("tenant-b", "row-b")];
    const env = {
      DB: fakeDb(rows),
      PIPELINE: { fetch: async () => new Response("ok") },
    };

    const found = await worker.fetch(
      new Request("http://registry/api/agents/twin", { headers: { "x-tenant-id": "tenant-b" } }),
      env as never
    );
    expect(found.status).toBe(200);
    expect((await found.json()).agent.name).toBe("Twin tenant-b");

    const missing = await worker.fetch(new Request("http://registry/api/agents/twin"), env as never);
    expect(missing.status).toBe(400);

    const mismatch = await worker.fetch(
      new Request("http://registry/api/agents", {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant-id": "tenant-a" },
        body: JSON.stringify({
          agent_id: "twin",
          agent_type: "twin",
          name: "Other Twin",
          contract: contract("tenant-b"),
        }),
      }),
      env as never
    );
    expect(mismatch.status).toBe(403);
    expect(rows).toHaveLength(2);
  });

  it("lists only the authorized tenant", async () => {
    const rows = [storedAgent("tenant-a", "row-a"), storedAgent("tenant-b", "row-b")];
    const response = await worker.fetch(
      new Request("http://registry/api/agents", { headers: { "x-tenant-id": "tenant-a" } }),
      { DB: fakeDb(rows), PIPELINE: { fetch: async () => new Response("ok") } } as never
    );
    const body = await response.json();
    expect(body.agents.map((agent: { tenant_id: string }) => agent.tenant_id)).toEqual(["tenant-a"]);
  });

  it("exposes the canonical 12-agent registry and rejects unregistered canonical agent lookups", async () => {
    const env = {
      DB: fakeDb([]),
      PIPELINE: { fetch: async () => new Response("ok") },
    };

    const listRes = await worker.fetch(new Request("http://registry/api/agents/canonical"), env as never);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      totalAgents: number;
      ratifiedPublicToolsCount: number;
      selfApprovalBlocked: boolean;
      agents: Array<{ id: string }>;
    };
    expect(listBody.totalAgents).toBe(12);
    expect(listBody.ratifiedPublicToolsCount).toBe(29);
    expect(listBody.selfApprovalBlocked).toBe(true);
    expect(listBody.agents.map((a) => a.id)).toContain("twin-coordinator");
    expect(listBody.agents.map((a) => a.id)).toContain("marketplace-onboarding");

    const foundRes = await worker.fetch(
      new Request("http://registry/api/agents/canonical/twin-coordinator"),
      env as never
    );
    expect(foundRes.status).toBe(200);

    const missingRes = await worker.fetch(
      new Request("http://registry/api/agents/canonical/unregistered-rogue"),
      env as never
    );
    expect(missingRes.status).toBe(404);
  });

  it("initializes all 12 canonical agents scoped to the authorized tenant", async () => {
    const rows: Row[] = [];
    const env = {
      DB: fakeDb(rows),
      PIPELINE: { fetch: async () => new Response("ok") },
    };

    const initRes = await worker.fetch(
      new Request("http://registry/api/agents/initialize", {
        method: "POST",
        headers: { "x-tenant-id": "tenant-alpha" },
      }),
      env as never
    );
    expect(initRes.status).toBe(200);
    expect(rows).toHaveLength(12);
    expect(rows.every((row) => row.tenant_id === "tenant-alpha")).toBe(true);
    expect(rows.map((row) => row.agent_id)).toContain("twin-coordinator");
    expect(rows.map((row) => row.agent_id)).toContain("dealdesk");
  });
});
