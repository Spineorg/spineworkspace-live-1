import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import { parseAccessGrants } from "@spineworkspace/contracts";
import { handleAccessGrants } from "./access-grants";
import { assertionFor, TEST_ASSERTION_SECRET, createState, envFor } from "./test-harness";
import app from "./index";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
let raw: DatabaseSync,
  db: D1Database,
  beforeBatch: (() => void) | undefined,
  atBatch: (() => Promise<void>) | undefined,
  loseAck: boolean,
  beforeFirst: ((sql: string) => void) | undefined;
beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  beforeBatch = undefined;
  atBatch = undefined;
  loseAck = false;
  beforeFirst = undefined;
  for (const name of ["0001_init_tenants", "0013_membership_audit", "0014_consent_revocation"])
    raw.exec(readFileSync(new NodeURL(`../migrations/${name}.sql`, import.meta.url), "utf8"));
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Fixture A','a'),('tenant-b','Fixture B','b');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','A'),('workspace-b','tenant-b','B');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role) VALUES('membership-a','tenant-a','actor-a','actor-a@example.test','member'),('membership-b','tenant-a','actor-b','actor-b@example.test','owner'),('membership-c','tenant-b','actor-c','actor-c@example.test','member');`);
  let tail = Promise.resolve();
  db = {
    prepare(sql: string) {
      const statement = (args: SQLInputValue[]) => ({
        bind: (...values: SQLInputValue[]) => statement(values),
        async first() {
          beforeFirst?.(sql);
          return raw.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return { success: true, results: raw.prepare(sql).all(...args) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(raw.prepare(sql).run(...args).changes) },
          };
        },
      });
      return statement([]);
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      await atBatch?.();
      const result = tail.then(async () => {
        beforeBatch?.();
        raw.exec("BEGIN");
        try {
          const rows = [];
          for (const statement of statements) rows.push(await statement.run());
          raw.exec("COMMIT");
          if (loseAck) {
            loseAck = false;
            throw new Error("fixture_ack_lost");
          }
          return rows;
        } catch (error) {
          if (raw.isTransaction) raw.exec("ROLLBACK");
          throw error;
        }
      });
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  } as unknown as D1Database;
});
afterEach(() => raw.close());
function seed(
  id = "con_active",
  actor = scope.principalId,
  tenant = scope.tenantId,
  client = "host-fixture",
  created = "2026-11-10T12:00:00Z",
  decision = "granted"
) {
  raw
    .prepare(
      `INSERT INTO host_consent_records(id,tenant_id,principal_id,client_id,host,scopes_json,decision,policy_version,created_at) VALUES(?,?,?,?,?,'["continuity:human"]',?,'membership.v1',?)`
    )
    .run(id, tenant, actor, client, "Fixture host", decision, created);
}
async function request(suffix = "", body?: unknown, actor = scope, signedBody?: string) {
  const path = `/internal/access-grants${suffix}`,
    text = body === undefined ? "" : JSON.stringify(body),
    method = body === undefined ? "GET" : "POST";
  const assertion = await assertionFor(actor.tenantId, actor.principalId, {
    method,
    path,
    workspaceId: actor.workspaceId,
    bodyDigest: await digestContextRequestBody(signedBody ?? text),
  });
  return handleAccessGrants(
    new Request(`https://tenants${path}`, {
      method,
      headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: text }),
    }),
    { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET }
  );
}
const command = { requestKey: "11111111-1111-4111-8111-111111111111" };
it("lists only this actor's organization-wide current decisions with real empty/expired/denied states", async () => {
  seed();
  seed("con_foreign_actor", "actor-b");
  seed("con_foreign_tenant", "actor-c", "tenant-b");
  seed("con_expired", undefined, undefined, "expired");
  raw
    .prepare(
      "UPDATE host_consent_records SET expires_at='2020-01-01T00:00:00Z' WHERE id='con_expired'"
    )
    .run();
  const response = await request();
  expect(response.status).toBe(200);
  const evidence = parseAccessGrants(await response.json(), scope);
  expect(evidence?.records).toHaveLength(2);
  expect(evidence?.records.find((row) => row.id === "con_active")?.effective).toBe(true);
  expect(evidence?.records.find((row) => row.id === "con_expired")?.effective).toBe(false);
  expect(evidence?.appliesTo).toBe("organization");
  expect((await request("/con_foreign_actor")).status).toBe(404);
});
it("durably revokes with audit, survives reload and independently reads exact original grant", async () => {
  seed();
  const response = await request("/con_active/revoke", command);
  expect(response.status).toBe(200);
  const ack = (await response.json()) as { revocationId: string };
  const evidence = parseAccessGrants(await (await request("/con_active")).json(), scope);
  expect(evidence?.records[0]).toMatchObject({
    id: "con_active",
    effective: false,
    currentClientEffective: false,
    currentDecisionId: ack.revocationId,
  });
  expect(evidence?.records[0].revokedAt).toBeTruthy();
  expect(raw.prepare("SELECT action,actor_id FROM membership_audit").all()).toEqual([
    { action: "consent.revoked", actor_id: scope.principalId },
  ]);
  expect((await request("/con_active/revoke", command)).status).toBe(200);
  expect(raw.prepare("SELECT count(*) n FROM membership_audit").get()).toEqual({ n: 1 });
});
it("reuses durable evidence after a lost batch acknowledgement", async () => {
  seed();
  loseAck = true;
  expect((await request("/con_active/revoke", command)).status).toBe(503);
  expect((await request("/con_active/revoke", command)).status).toBe(200);
  expect(raw.prepare("SELECT count(*) n FROM host_consent_records").get()).toEqual({ n: 2 });
});
it("rolls back revocation if its audit cannot be persisted", async () => {
  seed();
  raw.exec(
    "CREATE TRIGGER reject_audit BEFORE INSERT ON membership_audit BEGIN SELECT RAISE(ABORT,'fixture_audit_unavailable'); END"
  );
  expect((await request("/con_active/revoke", command)).status).toBe(503);
  expect(
    raw.prepare("SELECT revoked_at FROM host_consent_records WHERE id='con_active'").get()
  ).toEqual({ revoked_at: null });
  expect(raw.prepare("SELECT count(*) n FROM host_consent_records").get()).toEqual({ n: 1 });
});
it.each(["membership", "tenant", "workspace"])(
  "fences a revoked %s at the exact mutation boundary",
  async (change) => {
    seed();
    beforeBatch = () => {
      if (change === "membership")
        raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
      else if (change === "tenant")
        raw.exec("UPDATE tenants SET status='inactive' WHERE id='tenant-a'");
      else raw.exec("DELETE FROM workspaces WHERE id='workspace-a'");
    };
    expect((await request("/con_active/revoke", command)).status).toBe(403);
    expect(
      raw.prepare("SELECT revoked_at FROM host_consent_records WHERE id='con_active'").get()
    ).toEqual({ revoked_at: null });
  }
);
it("does not revoke a replacement grant racing an old command", async () => {
  seed();
  beforeBatch = () => {
    beforeBatch = undefined;
    seed("con_new", undefined, undefined, undefined, new Date(Date.now() + 1000).toISOString());
  };
  expect((await request("/con_active/revoke", command)).status).toBe(409);
  expect(
    raw.prepare("SELECT revoked_at FROM host_consent_records WHERE id='con_new'").get()
  ).toEqual({ revoked_at: null });
});
it("does not revoke a new grant when duplicate commands race across an earlier commit", async () => {
  seed();
  let arrivals = 0,
    release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  atBatch = async () => {
    if (++arrivals === 2) release();
    await ready;
  };
  let batches = 0;
  beforeBatch = () => {
    if (++batches === 2)
      seed("con_new", undefined, undefined, undefined, new Date(Date.now() + 1000).toISOString());
  };
  await Promise.all([
    request("/con_active/revoke", command),
    request("/con_active/revoke", command),
  ]);
  expect(
    raw.prepare("SELECT revoked_at FROM host_consent_records WHERE id='con_new'").get()
  ).toEqual({ revoked_at: null });
});
it("rejects unsigned, wrong-body and foreign-workspace assertions before mutation", async () => {
  seed();
  expect(
    (
      await handleAccessGrants(
        new Request("https://tenants/internal/access-grants", {
          headers: { "x-actor-id": "actor-a" },
        }),
        { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET }
      )
    ).status
  ).toBe(401);
  expect((await request("/con_active/revoke", command, scope, "{}")).status).toBe(401);
  expect((await request("", undefined, { ...scope, workspaceId: "workspace-b" })).status).toBe(403);
  expect((await request("/con_active/revoke", { ...command, principalId: "actor-b" })).status).toBe(
    400
  );
});
it("reports unavailable storage and bounds latest-client inventory without exposing redirects", async () => {
  for (let i = 0; i < 101; i++) seed(`con_${i}`, undefined, undefined, `client-${i}`);
  const evidence = parseAccessGrants(await (await request()).json(), scope);
  expect(evidence?.records).toHaveLength(100);
  expect(evidence?.truncated).toBe(true);
  expect(JSON.stringify(evidence)).not.toContain("redirectUri");
  raw.exec("DROP TABLE host_consent_records");
  expect((await request()).status).toBe(503);
});

it("rechecks current membership after reading an idempotent acknowledgement", async () => {
  seed();
  expect((await request("/con_active/revoke", command)).status).toBe(200);
  beforeFirst = (sql) => {
    if (sql.includes("SELECT id FROM membership_audit"))
      raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor-a'");
  };
  expect((await request("/con_active/revoke", command)).status).toBe(403);
});
async function legacy(path: string, body?: unknown) {
  const method = body === undefined ? "GET" : "POST",
    text = body === undefined ? "" : JSON.stringify(body);
  const assertion = await assertionFor(scope.tenantId, scope.principalId, {
    method,
    path,
    workspaceId: scope.workspaceId,
    bodyDigest: await digestContextRequestBody(text),
  });
  return app.request(
    path,
    {
      method,
      headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: text }),
    },
    envFor(createState(), { DB: db })
  );
}
it("retained consent consumers agree on later decisions recorded in the same millisecond", async () => {
  seed();
  seed("con_denied", undefined, undefined, undefined, undefined, "denied");
  const response = await legacy("/v1/consent");
  expect(response.status).toBe(200);
  const value = (await response.json()) as { records: Array<{ id: string; effective: boolean }> };
  expect(value.records.find((row) => row.id === "con_active")?.effective).toBe(false);
  const decision = await legacy("/v1/continuity/decide", {
    scope: "human",
    operation: "read",
    recordTenantId: scope.tenantId,
    subjectPrincipalId: scope.principalId,
  });
  expect(await decision.json()).toMatchObject({ outcome: "approval_required" });
});
it("durable revocation changes the retained continuity authorization decision", async () => {
  seed();
  const body = {
    scope: "human",
    operation: "read",
    recordTenantId: scope.tenantId,
    subjectPrincipalId: scope.principalId,
  };
  expect(await (await legacy("/v1/continuity/decide", body)).json()).toMatchObject({
    outcome: "allowed",
  });
  expect((await request("/con_active/revoke", command)).status).toBe(200);
  expect(await (await legacy("/v1/continuity/decide", body)).json()).toMatchObject({
    outcome: "approval_required",
  });
});
