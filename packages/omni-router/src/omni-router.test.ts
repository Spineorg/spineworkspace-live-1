import { describe, expect, it, beforeEach } from "vitest";
import {
  OmniRouter,
  createToolCall,
  createAgentIdentity,
  registerBuiltinConnectors,
  BaseConnectorExecutor,
} from "./index";
import type { ConnectorExecutionContext, ConnectorCredentials } from "./types";

class MockEchoExecutor extends BaseConnectorExecutor {
  protected provider = "custom";

  async execute(ctx: ConnectorExecutionContext) {
    return this.successResult(
      {
        echoedTool: ctx.call.tool,
        echoedArgs: ctx.call.args,
        timestamp: new Date().toISOString(),
      },
      "custom-echo",
      Date.now()
    );
  }
}

describe("OmniRouter Engine and Registry", () => {
  let router: OmniRouter;

  beforeEach(() => {
    router = new OmniRouter({ defaultMaxConcurrency: 10, defaultTimeoutMs: 5000 });
    registerBuiltinConnectors(router);
  });

  it("registers builtin connectors (Salesforce, GitHub, Slack)", () => {
    const connectors = router.listConnectors();
    expect(connectors.length).toBeGreaterThanOrEqual(3);

    const connectorIds = connectors.map((c) => c.id);
    expect(connectorIds).toContain("salesforce");
    expect(connectorIds).toContain("github");
    expect(connectorIds).toContain("slack");
  });

  it("finds connectors by provided tool name", () => {
    const sf = router.findConnectorByTool("salesforce.query");
    expect(sf).toBeDefined();
    expect(sf?.id).toBe("salesforce");

    const gh = router.findConnectorByTool("github.create_issue");
    expect(gh).toBeDefined();
    expect(gh?.id).toBe("github");

    const slack = router.findConnectorByTool("slack.post_message");
    expect(slack).toBeDefined();
    expect(slack?.id).toBe("slack");
  });

  it("allows registering and executing custom connector tools", async () => {
    router.registerConnector(
      {
        id: "custom-echo",
        provider: "custom",
        name: "Custom Echo Provider",
        version: "1.0.0",
        tools: ["echo.ping", "echo.pong"],
        healthy: true,
        maxConcurrency: 5,
        authConfig: { type: "none" },
      },
      new MockEchoExecutor()
    );

    const caller = createAgentIdentity("triage-bot", "user_123", {
      tenantId: "tenant_enterprise_01",
    });

    const call = createToolCall("echo.ping", { message: "hello omniroute" }, caller);
    const result = await router.execute(call);

    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
    const data = result.data as { echoedTool: string; echoedArgs: { message: string } };
    expect(data.echoedTool).toBe("echo.ping");
    expect(data.echoedArgs.message).toBe("hello omniroute");
  });

  it("handles tool execution failures cleanly when connector is missing", async () => {
    const caller = createAgentIdentity("triage-bot", "user_123");
    const call = createToolCall("unregistered.tool", { query: "test" }, caller);
    const result = await router.execute(call);

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain("No connector provides tool");
  });

  it("maintains execution telemetry and stats", () => {
    const stats = router.getStats();
    expect(stats).toBeDefined();
    expect(stats.totalCalls).toBeGreaterThanOrEqual(0);
  });

  it("refreshes invalid credentials before executing tool", async () => {
    let refreshCalled = false;
    let executedWithToken: string | undefined = "";

    class RefreshingExecutor extends BaseConnectorExecutor {
      protected provider = "auth_test";

      async validateCredentials(creds: ConnectorCredentials) {
        return creds.accessToken === "fresh_token";
      }

      async refreshCredentials(creds: ConnectorCredentials) {
        refreshCalled = true;
        return { ...creds, accessToken: "fresh_token" };
      }

      async execute(ctx: ConnectorExecutionContext) {
        executedWithToken = ctx.credentials.accessToken;
        return this.successResult({ ok: true }, "auth-refresh-connector", Date.now());
      }
    }

    router.registerConnector(
      {
        id: "auth-refresh-connector",
        provider: "auth_test",
        name: "Auth Refresh Test",
        version: "1.0.0",
        tools: ["auth.test_call"],
        healthy: true,
        authConfig: { type: "oauth" },
      },
      new RefreshingExecutor()
    );

    router.setCredentials("user_456", "auth-refresh-connector", {
      type: "oauth",
      accessToken: "stale_token",
    });

    const caller = createAgentIdentity("agent_1", "user_456");
    const call = createToolCall("auth.test_call", {}, caller);
    const result = await router.execute(call);

    expect(result.success).toBe(true);
    expect(refreshCalled).toBe(true);
    expect(executedWithToken).toBe("fresh_token");
  });

  it("enforces sliding window rate limits per user", async () => {
    router.registerConnector(
      {
        id: "rate-limited-connector",
        provider: "rate_limit_test",
        name: "Rate Limited Connector",
        version: "1.0.0",
        tools: ["rate.limited_call"],
        healthy: true,
        rateLimit: { requests: 2, windowMs: 60000 },
        authConfig: { type: "none" },
      },
      new MockEchoExecutor()
    );

    const caller = createAgentIdentity("agent_1", "user_rate_test");
    const call1 = createToolCall("rate.limited_call", { n: 1 }, caller);
    const call2 = createToolCall("rate.limited_call", { n: 2 }, caller);
    const call3 = createToolCall("rate.limited_call", { n: 3 }, caller);

    const res1 = await router.execute(call1);
    const res2 = await router.execute(call2);
    const res3 = await router.execute(call3);

    expect(res1.success).toBe(true);
    expect(res2.success).toBe(true);
    expect(res3.success).toBe(false);
    expect(res3.error?.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("isolates cache keys by tenant ID", async () => {
    let callCounter = 0;
    class CounterExecutor extends BaseConnectorExecutor {
      protected provider = "counter";
      async execute() {
        callCounter++;
        return this.successResult({ count: callCounter }, "counter-connector", Date.now());
      }
    }

    const cachingRouter = new OmniRouter({ enableCaching: true, cacheTtlMs: 10000 });
    cachingRouter.registerConnector(
      {
        id: "counter-connector",
        provider: "counter",
        name: "Counter Connector",
        version: "1.0.0",
        tools: ["counter.get"],
        healthy: true,
        authConfig: { type: "none" },
      },
      new CounterExecutor()
    );

    const callerTenantA = createAgentIdentity("agent", "user_1", { tenantId: "tenant_A" });
    const callerTenantB = createAgentIdentity("agent", "user_1", { tenantId: "tenant_B" });

    const resA1 = await cachingRouter.execute(createToolCall("counter.get", {}, callerTenantA));
    const resA2 = await cachingRouter.execute(createToolCall("counter.get", {}, callerTenantA));
    const resB1 = await cachingRouter.execute(createToolCall("counter.get", {}, callerTenantB));

    expect((resA1.data as { count: number }).count).toBe(1);
    expect((resA2.data as { count: number }).count).toBe(1); // Cached for Tenant A
    expect(resA2.meta.cached).toBe(true);
    expect((resB1.data as { count: number }).count).toBe(2); // Distinct cache entry for Tenant B
    expect(resB1.meta.cached).toBe(false);
  });
});
