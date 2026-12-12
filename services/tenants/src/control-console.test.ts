import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import type { ControlEvidence, ControlView } from "@spineworkspace/contracts";
import app from "./index";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";
import type { Env } from "./context";

const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.useRealTimers();
});
const bodyOf = async (response: Response): Promise<ControlEvidence> => {
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(`Owner read ${response.status}: ${JSON.stringify(body)}`);
  return body as ControlEvidence;
};
function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(
    readFileSync(new NodeURL("../migrations/0001_init_tenants.sql", import.meta.url), "utf8")
  );
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  raw.exec(
    readFileSync(new NodeURL("../migrations/0015_operator_console.sql", import.meta.url), "utf8")
  );
  raw.exec(
    readFileSync(
      new NodeURL("../../deployment-mcp/migrations/0001_deployments.sql", import.meta.url),
      "utf8"
    )
  );
  raw.exec(`INSERT INTO tenants(id,name,slug,settings) VALUES ('ops','Platform','platform','{"private":"secret-tenant-config"}'),('customer-a','Alpha','alpha','{}'),('customer-b','Beta','beta','{}');
    INSERT INTO workspaces(id,tenant_id,name) VALUES ('ops-workspace','ops','Operators'),('customer-workspace','customer-a','Customers');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role,status) VALUES ('member-operator','ops','operator','operator@example.test','admin','active'),('member-customer','customer-a','customer','customer@example.test','admin','active');
    INSERT INTO platform_operators(principal_id,tenant_id,role,status,granted_at,granted_by) VALUES ('operator','ops','operator','active','2026-01-01T00:00:00Z','reviewed-admin');
    INSERT INTO deployments(id,service,environment,version,git_commit,status,deployed_by,provider,error,created_at,updated_at) VALUES ('dep_fixture','gateway','development','version-a','abc123','failed','operator','cloudflare','private-provider-error','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');`);
  let allFailure: "missing" | "failed" | null = null;
  let beforeInsert: (() => void) | null = null;
  const db = {
    prepare(sql: string) {
      const bound = (args: SQLInputValue[]) => ({
        first: async () => raw.prepare(sql).get(...args) ?? null,
        all: async () =>
          allFailure && sql.includes("platform_control_events")
            ? allFailure === "missing"
              ? { success: true }
              : { success: false, results: [] }
            : { success: true, results: raw.prepare(sql).all(...args) },
        run: async () => {
          if (sql.startsWith("INSERT INTO platform_control_events") && beforeInsert) {
            const hook = beforeInsert;
            beforeInsert = null;
            hook();
          }
          const result = raw.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      });
      return { ...bound([]), bind: (...args: SQLInputValue[]) => bound(args) };
    },
  } as unknown as D1Database;
  const env = {
    DB: db,
    CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET,
    ENVIRONMENT: "test",
  } as Env;
  async function request(
    view: ControlView,
    body?: unknown,
    options: {
      tenant?: string;
      actor?: string;
      workspace?: string;
      noAuth?: boolean;
      assertedBody?: string;
      assertedPath?: string;
    } = {}
  ) {
    const path = `/internal/control-console/${view}`,
      method = body === undefined ? "GET" : "POST",
      text = body === undefined ? "" : JSON.stringify(body),
      tenant = options.tenant ?? "ops",
      actor = options.actor ?? "operator";
    const assertion = await assertionFor(tenant, actor, {
      method,
      path: options.assertedPath ?? path,
      workspaceId: options.workspace ?? "ops-workspace",
      bodyDigest: await digestContextRequestBody(options.assertedBody ?? text),
    });
    return app.request(
      path,
      {
        method,
        headers: {
          "content-type": "application/json",
          "x-tenant-id": tenant,
          ...(options.noAuth ? {} : { "x-iw-gateway-assertion": assertion }),
        },
        body: text || undefined,
      },
      env
    );
  }
  return {
    raw,
    env,
    request,
    setAllFailure: (v: typeof allFailure) => {
      allFailure = v;
    },
    setBeforeInsert: (fn: () => void) => {
      beforeInsert = fn;
    },
  };
}
const key = () => crypto.randomUUID();
describe("operator control owner with actual SQLite state and triggers", () => {
  it("requires a separate live grant, current membership, operator tenant and exact workspace", async () => {
    const f = fixture();
    expect((await f.request("tenants", undefined, { noAuth: true })).status).toBe(401);
    expect(
      (
        await f.request("tenants", undefined, {
          tenant: "customer-a",
          actor: "customer",
          workspace: "customer-workspace",
        })
      ).status
    ).toBe(403);
    expect((await f.request("access", undefined, { workspace: "customer-workspace" })).status).toBe(
      403
    );
    f.raw.exec("UPDATE platform_operators SET status='revoked'");
    expect((await f.request("access")).status).toBe(403);
    f.raw.exec("UPDATE platform_operators SET status='active',expires_at='2000-01-01T00:00:00Z'");
    expect((await f.request("access")).status).toBe(403);
    f.raw.exec(
      "UPDATE platform_operators SET expires_at=NULL; UPDATE tenant_users SET status='revoked' WHERE principal_id='operator'"
    );
    expect((await f.request("access")).status).toBe(403);
  });
  it("binds assertions to method, path and complete command body", async () => {
    const f = fixture();
    const command = {
      operation: "create_incident",
      tenantId: "customer-a",
      title: "Fixture incident",
      severity: "high",
      reason: "Fixture evidence",
      requestKey: key(),
    };
    expect((await f.request("incidents", command, { assertedBody: "{}" })).status).toBe(401);
    expect(
      (await f.request("incidents", command, { assertedPath: "/internal/control-console/tenants" }))
        .status
    ).toBe(401);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_control_events").get()?.n).toBe(0);
  });
  it("reads directory counts and access without private tenant configuration or identities", async () => {
    const f = fixture();
    const response = await f.request("tenants"),
      data = await bodyOf(response);
    expect(response.status).toBe(200);
    expect(data.tenants.find((t) => t.id === "ops")).toMatchObject({
      workspaceCount: 1,
      memberCount: 1,
    });
    expect(JSON.stringify(data)).not.toMatch(
      /secret-tenant-config|example.test|private-provider-error/
    );
    expect(await bodyOf(await f.request("access"))).toMatchObject({
      authority: { role: "operator", grantedBy: "reviewed-admin" },
      scope: { principalId: "operator", tenantId: "ops", workspaceId: "ops-workspace" },
    });
  });
  it.each(["missing", "failed"] as const)(
    "does not turn %s evidence into an empty successful ledger",
    async (mode) => {
      const f = fixture();
      f.setAllFailure(mode);
      expect((await f.request("tenants")).status).toBe(503);
    }
  );
  it("renames atomically with audit, independent readback and exact retry", async () => {
    const f = fixture(),
      before = (await bodyOf(await f.request("tenants"))).tenants.find(
        (t) => t.id === "customer-a"
      )!;
    const command = {
      operation: "rename_tenant",
      targetId: before.id,
      expectedRevision: before.revision,
      name: "Renamed",
      reason: "Reviewed display name",
      requestKey: key(),
    };
    expect((await f.request("tenants", command)).status).toBe(200);
    expect((await f.request("tenants", command)).status).toBe(200);
    const after = await bodyOf(await f.request("tenants"));
    expect(after.tenants.find((t) => t.id === before.id)?.name).toBe("Renamed");
    expect(after.events).toHaveLength(1);
    expect((await f.request("tenants", { ...command, name: "Different" })).status).toBe(409);
    expect((await f.request("tenants", { ...command, requestKey: key() })).status).toBe(409);
    expect(() => f.raw.exec("DELETE FROM platform_control_events")).toThrow(
      /immutable_control_event/
    );
  });
  it("rejects a frozen-clock A to B to A stale rename revision", async () => {
    const f = fixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T00:00:00Z"));
    f.raw.exec("UPDATE tenants SET updated_at='2026-11-10T00:00:00.000Z' WHERE id='customer-a'");
    const before = (await bodyOf(await f.request("tenants"))).tenants.find(
      (t) => t.id === "customer-a"
    )!;
    const rename = async (name: string, revision: string) =>
      f.request("tenants", {
        operation: "rename_tenant",
        targetId: before.id,
        expectedRevision: revision,
        name,
        reason: "Fixture name review",
        requestKey: key(),
      });
    expect((await rename("Other", before.revision)).status).toBe(200);
    const middle = (await bodyOf(await f.request("tenants"))).tenants.find(
      (t) => t.id === before.id
    )!;
    expect((await rename("Alpha", middle.revision)).status).toBe(200);
    expect((await rename("Stale", before.revision)).status).toBe(409);
  });
  it("revocation at commit prevents both mutation and audit insertion", async () => {
    const f = fixture();
    f.setBeforeInsert(() => f.raw.exec("UPDATE platform_operators SET status='revoked'"));
    expect(
      (
        await f.request("incidents", {
          operation: "create_incident",
          tenantId: "customer-a",
          title: "Denied",
          severity: "high",
          reason: "Fixture race",
          requestKey: key(),
        })
      ).status
    ).toBe(403);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_incidents").get()?.n).toBe(0);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_control_events").get()?.n).toBe(0);
  });
  it("supports incident create, acknowledge, resolve and reopen with optimistic concurrency", async () => {
    const f = fixture();
    const create = {
      operation: "create_incident",
      tenantId: "customer-a",
      title: "Intake paused",
      severity: "medium",
      reason: "Observed in fixture",
      requestKey: key(),
    };
    expect((await f.request("incidents", create)).status).toBe(200);
    expect((await f.request("incidents", create)).status).toBe(200);
    const incident = (await bodyOf(await f.request("incidents"))).incidents[0];
    const transition = (state: string, expectedRevision: number) =>
      f.request("incidents", {
        operation: "transition_incident",
        targetId: incident.id,
        state,
        expectedRevision,
        reason: "Reviewed fixture state",
        requestKey: key(),
      });
    expect((await transition("resolved", 1)).status).toBe(409);
    expect((await transition("acknowledged", 1)).status).toBe(200);
    expect((await transition("open", 1)).status).toBe(409);
    expect((await transition("resolved", 2)).status).toBe(200);
    expect((await transition("open", 3)).status).toBe(200);
    const observed = await bodyOf(await f.request("incidents"));
    expect(observed.incidents).toHaveLength(1);
    expect(observed.incidents[0]).toMatchObject({ id: incident.id, state: "open", revision: 4 });
    expect(observed.events).toHaveLength(4);
  });
  it("reviews only the exact deployment ledger record and never changes deployment state", async () => {
    const f = fixture(),
      release = (await bodyOf(await f.request("releases"))).releases[0];
    const command = {
      operation: "review_release",
      targetId: release.id,
      expectedRevision: release.revision,
      verdict: "needs_attention",
      reason: "Recorded deploy failure needs investigation",
      requestKey: key(),
    };
    expect((await f.request("releases", command)).status).toBe(200);
    const observed = (await bodyOf(await f.request("releases"))).releases[0];
    expect(observed).toMatchObject({
      status: "failed",
      review: { verdict: "needs_attention", revision: release.revision },
    });
    f.raw.exec("UPDATE deployments SET version='version-b'");
    expect((await f.request("releases", { ...command, requestKey: key() })).status).toBe(409);
    const changed = (await bodyOf(await f.request("releases"))).releases[0];
    expect(changed.review?.revision).not.toBe(changed.revision);
  });
  it("rejects a release update between inspect and review commit", async () => {
    const f = fixture(),
      release = (await bodyOf(await f.request("releases"))).releases[0];
    f.setBeforeInsert(() => f.raw.exec("UPDATE deployments SET status='live'"));
    expect(
      (
        await f.request("releases", {
          operation: "review_release",
          targetId: release.id,
          expectedRevision: release.revision,
          verdict: "accepted",
          reason: "Stale review",
          requestKey: key(),
        })
      ).status
    ).toBe(409);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_control_events").get()?.n).toBe(0);
  });
  it("permits observer reads only, rejects missing targets and unexpected command fields", async () => {
    const f = fixture();
    const command = {
      operation: "create_incident",
      tenantId: "missing",
      title: "Unknown target",
      severity: "low",
      reason: "Fixture",
      requestKey: key(),
    };
    expect((await f.request("incidents", command)).status).toBe(404);
    expect((await f.request("incidents", { ...command, actorId: "injected" })).status).toBe(400);
    f.raw.exec("UPDATE platform_operators SET role='observer'");
    expect((await f.request("access")).status).toBe(200);
    expect((await f.request("incidents", { ...command, tenantId: "customer-a" })).status).toBe(403);
  });
});
