import { describe, it, expect } from "vitest";
import { createKernelConnector, KernelConnector } from "./index";

describe("KernelConnector", () => {
  it("creates kernel connector for development profile", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    expect(kernel).toBeInstanceOf(KernelConnector);
  });

  it("creates kernel connector for customer-zero profile", () => {
    const kernel = createKernelConnector({
      tenant_id: "iw-customer-zero",
      project_id: "iw-cz",
      profile: "customer-zero",
    });
    expect(kernel).toBeInstanceOf(KernelConnector);
  });

  it("returns correct MCP config for development", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const mcpConfig = kernel.getMCPConfig();
    expect(mcpConfig.tenant_id).toBe("spineworkspace-dev");
    expect(mcpConfig.profile).toBe("development");
    expect(mcpConfig.pool.max_connections).toBe(10);
  });

  it("returns correct MCP config for customer-zero", () => {
    const kernel = createKernelConnector({
      tenant_id: "iw-customer-zero",
      project_id: "iw-cz",
      profile: "customer-zero",
    });
    const mcpConfig = kernel.getMCPConfig();
    expect(mcpConfig.tenant_id).toBe("iw-customer-zero");
    expect(mcpConfig.profile).toBe("customer-zero");
    expect(mcpConfig.pool.max_connections).toBe(50);
  });

  it("returns cloudflare bindings", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const bindings = kernel.getCloudflareBindings();
    expect(bindings).toBeDefined();
    expect(bindings?.D1?.CACHE_DB).toBe("spineworkspace-cache-dev");
  });

  it("returns neon config", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const neon = kernel.getNeonConfig();
    expect(neon).toBeDefined();
    expect(neon?.SSL_MODE).toBe("require");
  });

  it("returns agent memory config", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const memory = kernel.getAgentMemoryConfig();
    expect(memory).toBeDefined();
    expect(memory?.SCOPES).toContain("user");
  });

  it("returns gateway config", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const gateway = kernel.getGatewayConfig();
    expect(gateway).toBeDefined();
    expect(gateway?.GATEWAY_URL).toContain("dev");
  });

  it("returns spine config", () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const spine = kernel.getSpineConfig();
    expect(spine).toBeDefined();
    expect(spine?.CACHE_DB).toBe("spineworkspace-cache-dev");
  });

  it("discovers available resources", async () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const result = await kernel.discover({
      tenant_id: "spineworkspace-dev",
      user_id: "user-1",
      role: "user",
      tier: "pro",
      connected_sources: ["hubspot", "slack"],
      allowed_entity_types: ["account", "contact"],
    });
    expect(result.connectors.length).toBeGreaterThan(0);
    expect(result.agents.length).toBe(3);
    expect(result.tools.length).toBeGreaterThan(0);
  });

  it("resolves capabilities", async () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const capabilities = await kernel.resolveCapabilities("read account", {
      tenant_id: "spineworkspace-dev",
      user_id: "user-1",
      role: "user",
      tier: "pro",
      connected_sources: ["hubspot"],
      allowed_entity_types: ["account"],
    });
    expect(capabilities.length).toBeGreaterThan(0);
  });

  it("sends agent-to-agent message", async () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const message = await kernel.sendAgentMessage({
      from_agent: "triage",
      to_agent: "twin",
      message_type: "request",
      payload: { intent: "surface context" },
    });
    expect(message.id).toBeDefined();
    expect(message.from_agent).toBe("triage");
    expect(message.to_agent).toBe("twin");
  });

  it("records tool memory", async () => {
    const kernel = createKernelConnector({
      tenant_id: "spineworkspace-dev",
      project_id: "iw-dev",
      profile: "development",
    });
    const entry = await kernel.recordToolMemory(
      "get_my_continuity",
      "Get My Continuity",
      "continuity.read",
      { source: "mcp" },
      "user"
    );
    expect(entry.tool_id).toBe("get_my_continuity");
    expect(entry.memory_scope).toBe("user");
  });
});
