import { describe, expect, it } from "vitest";

import { app } from "../src/index";
import {
  APPROVAL_SIGNING_SECRET,
  ConnectorStub,
  GovernStub,
  SERVICE_SECRET,
  buildAuthority,
  commandBody,
} from "./govern-stub";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface HermesEnv {
  GOVERN?: { fetch(request: Request): Promise<Response> };
  CONNECTOR?: { fetch(request: Request): Promise<Response> };
  MCP_POOL?: { fetch(request: Request): Promise<Response> };
  MCP_POOL_API_KEY?: string;
  PIPELINE?: { fetch(request: Request): Promise<Response> };
  EXECUTION_META?: unknown;
  SERVICE_SECRET?: string;
  APPROVAL_SIGNING_SECRET?: string;
}

function executionContext() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise.catch(() => undefined));
      },
      passThroughOnException: () => undefined,
      props: {},
    },
    settled: () => Promise.all(pending),
  };
}

async function post(body: unknown, env: HermesEnv) {
  const { ctx, settled } = executionContext();
  const res = await app.request(
    "/execute",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    env as never,
    ctx as never
  );
  const parsed = (await res.json()) as Record<string, any>;
  await settled();
  return { res, body: parsed };
}

class PoolStub {
  readonly invokes: Record<string, unknown>[] = [];

  constructor(
    private readonly response: {
      success: boolean;
      data?: Record<string, unknown>;
      error?: string;
      status?: number;
    } = { success: true, data: {} }
  ) {}

  fetch = async (request: Request): Promise<Response> => {
    const body = (await request.json()) as Record<string, unknown>;
    this.invokes.push({
      ...body,
      authorization: request.headers.get("authorization"),
    });
    return json(
      this.response.success
        ? { success: true, data: this.response.data ?? {} }
        : { success: false, error: this.response.error ?? "pool refused" },
      this.response.status ?? (this.response.success ? 200 : 502)
    );
  };
}

// The mcp_pool route is selected at PREPARE time: buildAuthority({route})
// registers a higher-version mcp_pool-routed tool so the fabric's
// deterministic preference resolves it — plan, decision and approval token
// are all bound to the Pool route from the start. Post-hoc rerouting is
// tamper-evident (planHash + decision + token binding) and must fail.

describe("governed route selection (plan-stamped)", () => {
  it("dispatches an mcp_pool-routed plan to the Pool and never to the Connector", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("sends");
    const pool = new PoolStub({ success: true, data: {} });
    const authority = await buildAuthority({ route: "mcp_pool" });
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), {
      GOVERN: govern,
      CONNECTOR: connector,
      MCP_POOL: pool,
      MCP_POOL_API_KEY: "pool-key-1",
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    });

    // The Pool WAS dispatched (route worked)…
    expect(pool.invokes).toHaveLength(1);
    expect(pool.invokes[0]?.capability).toBe("gmail.email.send.mcp@3");
    expect(pool.invokes[0]?.authorization).toBe("Bearer pool-key-1");
    expect((pool.invokes[0]?.context as Record<string, unknown> | undefined)?.executionPlanId).toBe(
      authority.plan.id
    );
    // …the Connector was untouched…
    expect(connector.dispatches).toHaveLength(0);
    // …and because the Pool returned success WITHOUT observed effects,
    // reconciliation refuses completion (ack ≠ done) — surfaced as 502.
    expect(res.status).toBe(502);
    expect(body.state).toBe("failed");
    expect(body.complete).toBe(false);
    expect(body.promotable).toBe(false);
    expect(body.reconciliation.state).toBe("reconciliation_failed");
  });

  it("fails closed with 503 when the plan routes mcp_pool but the Pool is unconfigured", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("sends");
    const authority = await buildAuthority({ route: "mcp_pool" });
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), {
      GOVERN: govern,
      CONNECTOR: connector,
      // MCP_POOL binding + key deliberately absent
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    });

    expect(res.status).toBe(503);
    expect(body.error).toBe("mcp_pool_route_unconfigured");
    expect(connector.dispatches).toHaveLength(0);
  });

  it("refuses to fall back to the Connector when the Pool denies a governed invocation", async () => {
    const govern = new GovernStub();
    const connector = new ConnectorStub("sends");
    const pool = new PoolStub({ success: false, error: "governance_denied", status: 403 });
    const authority = await buildAuthority({ route: "mcp_pool" });
    govern.add(authority);

    const { res, body } = await post(commandBody(authority.command), {
      GOVERN: govern,
      CONNECTOR: connector,
      MCP_POOL: pool,
      MCP_POOL_API_KEY: "pool-key-1",
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    });

    // The Pool's governance refusal is terminal: no connector fallback.
    expect(res.status).toBe(502);
    expect(body.state).toBe("failed");
    expect(body.error?.code ?? body.reconciliation?.state).toBeTruthy();
    expect(connector.dispatches).toHaveLength(0);
  });
});
