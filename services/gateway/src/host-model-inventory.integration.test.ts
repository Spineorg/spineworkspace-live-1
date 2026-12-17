import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { handleHostReport, routeIntegrationRequest } from "./integrations";
import { deriveHostModelRoutes } from "../../../packages/model-gateway/src/providers/host-model-routes";
import { resolveConnectedModelRoute } from "../../../packages/model-gateway/src/connected-model-routes";
import type { Env } from "./index";
const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
function fixture() {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          values = args;
          return this;
        },
        async run() {
          const result = sql.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(result.changes) } };
        },
        async all() {
          return { success: true, results: sql.prepare(query).all(...(values as never[])) };
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) || null;
        },
      };
    },
  } as unknown as D1Database;
  const env = { DB: db } as Env;
  const actor = (host = "opencode", tenant = "tenant-a") => ({
    tenantId: tenant,
    userId: `actor-${host}`,
    role: "host",
    permissions: [],
    hostAdapter: host,
  });
  const report = async (
    id: string,
    host = "opencode",
    status = "present",
    reportedAt = new Date().toISOString(),
    tenant = "tenant-a",
    modelId: string | undefined = "Vendor/CaseSensitive+Model"
  ) => {
    return handleHostReport(
      env,
      actor(host, tenant),
      new Request("https://gateway/api/v1/integrations/host-report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          report: {
            schema_version: "host-estate-report/1",
            report_id: id,
            host,
            reported_at: reportedAt,
            summary: { models: 1 },
          },
          objects: [
            {
              object_type: "model_profile",
              object_key: "model_profile:shared",
              status,
              metadata: modelId
                ? {
                    model_id: modelId,
                    execution_binding_id: "forged",
                    attestation_level: "server_verified",
                  }
                : {},
            },
          ],
        }),
      })
    );
  };
  const read = async (tenant = "tenant-a") =>
    (await (
      await routeIntegrationRequest(
        new Request("https://gateway/api/v1/integrations/host-estate"),
        env,
        actor("opencode", tenant)
      )
    ).json()) as {
      hosts: Array<{
        id: string;
        models?: Array<{ model_id: string; observed_at: string; status: string }>;
      }>;
    };
  return { sql, report, read };
}
describe("persisted host model discovery journey", () => {
  it("ingests a real report, exposes exact model evidence, and never turns it into execution consent", async () => {
    const f = fixture();
    const at = new Date(Date.now() - 1000).toISOString();
    const receipt = await f.report("capture-0001", "opencode", "present", at);
    expect(receipt.status).toBe(200);
    expect(await receipt.json()).toMatchObject({ objects: [{ outcome: "inserted" }] });
    const estate = await f.read();
    const models = estate.hosts.find((h) => h.id === "opencode")!.models!;
    expect(models).toMatchObject([{ model_id: "Vendor/CaseSensitive+Model", observed_at: at }]);
    const routes = deriveHostModelRoutes(
      estate,
      {},
      {
        context: { tenantId: "tenant-a", actorId: "actor-opencode" },
        hasExecutionAdapter: () => true,
      }
    );
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({
      model_id: "Vendor/CaseSensitive+Model",
      observed_at: at,
      status: "discovered",
      authorization_state: "pending_consent",
    });
    expect(routes[0].execution_binding_id).toBeUndefined();
    expect(
      resolveConnectedModelRoute(
        { tenantId: "tenant-a", principalId: "actor-opencode" },
        { intent: "chat" },
        routes
      ).state
    ).toBe("unavailable");
    expect((await f.read("foreign-tenant")).hosts.every((host) => !host.models?.length)).toBe(true);
  });
  it("keeps two hosts separate and rejects older observations after withdrawal", async () => {
    const f = fixture();
    const old = new Date(Date.now() - 60_000).toISOString(),
      now = new Date().toISOString();
    await Promise.all([
      f.report("capture-a001", "opencode", "present", old),
      f.report("capture-b001", "claude-code", "present", old),
    ]);
    await f.report("capture-a002", "opencode", "revoked", now, "tenant-a", "");
    await f.report("capture-a003", "opencode", "present", old);
    const estate = await f.read();
    expect(estate.hosts.find((h) => h.id === "opencode")!.models![0]).toMatchObject({
      status: "revoked",
      observed_at: now,
    });
    expect(estate.hosts.find((h) => h.id === "claude-code")!.models![0]).toMatchObject({
      status: "present",
      observed_at: old,
    });
    expect(deriveHostModelRoutes(estate).find((r) => r.host_adapter === "opencode")!.status).toBe(
      "revoked"
    );
  });
  it("refreshes only on a new capture and ignores incomplete receipts", async () => {
    const f = fixture();
    const first = new Date(Date.now() - 3000).toISOString(),
      next = new Date(Date.now() - 1000).toISOString();
    await f.report("capture-first", "opencode", "present", first);
    await f.report("capture-next", "opencode", "present", next);
    await f.report("capture-next", "opencode", "present", new Date().toISOString());
    expect((await f.read()).hosts.find((h) => h.id === "opencode")!.models![0].observed_at).toBe(
      next
    );
    f.sql.exec(
      "UPDATE host_estate_reports SET evidence_json = '{}' WHERE report_id='capture-next'"
    );
    expect((await f.read()).hosts.find((h) => h.id === "opencode")!.models).toEqual([]);
  });
});
