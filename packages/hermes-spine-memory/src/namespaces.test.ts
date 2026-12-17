/**
 * Namespace isolation across the three continuity domains (ADR-2026-08-31-02).
 *
 * The canonical invariant under test: shared business reality, separate
 * participant continuity, governed promotion. These tests assert the "separate
 * participant continuity" half — that no participant's memory can land in
 * another participant's namespace, by default or by omission.
 */

import { describe, expect, it } from "vitest";

import {
  buildDbName,
  buildNamespacePath,
  dbNameFromPath,
  parseNamespacePath,
  resolveNamespace,
  routeTwinMemory,
} from "./namespaces.js";
import { subjectIdForScope } from "./continuity-objects.js";
import type { MemoryScope } from "./types.js";

const USER = "user-abc-123";
const TENANT = "tenant-xyz-789";
const AGENT = "twin-abc-123";

describe("resolveNamespace", () => {
  it("addresses the human for personal scope", () => {
    const ns = resolveNamespace({ scope: "personal", userId: USER, tenantId: TENANT });
    expect(ns.subjectId).toBe(USER);
    expect(ns.path).toBe(`personal:user:${USER}`);
    expect(ns.dbName).toBe(`iw_mem_personal_${USER}`);
  });

  it("addresses the tenant for org scope", () => {
    const ns = resolveNamespace({ scope: "org", userId: USER, tenantId: TENANT });
    expect(ns.subjectId).toBe(TENANT);
    expect(ns.path).toBe(`org:tenant:${TENANT}`);
    expect(ns.dbName).toBe(`iw_mem_org_${TENANT}`);
  });

  it("addresses the AI participant for ai scope", () => {
    const ns = resolveNamespace({ scope: "ai", userId: USER, agentId: AGENT });
    expect(ns.subjectId).toBe(AGENT);
    expect(ns.path).toBe(`ai:agent:${AGENT}`);
    expect(ns.dbName).toBe(`iw_mem_ai_${AGENT}`);
  });

  it("gives each AI participant its own namespace rather than one shared AI pool", () => {
    const twin = resolveNamespace({ scope: "ai", userId: USER, agentId: "twin-1" });
    const agent = resolveNamespace({ scope: "ai", userId: USER, agentId: "spine-agent-triage" });
    expect(twin.dbName).not.toBe(agent.dbName);
  });

  it("keeps the three domains in physically distinct databases", () => {
    const dbs = new Set([
      resolveNamespace({ scope: "personal", userId: USER }).dbName,
      resolveNamespace({ scope: "org", userId: USER, tenantId: TENANT }).dbName,
      resolveNamespace({ scope: "ai", userId: USER, agentId: AGENT }).dbName,
    ]);
    expect(dbs.size).toBe(3);
  });

  it.each([
    ["org", { scope: "org" as MemoryScope, userId: USER }, /tenantId/],
    ["ai", { scope: "ai" as MemoryScope, userId: USER }, /agentId/],
  ])("refuses to resolve %s scope without its subject", (_label, input, message) => {
    expect(() => resolveNamespace(input)).toThrow(message);
  });
});

describe("namespace path round-trip", () => {
  // Regression: the previous parser treated the subject-type segment as part of
  // the subject id, so dbNameFromPath(path) and resolveNamespace().dbName
  // disagreed for personal scope — two databases for one namespace.
  it.each<[MemoryScope, { userId: string; tenantId?: string; agentId?: string }]>([
    ["personal", { userId: USER }],
    ["org", { userId: USER, tenantId: TENANT }],
    ["ai", { userId: USER, agentId: AGENT }],
  ])("%s: dbNameFromPath(path) matches resolveNamespace().dbName", (scope, subject) => {
    const ns = resolveNamespace({ scope, ...subject });
    expect(dbNameFromPath(ns.path)).toBe(ns.dbName);
  });

  it("recovers scope and subject from a path", () => {
    const parsed = parseNamespacePath(`ai:agent:${AGENT}`);
    expect(parsed).toEqual({ scope: "ai", subjectId: AGENT, path: `ai:agent:${AGENT}` });
  });

  it("preserves a subject id containing colons", () => {
    const subjectId = "agent:triage:v2";
    const path = buildNamespacePath("ai", subjectId);
    expect(parseNamespacePath(path).subjectId).toBe(subjectId);
    expect(dbNameFromPath(path)).toBe(buildDbName("ai", subjectId));
  });

  it.each([
    ["unknown scope", "shared:user:abc", /Invalid scope/],
    ["too few segments", "personal:abc", /expected/],
    ["empty subject id", "personal:user:", /empty subject id/],
    ["subject type not matching scope", `org:user:${TENANT}`, /addresses "tenant"/],
  ])("rejects %s", (_label, path, message) => {
    expect(() => parseNamespacePath(path)).toThrow(message);
  });
});

describe("routeTwinMemory", () => {
  it("routes Twin to its own continuity by default, not the human's namespace", () => {
    const { namespace } = routeTwinMemory({ userId: USER, tenantId: TENANT, agentId: AGENT });
    expect(namespace.scope).toBe("ai");
    expect(namespace.subjectId).toBe(AGENT);
  });

  it("honours an explicit scope request over the default", () => {
    const { namespace } = routeTwinMemory({
      requestedScope: "org",
      userId: USER,
      tenantId: TENANT,
      agentId: AGENT,
    });
    expect(namespace.scope).toBe("org");
  });

  it("falls back to org when no AI participant is known", () => {
    const { namespace } = routeTwinMemory({ userId: USER, tenantId: TENANT });
    expect(namespace.scope).toBe("org");
  });

  it("falls back to personal with neither agent nor tenant", () => {
    const { namespace } = routeTwinMemory({ userId: USER });
    expect(namespace.scope).toBe("personal");
  });

  it("reports a scope switch and the previous scope", () => {
    const result = routeTwinMemory({
      requestedScope: "ai",
      userId: USER,
      agentId: AGENT,
      currentScope: "personal",
    });
    expect(result.switched).toBe(true);
    expect(result.previousScope).toBe("personal");
  });

  it("does not report a switch when the scope is unchanged", () => {
    const result = routeTwinMemory({
      requestedScope: "personal",
      userId: USER,
      currentScope: "personal",
    });
    expect(result.switched).toBe(false);
    expect(result.previousScope).toBeUndefined();
  });

  it.each([
    ["org without tenantId", { requestedScope: "org" as MemoryScope, userId: USER }],
    ["ai without agentId", { requestedScope: "ai" as MemoryScope, userId: USER }],
  ])("refuses %s rather than silently routing elsewhere", (_label, input) => {
    expect(() => routeTwinMemory(input)).toThrow();
  });
});

describe("subjectIdForScope", () => {
  it("selects the subject that each scope addresses", () => {
    const all = { userId: USER, tenantId: TENANT, agentId: AGENT };
    expect(subjectIdForScope({ scope: "personal", ...all })).toBe(USER);
    expect(subjectIdForScope({ scope: "org", ...all })).toBe(TENANT);
    expect(subjectIdForScope({ scope: "ai", ...all })).toBe(AGENT);
  });

  it("throws rather than falling back to another participant's id", () => {
    // A fallback here would write AI continuity into the human's database.
    expect(() => subjectIdForScope({ scope: "ai", userId: USER, tenantId: TENANT })).toThrow(
      /agentId/
    );
  });
});

describe("buildDbName", () => {
  it("sanitises ids that are unsafe as database names", () => {
    expect(buildDbName("personal", "User@Example.COM")).toBe("iw_mem_personal_user_example_com");
  });
});
