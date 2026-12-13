import { DatabaseSync } from "node:sqlite";
import { compileTestOnboardingSchema } from "./test-support/onboarding-schema";
import { afterEach, expect, it, vi } from "vitest";
import app from "./worker";
import { issueRefreshToken, consumeRefreshToken } from "./lib/oauth-refresh";

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
function fixture(grantScope = "continuity:read continuity:write") {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  sql.exec(compileTestOnboardingSchema().sql);
  sql.exec(`INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Synthetic','synthetic');
    INSERT INTO oauth_clients(client_id,client_secret_hash,client_name,redirect_uris,allowed_scopes,tenant_id,grant_types,is_active) VALUES('test-client','','Test','["https://client.example.test/callback"]','["continuity:read","continuity:write"]','tenant-a','["authorization_code"]',1);
    INSERT INTO tenant_users(id,principal_id,tenant_id,email,name,role,status) VALUES('membership-a','user-a','tenant-a','a@example.test','A','member','active');
    INSERT INTO workspaces(id,tenant_id,name,created_at) VALUES('workspace-a','tenant-a','Work','2026-01-01');`);
  sql.prepare("UPDATE oauth_clients SET allowed_scopes=? WHERE client_id='test-client'").run(JSON.stringify(grantScope.split(" ")));
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          values = args;
          return this;
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) || null;
        },
        async all() {
          return { results: sql.prepare(query).all(...(values as never[])) };
        },
        async run() {
          const r = sql.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(r.changes) } };
        },
      };
    },
  } as unknown as D1Database;
  const codes = new Map<string, string>();
  const env = {
    DB: db,
    ENVIRONMENT: "test",
    OAUTH_HS256_SECRET: "fixture-only-secret-".repeat(4),
    OAUTH_ISSUER: "https://auth.spineworkspace.com",
    OAUTH_RESOURCE: "https://mcp.spineworkspace.com",
    MCP_EXTERNAL_OAUTH_ENABLED: "true",
    PIPELINE_QUEUE: { send: vi.fn() },
    MCP_IDEMPOTENCY: {
      get: async (k: string) => codes.get(k) || null,
      put: async (k: string, v: string) => {
        codes.set(k, v);
      },
      delete: async (k: string) => {
        codes.delete(k);
      },
    },
  };
  const exchange = (body: Record<string, string>) =>
    app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body).toString(),
      },
      env as never
    );
  const issue = async () => {
    const verifier = "fixture-refresh-journey-verifier-".repeat(2);
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    codes.set(
      "oauth_code:test-code",
      JSON.stringify({
        client_id: "test-client",
        redirect_uri: "https://client.example.test/callback",
        issuer: env.OAUTH_ISSUER,
        resource: env.OAUTH_RESOURCE,
        code_challenge: challenge,
        code_challenge_method: "S256",
        expires_at: Date.now() + 600_000,
        tenant_id: "tenant-a",
        user_sub: "user-a",
        scope: grantScope,
      })
    );
    const response = await exchange({
      grant_type: "authorization_code",
      client_id: "test-client",
      code: "test-code",
      redirect_uri: "https://client.example.test/callback",
      code_verifier: verifier,
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { access_token: string; refresh_token: string };
  };
  const invoke = (token: string, sourcePlane = "host", toolName = "store_in_spine") =>
    app.request(
      "https://mcp.spineworkspace.com/",
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "probe",
          method: "tools/call",
          params: {
            name: toolName,
            arguments: {
              content_type: "context",
              title: "Observed account",
              body: "Source observation",
              source_plane: sourcePlane,
              provider: "hubspot",
              provider_object_id: "crm-1",
              observation: { name: "Fixture" },
            },
          },
        }),
      },
      env as never
    );
  const refresh = (token: string, client = "test-client") =>
    exchange({ grant_type: "refresh_token", client_id: client, refresh_token: token });
  return { sql, db, env, issue, invoke, refresh };
}
it("retains observation-only consent through refresh and rejects broader MCP writes", async () => {
  const f = fixture("continuity:read continuity:observe");
  const first = await f.issue();
  const refreshed = await f.refresh(first.refresh_token);
  expect(refreshed.status).toBe(200);
  const next = await refreshed.json() as { access_token: string };
  expect(JSON.parse(Buffer.from(next.access_token.split(".")[1], "base64url").toString()).scope).toBe("continuity:read continuity:observe");
  const received = await f.invoke(next.access_token);
  expect(received.status).toBe(200);
  expect((await received.json() as any).result.isError).not.toBe(true);
  for (const [plane, tool] of [["agent", "store_in_spine"], ["host", "prepare_action"], ["host", "approve_action"]]) {
    const denied = await f.invoke(next.access_token, plane, tool);
    const body = await denied.json() as any;
    expect(denied.status >= 400 || body.result?.isError === true).toBe(true);
  }
  expect(f.env.PIPELINE_QUEUE.send).toHaveBeenCalledOnce();
  f.sql.exec("UPDATE tenant_users SET status='revoked'");
  expect((await f.invoke(next.access_token)).status).toBe(401);
});
it("preserves consent identity across code exchange, rotation and actual MCP delivery", async () => {
  const f = fixture();
  const first = await f.issue();
  const res = await f.refresh(first.refresh_token);
  expect(res.status).toBe(200);
  const next = (await res.json()) as { access_token: string; refresh_token: string };
  const claims = JSON.parse(Buffer.from(next.access_token.split(".")[1], "base64url").toString());
  expect(claims).toMatchObject({
    sub: "user-a",
    tenant_id: "tenant-a",
    role: "Member",
    scope: "continuity:read continuity:write",
  });
  const delivered = await f.invoke(next.access_token);
  expect(delivered.status).toBe(200);
  expect(((await delivered.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(
    true
  );
  expect(f.env.PIPELINE_QUEUE.send).toHaveBeenCalledOnce();
  expect((await f.refresh(first.refresh_token)).status).toBe(400);
  expect((await f.refresh(next.refresh_token)).status).toBe(200);
  f.sql.exec("UPDATE tenant_users SET status='revoked'");
  expect((await f.invoke(next.access_token)).status).toBe(401);
});
it.each(["membership", "client", "tenant", "legacy"])(
  "blocks refresh after %s authority is lost",
  async (reason) => {
    const f = fixture();
    const first = await f.issue();
    if (reason === "membership") f.sql.exec("UPDATE tenant_users SET status='revoked'");
    if (reason === "client") f.sql.exec("UPDATE oauth_clients SET is_active=0");
    if (reason === "tenant") f.sql.exec("UPDATE oauth_clients SET tenant_id='foreign'");
    if (reason === "legacy") f.sql.exec("UPDATE oauth_refresh_tokens SET user_id=NULL");
    expect((await f.refresh(first.refresh_token)).status).toBe(400);
  }
);
it("never expands granted scopes and does not consume a different client's credential", async () => {
  const f = fixture();
  const first = await f.issue();
  expect((await f.refresh(first.refresh_token, "wrong-client")).status).toBe(400);
  f.sql.exec(`UPDATE oauth_clients SET allowed_scopes='["continuity:read"]'`);
  const res = await f.refresh(first.refresh_token);
  expect(res.status).toBe(200);
  const next = (await res.json()) as { access_token: string };
  const claims = JSON.parse(Buffer.from(next.access_token.split(".")[1], "base64url").toString());
  expect(claims.scope).toBe("continuity:read");
  const denied = await f.invoke(next.access_token);
  expect(((await denied.json()) as { result: { isError?: boolean } }).result.isError).toBe(true);
  expect(f.env.PIPELINE_QUEUE.send).not.toHaveBeenCalled();
});
it("permits only one consumer of a refresh credential under concurrent rotation", async () => {
  const f = fixture();
  const token = await issueRefreshToken(f.db, {
    client_id: "test-client",
    tenant_id: "tenant-a",
    user_id: "user-a",
    scopes: "continuity:read",
  });
  const results = await Promise.all([
    consumeRefreshToken(f.db, token, "test-client"),
    consumeRefreshToken(f.db, token, "test-client"),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
});

// A scope-less OAuth token is rejected at authentication (401); a read-only
// grant authenticates but is forbidden from writing (403).
it.each([
  ["", 401],
  ["continuity:read", 403],
] as const)(
  "blocks REST observation writes with delegated scope '%s'",
  async (scope, expectedStatus) => {
    const f = fixture();
    const first = await f.issue();
    f.sql
      .prepare("UPDATE oauth_clients SET allowed_scopes = ?")
      .run(JSON.stringify(scope ? [scope] : []));
    const refreshed = await f.refresh(first.refresh_token);
    const { access_token } = (await refreshed.json()) as { access_token: string };
    const response = await app.request(
      "https://mcp.spineworkspace.com/v1/continuity-bridge/tools/store_in_spine",
      {
        method: "POST",
        headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json" },
        body: JSON.stringify({
          arguments: { content_type: "context", title: "Test", body: "Test" },
        }),
      },
      f.env as never
    );
    expect(response.status).toBe(expectedStatus);
    expect(f.env.PIPELINE_QUEUE.send).not.toHaveBeenCalled();
  }
);
