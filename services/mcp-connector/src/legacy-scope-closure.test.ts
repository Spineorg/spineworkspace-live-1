import { describe, expect, it } from "vitest";
import { filterToolsByScope, hasToolScope } from "./lib/oauth-scopes";
import { verifyAuth } from "./handlers/tools";

const log = { info() {}, warn() {}, error() {}, debug() {} } as any;
const GW = "gateway-secret";

describe("legacy MCP tool scopes fail closed", () => {
  it("mcp:tools / mcp:resources are not operation permissions", () => {
    for (const tool of ["proposal.approve", "memory.write_conversational", "kb.write_article", "proposal.list"]) {
      expect(hasToolScope(tool, "mcp:tools")).toBe(false);
      expect(hasToolScope(tool, "mcp:tools mcp:resources")).toBe(false);
    }
  });

  it("read-only tokens cannot write or approve", () => {
    expect(hasToolScope("proposal.list", "tenant:read")).toBe(true);
    expect(hasToolScope("proposal.approve", "tenant:read memory:read")).toBe(false);
    expect(hasToolScope("memory.propose", "tenant:read memory:read")).toBe(false);
  });

  it("write-only tokens get only their write operations", () => {
    expect(hasToolScope("memory.write_conversational", "memory:write")).toBe(true);
    expect(hasToolScope("proposal.approve", "memory:write")).toBe(false);
    expect(hasToolScope("memory.read_conversational", "memory:write")).toBe(false);
  });

  it("unknown and inherited tool names are denied for every caller", () => {
    for (const name of ["unknown.tool", "__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(hasToolScope(name, undefined)).toBe(false);
      expect(hasToolScope(name, "internal")).toBe(false);
      expect(hasToolScope(name, "tenant:read tenant:write memory:read memory:write")).toBe(false);
    }
  });

  it("scope-less internal principals get reads only", () => {
    expect(hasToolScope("proposal.list", undefined)).toBe(true);
    expect(hasToolScope("search.semantic", "")).toBe(true);
    expect(hasToolScope("proposal.approve", undefined)).toBe(false);
    expect(hasToolScope("memory.write_conversational", "")).toBe(false);
    const visible = filterToolsByScope([{ name: "proposal.list" }, { name: "proposal.approve" }], undefined);
    expect(visible.map((t) => t.name)).toEqual(["proposal.list"]);
  });

  it("server-assigned internal scope satisfies mapped tools", () => {
    expect(hasToolScope("proposal.approve", "internal")).toBe(true);
  });
});

describe("verifyAuth rejects scope-less OAuth", () => {
  const env = { GATEWAY_CONNECTOR_AUTH_SECRET: GW } as any;
  const call = (role: string, scope: string | null) =>
    verifyAuth(null, null, true, log, env, "t1", "u1", null, role, scope, GW, null);

  it("rejects Gateway-forwarded OAuth with an empty scope", async () => {
    expect(await call("Member", "")).toBeNull();
    expect(await call("Admin", "   ")).toBeNull();
  });

  it("keeps forwarded OAuth scopes as granted", async () => {
    expect((await call("Member", "continuity:read"))?.scope).toBe("continuity:read");
  });

  it("session-forwarded calls (no scope header) stay scope-less", async () => {
    const auth = await call("Member", null);
    expect(auth?.scope).toBeUndefined();
  });

  it("host/internal Gateway actors receive the internal scope", async () => {
    expect((await call("internal", ""))?.scope).toBe("internal");
  });

  it("forged cf-worker without the private assertion is not trusted", async () => {
    const auth = await verifyAuth(null, null, true, log, env, "t1", "u1", null, "internal", null, "wrong", null);
    expect(auth).toBeNull();
  });
});
