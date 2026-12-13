import { describe, expect, it, vi } from "vitest";
import { resolveTemplateActionCapability, routeTemplateInstanceRequest } from "./template-instances";

const actor = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  userId: "user-a",
  role: "member",
  policySnapshotId: "membership-v1",
};

function createDb() {
  const rows = new Map<string, Record<string, unknown>>();
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => ({
        run: vi.fn(async () => {
          if (sql.startsWith("INSERT INTO template_instances")) {
            const record = {
              id: binds[0],
              tenant_id: binds[1],
              workspace_id: binds[2],
              template_id: binds[3],
              template_version: binds[4],
              policy_snapshot_id: binds[5],
              created_by: binds[6],
              status: binds[7],
              data: binds[8],
              projection_bindings: binds[9],
              created_at: binds[10],
              updated_at: binds[11],
            };
            rows.set(String(binds[0]), record);
          }
          if (sql.startsWith("UPDATE template_instances")) {
            const id = String(binds[binds.length - 2]);
            const existing = rows.get(id);
            if (!existing) return;
            if (sql.includes("status = 'active'")) {
              existing.status = "active";
              existing.updated_at = binds[0];
            } else if (sql.includes("status = 'archived'")) {
              existing.status = "archived";
              existing.updated_at = binds[0];
            } else {
              existing.data = binds[0];
              existing.projection_bindings = binds[1];
              existing.updated_at = binds[2];
            }
          }
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM template_instances") && sql.includes("WHERE id = ?")) {
            return rows.get(String(binds[1])) ?? null;
          }
          return null;
        }),
        all: vi.fn(async () => {
          if (sql.includes("FROM template_instances")) {
            const results = Array.from(rows.values()).filter(
              (row) =>
                row.tenant_id === binds[0] &&
                row.workspace_id === binds[1] &&
                (binds.length < 3 || row.template_id === binds[2])
            );
            return { results };
          }
          return { results: [] };
        }),
      }),
    })),
  };
  return db;
}

describe("template instance registry", () => {
  it("maps template connectors to governed capability ids", () => {
    expect(resolveTemplateActionCapability({ connector: "email" }, "send-proposal")).toBe(
      "gmail.message.send"
    );
    expect(resolveTemplateActionCapability({ capability: "close-deal" }, "mark-won")).toBe(
      "salesforce.account.update"
    );
    expect(resolveTemplateActionCapability({}, "escalate-risk")).toBe("salesforce.account.update");
    expect(resolveTemplateActionCapability({}, "unknown")).toBeNull();
  });

  it("creates and lists tenant-bound instances", async () => {
    const db = createDb();
    const createResponse = await routeTemplateInstanceRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/workbench/template-instances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: "deal-tracker", initialData: { stage: "Prospecting" } }),
      }),
      { DB: db as any },
      actor
    );

    expect(createResponse?.status).toBe(201);
    const created = (await createResponse?.json()) as { instance: { id: string; tenantId: string } };
    expect(created.instance.tenantId).toBe("tenant-a");

    const listResponse = await routeTemplateInstanceRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/workbench/template-instances"),
      { DB: db as any },
      actor
    );
    const listed = (await listResponse?.json()) as { instances: Array<{ id: string }> };
    expect(listed.instances).toHaveLength(1);
    expect(listed.instances[0].id).toBe(created.instance.id);
  });
});
