import { beforeAll, describe, expect, it, vi } from "vitest";
import gateway from "./index";
import {
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  createGatewayTestCtx,
  createGovernedWorkbenchDb,
  mintGovernedGatewayJwt,
} from "./test/governed-workbench-harness";

let token: string;
beforeAll(async () => {
  token = await mintGovernedGatewayJwt();
});

function request(authorized = true) {
  return new Request("https://app.spineworkspace.com/api/v1/workbench/capabilities/resolve", {
    method: "POST",
    headers: authorized ? { Authorization: `Bearer ${token}` } : {},
  });
}

function fixture(options: { noMembership?: boolean; revokedConnection?: boolean } = {}) {
  const { db } = createGovernedWorkbenchDb(options.noMembership ? { seedMemberships: [] } : {});
  if (options.revokedConnection) {
    const prepare = db.prepare;
    db.prepare = vi.fn((sql: string) => {
      const prepared = prepare(sql);
      if (!sql.includes("FROM tenant_integrations")) return prepared;
      return {
        bind: (...values: unknown[]) => {
          const bound = prepared.bind(...values);
          return {
            ...bound,
            all: vi.fn(async () => {
              const result = await bound.all();
              return {
                ...result,
                results: result.results.map((row) => ({ ...row, status: "revoked" })),
              };
            }),
          };
        },
      };
    }) as typeof db.prepare;
  }
  const chain = buildGovernedChainServices();
  const env = buildGovernedGatewayEnv(db, chain.govern, chain.hermes, {
    delete: vi.fn(async () => {}),
  });
  return { env, chain };
}

describe("Capability discovery uses each capability's admitted execution runtime", () => {
  it("discovers a governed action without a Nango key and does not execute it", async () => {
    const { env, chain } = fixture();
    expect("NANGO_SECRET_KEY" in env).toBe(false);
    const response = await gateway.fetch(request(), env as never, createGatewayTestCtx());
    const body = (await response.json()) as { capabilities: { id: string }[] };
    expect(response.status).toBe(200);
    expect(body.capabilities.map((value) => value.id)).toEqual(["salesforce.account.update"]);
    expect(chain.provider.dispatches).toHaveLength(0);
    expect(JSON.stringify(body)).not.toMatch(/connectionId|service-secret|endpoint/);
  });

  it.each(["SERVICE_SECRET", "GOVERN", "HERMES"] as const)(
    "does not expose actions when %s is unavailable and no alternate runtime exists",
    async (binding) => {
      const { env, chain } = fixture();
      const response = await gateway.fetch(
        request(),
        { ...env, [binding]: undefined } as never,
        createGatewayTestCtx()
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ capabilities: [] });
      expect(chain.provider.dispatches).toHaveLength(0);
    }
  );

  it("does not expose a revoked provider just because the governed runtime is configured", async () => {
    const { env } = fixture({ revokedConnection: true });
    const response = await gateway.fetch(request(), env as never, createGatewayTestCtx());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ capabilities: [] });
  });

  it("denies a signed identity without current tenant membership", async () => {
    const { env } = fixture({ noMembership: true });
    const response = await gateway.fetch(request(), env as never, createGatewayTestCtx());
    expect(response.status).toBe(403);
    expect(await response.json()).not.toHaveProperty("capabilities");
  });

  it("requires authentication before discovering governed actions", async () => {
    const { env } = fixture();
    const response = await gateway.fetch(request(false), env as never, createGatewayTestCtx());
    expect(response.status).toBe(401);
    expect(await response.json()).not.toHaveProperty("capabilities");
  });
});
