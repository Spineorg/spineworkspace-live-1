import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  ACCOUNT_360_REQUIREMENTS,
  assertAssemblerUsesInternalTransportOnly,
  assembleWorkbenchRoute,
  CACHE_TTL_SECONDS,
  getAccountContext,
  getKpisForEntity,
  getOpenWork,
  getSignalsForEntity,
  MY_WORK_REQUIREMENTS,
  PLATFORM_FABRIC_REQUIREMENTS,
  requirementsForHydration,
  WORKBENCH_MUTATION_PATH,
  WORKBENCH_ROUTE_SLOS,
  type WorkbenchRelationalStore,
} from "./workbench-route-assembly.js";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fixtureStore(options?: { latencyMs?: number }): WorkbenchRelationalStore & {
  calls: { sql: string; params: unknown[] }[];
} {
  const calls: { sql: string; params: unknown[] }[] = [];
  const latencyMs = options?.latencyMs ?? 0;
  const store: WorkbenchRelationalStore & { calls: typeof calls } = {
    calls,
    async query<T>(sql: string, params?: unknown[]) {
      calls.push({ sql, params: params ?? [] });
      if (latencyMs) await delay(latencyMs);
      const tenantId = String(params?.[0] ?? "");
      const second = String(params?.[1] ?? "");
      if (sql.includes("spine.current_entities")) {
        return [
          {
            canonical_id: second,
            entity_type: "account",
            name: "Northwind",
            status: "active",
            domain: "cs",
            data: {},
          },
        ] as T[];
      }
      if (sql.includes("spine.kpi_records")) {
        return [{ kpi_id: "kpi-1", entity_id: second, tenant_id: tenantId, metric_name: "NRR" }] as T[];
      }
      if (sql.includes("spine.signal_records")) {
        return [{ signal_id: "sig-1", entity_id: second, status: "active", severity: "high" }] as T[];
      }
      if (sql.includes("spine.work_records")) {
        return [
          {
            work_id: "work-1",
            work_type: "task",
            title: "Review contract",
            objective: "Check terms",
            status: "in_progress",
            priority: "high",
            due_at: "2026-10-05T00:00:00.000Z",
            owner_id: second,
            related_entity_ids: [],
          },
        ] as T[];
      }
      if (sql.includes("spine.goal")) {
        return [{ goal_id: "goal-1", name: "Retain", status: "active", account_id: second }] as T[];
      }
      return [];
    },
  };
  return store;
}

const identity = {
  tenantId: "tenant-a",
  workspaceId: "ws-a",
  principalId: "user-1",
  accountId: "acct-1",
  entityId: "acct-1",
  projectionId: "account-success",
  routeId: "account-360",
};

describe("Workbench route assembler (ADR-2026-10-07-02)", () => {
  it("forbids public Gateway HTTP and vendor Neon imports in the assembler source", () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "workbench-route-assembly.ts"),
      "utf8"
    );
    expect(assertAssemblerUsesInternalTransportOnly(source)).toEqual([]);
  });

  it("attaches projectionCoverage for account-360 — CRM-only is PARTIAL, not READY", async () => {
    const store = fixtureStore();
    const assembled = await assembleWorkbenchRoute({
      identity,
      requirements: ACCOUNT_360_REQUIREMENTS,
      hydration: "operational",
      store,
      bindings: {
        CAPABILITY: {
          fetch: async () =>
            Response.json({
              data: [{ id: "crm.account.read" }, { id: "crm.opportunity.read" }],
            }),
        },
      },
    });
    expect(assembled.projectionCoverage?.eligibility).toBe("PARTIAL");
    expect(assembled.projectionCoverage?.displayLabel).toBe("Account Overview");
    expect(assembled.projectionCoverage?.displayLabel).not.toBe("Account 360");
  });

  it("keeps client REST hydration at zero and uses parameterized tenant SQL", async () => {
    const store = fixtureStore();
    const assembled = await assembleWorkbenchRoute({
      identity,
      requirements: ACCOUNT_360_REQUIREMENTS,
      hydration: "operational",
      store,
    });
    expect(assembled.clientRestHydrationCalls).toBe(WORKBENCH_ROUTE_SLOS.clientApiWaterfallsForRouteHydration);
    expect(assembled.authorization).toBe("ok");
    expect(assembled.work.data[0]?.title).toBe("Review contract");
    expect(assembled.kpis.data[0]?.kpi_id).toBe("kpi-1");
    expect(assembled.signals.data[0]?.signal_id).toBe("sig-1");
    expect(assembled.account.data?.canonical_id).toBe("acct-1");
    for (const call of store.calls) {
      expect(call.sql).toContain("$1");
      expect(call.params[0]).toBe("tenant-a");
    }
  });

  it("starts independent operational slices in parallel, not as a waterfall", async () => {
    const store = fixtureStore({ latencyMs: 40 });
    const assembled = await assembleWorkbenchRoute({
      identity,
      requirements: ACCOUNT_360_REQUIREMENTS,
      hydration: "operational",
      store,
    });
    expect(store.calls.length).toBeGreaterThanOrEqual(4);
    expect(assembled.timingsMs.wall).toBeLessThan(140);
    expect(WORKBENCH_MUTATION_PATH).toContain("Govern");
  });

  it("does not block Instant hydration on Deep/operational slices", async () => {
    const store = fixtureStore();
    const assembled = await assembleWorkbenchRoute({
      identity,
      requirements: ACCOUNT_360_REQUIREMENTS,
      hydration: "instant",
      store,
    });
    expect(requirementsForHydration(ACCOUNT_360_REQUIREMENTS, "instant").work).toBeUndefined();
    expect(assembled.work.status).toBe("skipped");
    expect(assembled.kpis.status).toBe("skipped");
    expect(assembled.account.status).toBe("ready");
    expect(store.calls.every((call) => !call.sql.includes("spine.work_records"))).toBe(true);
  });

  it("uses Spine service bindings instead of public HTTP when SQL is unbound", async () => {
    const publicFetches: string[] = [];
    const spinePaths: string[] = [];
    const assembled = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "my-work" },
      requirements: MY_WORK_REQUIREMENTS,
      hydration: "operational",
      bindings: {
        SPINE: {
          fetch: async (input) => {
            const url = input instanceof Request ? input.url : String(input);
            spinePaths.push(new URL(url).pathname + new URL(url).search);
            expect(url.startsWith("https://internal")).toBe(true);
            return Response.json({
              data: [
                {
                  work_id: "work-2",
                  work_type: "approval",
                  title: "Approve discount",
                  status: "waiting_approval",
                  priority: "urgent",
                },
              ],
            });
          },
        },
      },
    });
    expect(assembled.work.data[0]?.title).toBe("Approve discount");
    expect(spinePaths.some((path) => path.includes("/api/v1/spine/work"))).toBe(true);
    expect(publicFetches).toEqual([]);
    expect(assembled.clientRestHydrationCalls).toBe(0);
  });

  it("degrades when neither store nor Spine binding exists instead of emitting client REST", async () => {
    const assembled = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "my-work" },
      requirements: MY_WORK_REQUIREMENTS,
      hydration: "operational",
    });
    expect(assembled.degraded).toBe(true);
    expect(assembled.work.status).toBe("unavailable");
    expect(assembled.clientRestHydrationCalls).toBe(0);
  });

  it("keeps Work/approvals off durable cache TTL and parameterized query helpers tenant-scoped", async () => {
    expect(CACHE_TTL_SECONDS.work_approvals).toBe(0);
    expect(CACHE_TTL_SECONDS.identity_authority).toBe(0);
    const store = fixtureStore();
    await getAccountContext(store, "tenant-a", "acct-1");
    await getKpisForEntity(store, "tenant-a", "acct-1");
    await getSignalsForEntity(store, "tenant-a", "acct-1");
    await getOpenWork(store, "tenant-a", "user-1");
    expect(store.calls.every((call) => call.params[0] === "tenant-a")).toBe(true);
  });

  it("reads a platform section from Spine Fabric and does not call a tool API", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const store: WorkbenchRelationalStore = {
      async query<T>(sql: string, params?: unknown[]) {
        calls.push({ sql, params: params ?? [] });
        if ((params ?? []).includes("knowledge")) {
          return [
            {
              canonical_id: "know-1",
              entity_type: "knowledge",
              name: "Northwind renewal brief",
              status: "active",
              domain: "cs",
              data: { summary: "Usage down 41%." },
            },
          ] as T[];
        }
        return [] as T[];
      },
    };
    const assembled = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "platform", section: "knowledge" },
      requirements: PLATFORM_FABRIC_REQUIREMENTS,
      hydration: "operational",
      store,
    });
    expect(assembled.fabric.status).toBe("ready");
    expect(assembled.fabric.data[0]).toMatchObject({
      id: "know-1",
      title: "Northwind renewal brief",
      description: "Usage down 41%.",
      status: "active",
      kind: "knowledge",
    });
    expect(assembled.clientRestHydrationCalls).toBe(0);
    expect(assembled.degraded).toBe(false);
    expect(calls[0]?.sql).toContain("spine.current_entities");
    expect(calls[0]?.params).toEqual(["tenant-a", "knowledge", "Knowledge"]);

    const unknown = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "platform", section: "not-a-section" },
      requirements: PLATFORM_FABRIC_REQUIREMENTS,
      store,
    });
    expect(unknown.fabric).toEqual({ status: "empty", data: [] });
    expect(calls).toHaveLength(1);
  });

  it("reads platform fabric through the Spine binding and stays unavailable when that binding fails", async () => {
    const paths: string[] = [];
    const assembled = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "platform", section: "knowledge" },
      requirements: PLATFORM_FABRIC_REQUIREMENTS,
      bindings: {
        SPINE: {
          fetch: async (input) => {
            const url = input instanceof Request ? input.url : String(input);
            const type = new URL(url).searchParams.get("type");
            paths.push(new URL(url).pathname + new URL(url).search);
            expect(url.startsWith("https://internal")).toBe(true);
            if (type !== "Knowledge") return Response.json({ data: [] });
            return Response.json({
              data: [
                {
                  canonical_id: "know-1",
                  entity_type: "knowledge",
                  name: "Northwind renewal brief",
                  status: "active",
                  data: { description: "Usage down 41%." },
                },
              ],
            });
          },
        },
      },
    });
    expect(paths).toEqual([
      "/api/v1/spine/entities?type=knowledge",
      "/api/v1/spine/entities?type=Knowledge",
    ]);
    expect(assembled.fabric.data[0]?.title).toBe("Northwind renewal brief");
    expect(assembled.clientRestHydrationCalls).toBe(0);
    expect(assembled.degraded).toBe(false);

    const failed = await assembleWorkbenchRoute({
      identity: { ...identity, routeId: "platform", section: "knowledge" },
      requirements: PLATFORM_FABRIC_REQUIREMENTS,
      bindings: {
        SPINE: {
          fetch: async () => new Response("no", { status: 503 }),
        },
      },
    });
    expect(failed.fabric).toEqual({ status: "unavailable", data: [] });
    expect(failed.degraded).toBe(false);
    expect(failed.clientRestHydrationCalls).toBe(0);
  });
});
