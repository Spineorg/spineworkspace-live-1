import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Hono } from "hono";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import { registryReviews } from "./registry-review";
import type { Env } from "./context";

export function registryOwnerFixture(
  migrationRoot = new NodeURL("../migrations/", import.meta.url)
) {
  const raw = new DatabaseSync(":memory:");
  for (const migration of [
    "0001_init_tenants.sql",
    "0015_operator_console.sql",
    "0021_registry_reviews.sql",
  ]) {
    raw.exec(readFileSync(new NodeURL(migration, migrationRoot), "utf8"));
  }
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  raw.exec(`INSERT INTO tenants(id,name,slug) VALUES ('ops','Operators','operators');
    INSERT INTO workspaces(id,tenant_id,name) VALUES ('ws','ops','Registry operators'),('other-ws','ops','Other');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role,status) VALUES ('member','ops','operator','operator@example.test','admin','active');
    INSERT INTO platform_operators(principal_id,tenant_id,role,status,granted_at,granted_by)
    VALUES ('operator','ops','operator','active','2026-01-01T00:00:00Z','reviewed-admin');`);
  let beforeInsert: (() => void) | null = null,
    failRead = false;
  const db = {
    prepare(sql: string) {
      const bind = (args: SQLInputValue[]) => ({
        first: async () => {
          if (failRead && sql.includes("platform_registry_reviews"))
            throw new Error("fixture read failed");
          return raw.prepare(sql).get(...args) ?? null;
        },
        all: async () =>
          failRead && sql.includes("platform_registry_reviews")
            ? { success: false, results: [] }
            : { success: true, results: raw.prepare(sql).all(...args) },
        run: async () => {
          if (beforeInsert && sql.startsWith("INSERT INTO platform_registry_reviews")) {
            const hook = beforeInsert;
            beforeInsert = null;
            hook();
          }
          const result = raw.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      });
      return { ...bind([]), bind: (...args: SQLInputValue[]) => bind(args) };
    },
  } as unknown as D1Database;
  const secret = "fixture-registry-request-assertion-secret",
    env = { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: secret, ENVIRONMENT: "test" } as Env;
  const app = new Hono<{ Bindings: Env }>().route("/internal/registry-reviews", registryReviews);
  const fetch = async (request: Request) => app.fetch(request, env);
  const scope = {
    tenantId: "ops",
    workspaceId: "ws",
    actorId: "operator",
    membershipRole: "admin",
    productSessionVerified: true,
  };
  async function request(
    body?: unknown,
    suffix = "",
    overrides: {
      actor?: string;
      workspace?: string;
      assertedBody?: string;
      assertedPath?: string;
      noAuth?: boolean;
    } = {}
  ) {
    const path = `/internal/registry-reviews${suffix}`,
      method = body === undefined ? "GET" : "POST",
      content = body === undefined ? "" : JSON.stringify(body),
      now = Math.floor(Date.now() / 1000);
    const token = await signContextGatewayAssertion(secret, {
      version: "context-gateway.v1",
      nonce: crypto.randomUUID(),
      issuedAt: now,
      expiresAt: now + 30,
      method,
      path: overrides.assertedPath ?? path,
      bodyDigest: await digestContextRequestBody(overrides.assertedBody ?? content),
      tenantId: "ops",
      workspaceId: overrides.workspace ?? "ws",
      principalId: overrides.actor ?? "operator",
      sessionId: "fixture-session",
      roles: ["admin"],
      permissions: [],
    });
    return fetch(
      new Request(`https://tenants${path}`, {
        method,
        body: content || undefined,
        headers: {
          "content-type": "application/json",
          "x-tenant-id": "ops",
          ...(overrides.noAuth ? {} : { "x-iw-gateway-assertion": token }),
        },
      })
    );
  }
  return {
    raw,
    env,
    secret,
    scope,
    fetch,
    request,
    setBeforeInsert: (fn: () => void) => {
      beforeInsert = fn;
    },
    setFailRead: (v: boolean) => {
      failRead = v;
    },
  };
}
