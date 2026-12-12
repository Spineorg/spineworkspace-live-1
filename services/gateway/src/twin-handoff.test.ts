const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it } from "vitest";
import { handleTwinHandoff } from "./twin-handoff";

/** Rebuilt membership schema (024 target) plus the tables handoff touches. */
const DDL = `
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT, plan TEXT DEFAULT 'free',
  status TEXT DEFAULT 'active', settings TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);
CREATE TABLE tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}',
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, principal_id),
  UNIQUE(tenant_id, email)
);
CREATE TABLE twin_sessions (id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, email TEXT,
  context_key TEXT, source TEXT, domain TEXT, entity_id TEXT, entity_type TEXT, entity_name TEXT,
  insight_id TEXT, insight_title TEXT, status TEXT, created_at TEXT, expires_at TEXT);
CREATE TABLE twin_audit_events (id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, session_id TEXT,
  event_type TEXT, payload TEXT, created_at TEXT);
`;

function sqliteDb(seed: { plan?: string; settings?: string; member?: { role: string; status: string } } = {}) {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(DDL);
  raw
    .prepare(
      `INSERT INTO tenants (id, name, slug, plan, status, settings, created_at, updated_at)
       VALUES ('tenant-a', 'A', 'a', ?, 'active', ?, 'x', 'x')`
    )
    .run(seed.plan ?? "free", seed.settings ?? '{"twin_enabled":true}');
  if (seed.member) {
    raw
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES ('mem-1', 'tenant-a', 'user-1', 'user-1@example.com', 'User One', ?, ?, '{}', 'x', 'x')`
      )
      .run(seed.member.role, seed.member.status);
  }
  const adapter = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              return (raw.prepare(sql).get(...(args as never[])) as T | undefined) ?? null;
            },
            async all<T>() {
              return { results: raw.prepare(sql).all(...(args as never[])) as T[] };
            },
            async run() {
              raw.prepare(sql).run(...(args as never[]));
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
  return { raw, db: adapter };
}

function kv() {
  return { put: async () => {} };
}

function handoffRequest(headers: Record<string, string> = {}) {
  return new Request("https://gateway.test/v1/twin/handoff", {
    method: "POST",
    headers: {
      "x-user-id": "user-1",
      "x-user-email": "user-1@example.com",
      "x-tenant-id": "tenant-a",
      "x-user-role": "member",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ source: "l1", domain: "sales" }),
  });
}

const ENV_BASE = { SESSIONS: kv(), OAUTH_HS256_SECRET: "test-hs256-secret" };

describe.skipIf(!DatabaseSync)("handleTwinHandoff — membership authority against the rebuilt schema", () => {
  it("denies a disabled member (the check the old query silently skipped)", async () => {
    const { db } = sqliteDb({ member: { role: "owner", status: "disabled" } });
    const res = await handleTwinHandoff(handoffRequest(), { ...ENV_BASE, DB: db } as never);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "User is disabled. Twin access denied." });
  });

  it("denies when no membership row exists — gateway role alone is not authority", async () => {
    const { db } = sqliteDb({ member: undefined });
    const res = await handleTwinHandoff(handoffRequest(), { ...ENV_BASE, DB: db } as never);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "No tenant membership. Tenant authority requires verified membership." });
  });

  it("fails closed with 503 when the membership query fails", async () => {
    const { raw } = sqliteDb({ member: { role: "owner", status: "active" } });
    const db = {
      prepare(sql: string) {
        if (sql.includes("tenant_users")) throw new Error("d1 unavailable");
        return {
          bind(...args: unknown[]) {
            return {
              async first<T>() {
                return (raw.prepare(sql).get(...(args as never[])) as T | undefined) ?? null;
              },
              async run() {
                raw.prepare(sql).run(...(args as never[]));
                return { meta: {} };
              },
            };
          },
        };
      },
    };
    const res = await handleTwinHandoff(handoffRequest(), { ...ENV_BASE, DB: db } as never);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "Membership resolution unavailable. Twin access denied." });
  });

  it("issues a handoff for an active member on a twin-enabled tenant", async () => {
    const { db } = sqliteDb({
      plan: "free",
      settings: '{"twin_enabled":true}',
      member: { role: "owner", status: "active" },
    });
    const res = await handleTwinHandoff(handoffRequest(), { ...ENV_BASE, DB: db } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; twinUrl: string };
    expect(body.success).toBe(true);
    expect(body.twinUrl).toContain("/work/twin");
  });

  it("keeps the free-plan gate for tenants without twin_enabled", async () => {
    const { db } = sqliteDb({ plan: "free", settings: "{}", member: { role: "owner", status: "active" } });
    const res = await handleTwinHandoff(handoffRequest(), { ...ENV_BASE, DB: db } as never);
    expect(res.status).toBe(403);
  });
});
