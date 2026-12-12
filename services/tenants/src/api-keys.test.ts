import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL as NodeURL } from "node:url";
import { beforeEach, afterEach, it, expect } from "vitest";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import type { ApiKeyIssueResult, ApiKeyInventory } from "@spineworkspace/contracts";
import { handleApiKeyManagement, handleApiKeyRead } from "./api-keys";

const secret = "api-key-fixture-assertion-secret-32-characters",
  scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
let raw: DatabaseSync,
  db: D1Database,
  beforeBatch: (() => void) | undefined,
  failAudit: boolean,
  loseResponse: boolean,
  badAll: boolean,
  directory: string,
  databasePath: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "spine-key-owner-test-"));
  databasePath = join(directory, "keys.sqlite");
  raw = new DatabaseSync(databasePath);
  beforeBatch = undefined;
  failAudit = false;
  loseResponse = false;
  badAll = false;
  for (const name of ["0001_init_tenants", "0012_workspace_activations", "0022_api_keys"])
    raw.exec(readFileSync(new NodeURL(`../migrations/${name}.sql`, import.meta.url), "utf8"));
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Fixture A','a'),('tenant-b','Fixture B','b');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','Real retained workspace'),('workspace-b','tenant-b','Other workspace');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role) VALUES('member-a','tenant-a','actor-a','a@example.test','owner'),('member-b','tenant-a','actor-b','b@example.test','member'),('member-c','tenant-b','actor-c','c@example.test','owner');`);
  function statement(sql: string, args: SQLInputValue[] = []) {
    return {
      bind: (...values: SQLInputValue[]) => statement(sql, values),
      async first() {
        return raw.prepare(sql).get(...args) ?? null;
      },
      async all() {
        return badAll && sql.includes("platform_api_key")
          ? { success: false }
          : { success: true, results: raw.prepare(sql).all(...args) };
      },
      async run() {
        if (failAudit && sql.includes("INSERT INTO platform_api_key_audit"))
          throw new Error("fixture_audit_failure");
        return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } };
      },
    };
  }
  let tail = Promise.resolve();
  db = {
    prepare: statement,
    async batch(statements: ReturnType<typeof statement>[]) {
      const pending = tail.then(async () => {
        const hook = beforeBatch;
        beforeBatch = undefined;
        hook?.();
        raw.exec("BEGIN");
        try {
          const rows = [];
          for (const stmt of statements) rows.push(await stmt.run());
          raw.exec("COMMIT");
          if (loseResponse) {
            loseResponse = false;
            throw new Error("fixture_lost_response");
          }
          return rows;
        } catch (error) {
          if (raw.isTransaction) raw.exec("ROLLBACK");
          throw error;
        }
      });
      tail = pending.then(
        () => undefined,
        () => undefined
      );
      return pending;
    },
  } as unknown as D1Database;
});
afterEach(() => {
  raw.close();
  rmSync(directory, { recursive: true, force: true });
});
const env = () => ({ DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: secret });
const command = () => ({
  name: "Fixture reader",
  permissions: ["workspace:read"],
  expiresInDays: 7,
  requestKey: "request-fixture-001",
});
async function manage(method = "GET", body?: unknown, id = "", actor = scope) {
  const path = `/internal/api-keys${id ? `/${id}` : ""}`,
    text = body === undefined ? "" : JSON.stringify(body),
    now = Math.floor(Date.now() / 1000);
  const assertion = await signContextGatewayAssertion(secret, {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt: now,
    expiresAt: now + 30,
    method,
    path,
    bodyDigest: await digestContextRequestBody(text),
    ...actor,
    sessionId: "fixture-product",
    roles: ["owner"],
    permissions: ["api-keys:manage"],
  });
  return handleApiKeyManagement(
    new Request(`https://tenants${path}`, {
      method,
      body: text || undefined,
      headers: { "content-type": "application/json", "x-iw-gateway-assertion": assertion },
    }),
    env()
  );
}
async function issue(body = command()): Promise<ApiKeyIssueResult> {
  const response = await manage("POST", body);
  expect(response.status).toBe(201);
  return response.json();
}
function useKey(
  value: string,
  operation = "workspace",
  tenant = scope.tenantId,
  workspace = scope.workspaceId,
  method = "GET"
) {
  return handleApiKeyRead(
    new Request(`https://tenants/internal/key-access/${operation}`, {
      method,
      headers: {
        authorization: `Bearer ${value}`,
        "x-tenant-id": tenant,
        "x-expected-workspace-id": workspace,
      },
    }),
    env()
  );
}

it("issues a durable hash-only credential once; independent reads persist and no browser identity is minted", async () => {
  const issued = await issue();
  expect(issued.secret).toMatch(/^spk_[a-f0-9]{64}\.[a-f0-9]{64}$/);
  const retained = raw.prepare("SELECT * FROM platform_api_keys").get();
  expect(JSON.stringify(retained)).not.toContain(issued.secret);
  expect(String(retained?.secret_hash)).toMatch(/^[a-f0-9]{64}$/);
  const inventory = (await (await manage()).json()) as ApiKeyInventory;
  expect(inventory.records).toHaveLength(1);
  expect(inventory.records[0].effective).toBe(true);
  expect(JSON.stringify(inventory)).not.toContain("secret_hash");
  expect(JSON.stringify(inventory)).not.toContain(issued.secret);
  const used = await useKey(issued.secret!);
  expect(used.status).toBe(200);
  const body = await used.json();
  expect(body).toMatchObject({
    operation: "workspace:read",
    workspace: { id: "workspace-a", name: "Real retained workspace" },
    scope: { tenantId: "tenant-a", workspaceId: "workspace-a" },
  });
  expect(body).not.toHaveProperty("principalId");
  expect(body).not.toHaveProperty("session");
  const independent = (await (
    await manage("GET", undefined, issued.record.id)
  ).json()) as ApiKeyInventory;
  expect(independent.records[0].lastUsedAt).not.toBeNull();
  expect(raw.prepare("SELECT count(*) AS n FROM platform_api_key_audit").get()?.n).toBe(2);
});
it("idempotency never returns a retained secret and conflicting payload cannot replace it", async () => {
  const first = await issue();
  const replay = await manage("POST", command());
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({
    secret: null,
    replayed: true,
    record: { id: first.record.id },
  });
  expect((await manage("POST", { ...command(), name: "Different" })).status).toBe(409);
  expect(raw.prepare("SELECT count(*) AS n FROM platform_api_keys").get()?.n).toBe(1);
});
it("denies another organization's manager detail/revoke and retains immutable audit", async () => {
  const issued = await issue(),
    foreign = { tenantId: "tenant-b", workspaceId: "workspace-b", principalId: "actor-c" };
  expect((await manage("GET", undefined, issued.record.id, foreign)).status).toBe(404);
  expect(
    (
      await manage(
        "DELETE",
        { requestKey: "foreign-revoke-001", expectedRevision: 1 },
        issued.record.id,
        foreign
      )
    ).status
  ).toBe(404);
  expect((await useKey(issued.secret!)).status).toBe(200);
  expect(() => raw.exec("UPDATE platform_api_key_audit SET actor_id='different'")).toThrow(
    "immutable_api_key_audit"
  );
  expect(() => raw.exec("DELETE FROM platform_api_key_audit")).toThrow("immutable_api_key_audit");
});
it("survives a closed connection and fresh owner database instance", async () => {
  const issued = await issue();
  raw.close();
  raw = new DatabaseSync(databasePath);
  expect((await useKey(issued.secret!)).status).toBe(200);
  const evidence = (await (
    await manage("GET", undefined, issued.record.id)
  ).json()) as ApiKeyInventory;
  expect(evidence.records[0].id).toBe(issued.record.id);
  expect(evidence.records[0].audit.issued).toBeTruthy();
});
it("concurrent issuance returns exactly one secret and one durable audit", async () => {
  const responses = await Promise.all([manage("POST", command()), manage("POST", command())]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
  const bodies = await Promise.all(
    responses.map((response) => response.json() as Promise<ApiKeyIssueResult>)
  );
  expect(bodies.filter((body) => body.secret)).toHaveLength(1);
  expect(raw.prepare("SELECT count(*) AS n FROM platform_api_key_audit").get()?.n).toBe(1);
});
it("recovers lost issue response through metadata without exposing or reissuing secret", async () => {
  loseResponse = true;
  expect((await manage("POST", command())).status).toBe(503);
  const replay = await manage("POST", command());
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ secret: null, replayed: true });
});
it.each([0, 91, 1.5])("rejects expiry %s", async (expiresInDays) => {
  expect((await manage("POST", { ...command(), expiresInDays })).status).toBe(400);
});
it("rejects wildcard/write/empty scopes and caller-selected tenant fields", async () => {
  for (const permissions of [["*"], ["gateway:write"], [], ["workspace:read", "workspace:read"]])
    expect((await manage("POST", { ...command(), permissions })).status).toBe(400);
  expect((await manage("POST", { ...command(), tenantId: "tenant-b" })).status).toBe(400);
});
it("requires the current manager membership; role headers/assertions cannot override it", async () => {
  expect((await manage("POST", command(), "", { ...scope, principalId: "actor-b" })).status).toBe(
    403
  );
  beforeBatch = () => raw.exec("UPDATE tenant_users SET status='revoked' WHERE id='member-a'");
  expect((await manage("POST", command())).status).toBe(403);
  expect(raw.prepare("SELECT count(*) AS n FROM platform_api_keys").get()?.n).toBe(0);
});
it("requires issue audit atomically and treats failed inventory as unavailable", async () => {
  failAudit = true;
  expect((await manage("POST", command())).status).toBe(503);
  expect(raw.prepare("SELECT count(*) AS n FROM platform_api_keys").get()?.n).toBe(0);
  failAudit = false;
  await issue();
  badAll = true;
  expect((await manage()).status).toBe(503);
});
it("allows only exact named scope and tenant/workspace; writes and other operations are denied", async () => {
  const { secret: key } = await issue();
  expect((await useKey(key!, "activation")).status).toBe(403);
  expect((await useKey(key!, "workspace", "tenant-b", "workspace-b")).status).toBe(401);
  expect((await useKey(key!, "workspace", "tenant-a", "workspace-b")).status).toBe(401);
  expect((await useKey(key!, "workspace", "tenant-a", "workspace-a", "POST")).status).toBe(403);
  expect((await useKey(key!, "anything")).status).toBe(403);
  expect(
    (
      await handleApiKeyManagement(
        new Request("https://tenants/internal/api-keys", {
          headers: { authorization: `Bearer ${key}` },
        }),
        env()
      )
    ).status
  ).toBe(401);
});
it.each([
  "UPDATE tenant_users SET role='admin' WHERE id='member-a'",
  "UPDATE tenant_users SET status='revoked' WHERE id='member-a'",
  "UPDATE tenants SET status='suspended' WHERE id='tenant-a'",
  "UPDATE platform_api_keys SET expires_at='2020-01-01T00:00:00Z'",
])("disables key on current authority change: %s", async (sql) => {
  const { secret: key } = await issue();
  raw.exec(sql);
  expect((await useKey(key!)).status).toBe(401);
});
it("fences membership revocation during a read before returning owner data", async () => {
  const { secret: key } = await issue();
  beforeBatch = () => raw.exec("UPDATE tenant_users SET status='revoked' WHERE id='member-a'");
  expect((await useKey(key!)).status).toBe(401);
  expect(
    raw
      .prepare("SELECT count(*) AS n FROM platform_api_key_audit WHERE action='workspace:read'")
      .get()?.n
  ).toBe(0);
});
it("revokes idempotently, retains audit readback, and blocks subsequent use", async () => {
  const issued = await issue(),
    body = { requestKey: "revoke-fixture-001", expectedRevision: 1 };
  expect((await manage("DELETE", body, issued.record.id)).status).toBe(200);
  expect((await manage("DELETE", body, issued.record.id)).status).toBe(200);
  const evidence = (await (
    await manage("GET", undefined, issued.record.id)
  ).json()) as ApiKeyInventory;
  expect(evidence.records[0]).toMatchObject({ status: "revoked", effective: false, revision: 2 });
  expect(evidence.records[0].audit.revoked).toBeTruthy();
  expect((await useKey(issued.secret!)).status).toBe(401);
  expect(
    raw.prepare("SELECT count(*) AS n FROM platform_api_key_audit WHERE action='revoked'").get()?.n
  ).toBe(1);
});
it("reads persisted activation metadata only, without configuration credentials", async () => {
  const { secret: key } = await issue({ ...command(), permissions: ["activation:read"] });
  expect(await (await useKey(key!, "activation")).json()).toMatchObject({ activation: null });
  raw
    .prepare(
      "INSERT INTO workspace_activations(workspace_id,version,tenant_id,actor_id,config_json,content_hash,created_at) VALUES('workspace-a',1,'tenant-a','actor-a',?,?,?)"
    )
    .run('{"private":"fixture-not-returned"}', "a".repeat(64), new Date().toISOString());
  const result = (await (await useKey(key!, "activation")).json()) as { activation: unknown };
  expect(result.activation).toMatchObject({ version: 1, contentHash: "a".repeat(64) });
  expect(JSON.stringify(result)).not.toContain("fixture-not-returned");
});
