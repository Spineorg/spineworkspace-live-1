/** Real Bridge dispatcher → Continuity Worker → SQLite. Identity is a fixture. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import continuity from "./index";
import { handleMemoryRead } from "./memory-read-service";
import { dispatchBridgeTool } from "../../mcp-connector/src/continuity-bridge";

const assertion = "local-memory-scope-test";
const actor = {
  tenant_id: "tenant-a",
  user_id: "human-a",
  roles: ["owner"],
  scope: "continuity:read",
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("scoped memory from the real Continuity service", () => {
  let db: DatabaseSync;
  let forwarded: Request[];
  let env: Parameters<typeof dispatchBridgeTool>[2];
  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec(
      readFileSync(
        new NodeURL("../../../sql-migrations/d1/026_org_memory_current.sql", import.meta.url),
        "utf8"
      )
    );
    db.exec(
      "CREATE TABLE personal_memory(id TEXT PRIMARY KEY,tenant_id TEXT,user_id TEXT,title TEXT,topic TEXT,category TEXT,content TEXT,created_at TEXT,updated_at TEXT)"
    );
    const insert = db.prepare(
      "INSERT INTO org_memory(id,tenant_id,topic,category,content,governance_state,access_scope,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)"
    );
    for (const [id, tenant, state, access] of [
      ["shared", "tenant-a", "approved", "org"],
      ["pending", "tenant-a", "staging", "org"],
      ["team", "tenant-a", "approved", "team"],
      ["role", "tenant-a", "approved", "role"],
      ["foreign", "tenant-b", "approved", "org"],
    ])
      insert.run(
        id,
        tenant,
        id,
        "knowledge",
        JSON.stringify({ title: id, summary: "Reviewed source", category: "playbook" }),
        state,
        access,
        "2026-11-01",
        "2026-11-01"
      );
    for (const [id, tenant, user, category] of [
      ["own", "tenant-a", "human-a", "favorite"],
      ["other", "tenant-a", "human-b", "favorite"],
      ["agent", "tenant-a", "twin:human-a", "favorite"],
      ["foreign-private", "tenant-b", "human-a", "favorite"],
      ["activity", "tenant-a", "human-a", "personal_activity"],
    ])
      db.prepare(
        "INSERT INTO personal_memory(id,tenant_id,user_id,title,category,content,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)"
      ).run(
        id,
        tenant,
        user,
        id,
        category,
        JSON.stringify({ name: id, type: "account" }),
        "2026-11-01",
        "2026-11-01"
      );
    const d1 = {
      prepare(sql: string) {
        let args: SQLInputValue[] = [];
        const statement = {
          bind(...values: SQLInputValue[]) {
            args = values;
            return statement;
          },
          async all() {
            return { results: db.prepare(sql).all(...args), success: true };
          },
          async first() {
            return db.prepare(sql).get(...args) ?? null;
          },
          async run() {
            db.prepare(sql).run(...args);
            return { success: true };
          },
        };
        return statement;
      },
    } as unknown as D1Database;
    forwarded = [];
    env = {
      CONTINUITY_MEMORY: {
        fetch: async (request: Request) => {
          forwarded.push(request);
          return handleMemoryRead(request, { DB: d1 });
        },
      },
    } as unknown as typeof env;
  });
  afterEach(() => db.close());
  const read = (args: Record<string, unknown> = {}) =>
    dispatchBridgeTool("get_permitted_memory", args, env, actor, log as any) as Promise<{
      memory: Array<Record<string, any>>;
    }>;

  it("keeps approved organization, personal and agent namespaces separate", async () => {
    const shared = await read({ scope: "org", category: "knowledge" });
    expect(shared.memory.map((row) => row.id)).toEqual(["shared"]);
    expect(shared.memory[0]).toMatchObject({ memoryScope: "org", category: "knowledge" });
    const personal = await read({ scope: "personal", category: "favorite" });
    expect(personal.memory.map((row) => row.id)).toEqual(["own"]);
    expect(personal.memory[0].memoryScope).toBe("personal");
    expect(forwarded.every((request) => !new URL(request.url).searchParams.has("role"))).toBe(true);
    expect(forwarded.every((request) => request.headers.get("x-user-id") === actor.user_id)).toBe(
      true
    );
    expect(forwarded.every((request) => !request.headers.has("cf-worker"))).toBe(true);
    expect(forwarded.every((request) => !request.headers.has("x-iw-gateway-auth"))).toBe(true);
  });
  it("default reads preserve each permitted scope label and exclude unreviewed/team/role memory", async () => {
    const result = await read();
    expect(result.memory.map((row) => row.id).sort()).toEqual(["activity", "own", "shared"]);
    expect(result.memory.filter((row) => row.memoryScope === "org").map((row) => row.id)).toEqual([
      "shared",
    ]);
    const continuityResult = (await dispatchBridgeTool(
      "get_my_continuity",
      {},
      env,
      actor,
      log as any
    )) as any;
    expect(continuityResult.continuity.scopes.personal.map((row: any) => row.id).sort()).toEqual([
      "activity",
      "own",
    ]);
  });
  it.each([{ scope: "team" }, { scope: "role" }, { scope: "personal", user_id: "human-b" }])(
    "refuses unsupported scope or substituted principal before the service call: %j",
    async (args) => {
      await expect(read(args)).rejects.toThrow();
      expect(forwarded).toHaveLength(0);
    }
  );
  it.each([403, 503])(
    "does not report denied/unavailable memory (%s) as an empty result",
    async (status) => {
      env = {
        ...env,
        CONTINUITY_MEMORY: { fetch: async () => new Response(null, { status }) },
      } as unknown as typeof env;
      await expect(read({ scope: "org" })).rejects.toThrow("Memory read unavailable");
    }
  );
  it("cannot obtain memory without the named read binding", async () => {
    env = {} as typeof env;
    await expect(read({ scope: "org" })).rejects.toThrow("Memory read unavailable");
    expect(forwarded).toHaveLength(0);
  });
  it("public HTTP does not become a substitute for the private capability", async () => {
    const response = await continuity.fetch(
      new Request("https://continuity.fixture/v1/continuity/assemble", {
        headers: {
          "x-tenant-id": actor.tenant_id,
          "x-user-id": actor.user_id,
          "cf-worker": "forged",
        },
      }),
      { GATEWAY_CONNECTOR_AUTH_SECRET: assertion } as any,
      ctx
    );
    expect(response.status).toBe(401);
  });
});
