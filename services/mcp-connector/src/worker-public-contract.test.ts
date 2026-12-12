import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { signJWT } from "../../gateway/src/lib/jwt";
import { compileTestOnboardingSchema } from "./test-support/onboarding-schema";
import app from "./worker";

// The ratified public contract (iw-spine-network@1.1.0) that test/parity.test.ts pins.
const contract = JSON.parse(
  readFileSync(new URL("../contracts/public-tools.json", import.meta.url), "utf8")
) as { name: string; description: string; inputSchema: Record<string, unknown> }[];

const ISSUER = "https://auth.spineworkspace.com";
const RESOURCE = "https://mcp.spineworkspace.com";
const HS256_SECRET = "fixture-only-hs256-secret-".repeat(3);

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));

function membershipDb(): D1Database {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  sql.exec(compileTestOnboardingSchema().sql);
  sql.exec(`INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Synthetic','synthetic');
    INSERT INTO tenant_users(id,principal_id,tenant_id,email,name,role,status) VALUES('membership-a','user-a','tenant-a','a@example.test','A','member','active');`);
  return {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          values = args;
          return this;
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) ?? null;
        },
        async all() {
          return { results: sql.prepare(query).all(...(values as never[])) };
        },
        async run() {
          return { success: true, meta: { changes: Number(sql.prepare(query).run(...(values as never[])).changes) } };
        },
      };
    },
  } as unknown as D1Database;
}

// Where the live Worker (deployed 2026-11-24, same definitions as canonical
// continuity-bridge.ts) differs from iw-spine-network@1.1.0. The import keeps live
// behaviour, so this stays; pinning it here makes any other drift fail.
const LIVE_DIVERGENCE: Record<string, { description: string; extraOptionalInputs: string[] }> = {
  approve_action: {
    description:
      "Request human approval for a prepared action plan. Over MCP this never approves: it returns the Workbench link where a person approves the exact plan.",
    extraOptionalInputs: ["governance_decision_ref"],
  },
};

// JSON Schema treats an absent `required` like an empty one.
const inputSchema = (schema: Record<string, unknown>, withoutInputs: string[] = []) => {
  const { required, properties, ...rest } = schema;
  const kept = Object.fromEntries(
    Object.entries((properties ?? {}) as Record<string, unknown>).filter(([name]) => !withoutInputs.includes(name))
  );
  return Array.isArray(required) && required.length === 0 ? { ...rest, properties: kept } : { ...rest, properties: kept, required };
};

describe("the Worker's MCP endpoint serves the ratified 29-tool contract", () => {
  it.each(["/mcp", "/"])("lists the 29 contract tools on %s to a token auth.spineworkspace.com issues", async (path) => {
    const env = {
      ENVIRONMENT: "test",
      MCP_OAUTH_REQUIRED: "true",
      OAUTH_ISSUER: ISSUER,
      OAUTH_RESOURCE: RESOURCE,
      OAUTH_HS256_SECRET: HS256_SECRET,
      DB: membershipDb(),
    };
    const token = await signJWT(
      {
        iss: ISSUER,
        aud: RESOURCE,
        sub: "user-a",
        tenant_id: "tenant-a",
        role: "Member",
        scope: "continuity:read continuity:observe continuity:think continuity:write continuity:approve",
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      undefined,
      HS256_SECRET
    );
    const response = await app.request(
      `${RESOURCE}${path}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
      env
    );
    expect(response.status).toBe(200);
    const tools = ((await response.json()) as {
      result: { tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] };
    }).result.tools;
    expect(contract).toHaveLength(29);
    expect(tools.map((tool) => tool.name)).toEqual(contract.map((tool) => tool.name));
    for (const [index, tool] of tools.entries()) {
      const divergence = LIVE_DIVERGENCE[tool.name];
      expect(tool.description, tool.name).toBe(divergence?.description ?? contract[index].description);
      for (const name of divergence?.extraOptionalInputs ?? []) {
        expect((tool.inputSchema.properties as Record<string, unknown>)[name], `${tool.name}.${name}`).toBeDefined();
        expect(tool.inputSchema.required as string[], `${tool.name}.${name}`).not.toContain(name);
      }
      expect(inputSchema(tool.inputSchema, divergence?.extraOptionalInputs), tool.name).toEqual(
        inputSchema(contract[index].inputSchema)
      );
    }
  });
});
