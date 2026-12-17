import { describe, expect, it } from "vitest";
import { getInfraRegistriesSummary, getMcpControlPlaneRegistry } from "../src/inventory";

describe("Service Management MCP and infrastructure registries", () => {
  it("projects the canonical MCP server registry and 13 host plugins honestly as declared_only", () => {
    const mcp = getMcpControlPlaneRegistry();
    expect(mcp.version).toBe("spine-mcp-registry.v1");
    expect(mcp.observation).toBe("declared_only");
    expect(mcp.publicServerKey).toBe("spinenetworkMCP");
    expect(mcp.publicEndpoint).toBe("https://mcp.spineworkspace.com/mcp");
    expect(mcp.ratifiedPublicToolCount).toBe(29);
    expect(mcp.servers).toHaveLength(9);
    expect(mcp.hostPlugins).toHaveLength(13);
    expect(mcp.hostPlugins.every((plugin) => plugin.published === false)).toBe(true);
    expect(mcp.servers.filter((server) => server.publiclyExposed)).toHaveLength(2);
    expect(mcp.servers.filter((server) => !server.publiclyExposed)).toHaveLength(7);
  });

  it("summarizes Phase 0/1 registries across estate, MCP, plugins, connectors, skills, and agents", () => {
    const infra = getInfraRegistriesSummary();
    expect(infra.version).toBe("spine-infra-registries.v1");
    expect(infra.observation).toBe("declared_only");
    expect(infra.primaryRuntime).toBe("cloudflare");
    expect(infra.fortressDatabase).toBe("neon-postgres");
    expect(infra.estate.services).toBe(48);
    expect(infra.mcp.firstPartyServers).toBe(9);
    expect(infra.plugins.hostPlugins).toBe(13);
    expect(infra.connectors.governedConnectors).toBe(26);
    expect(infra.connectors.liveConnectionsObserved).toBe(0);
    expect(infra.connectors.rovoBound).toBe(false);
    expect(infra.skills.totalSkillsAcrossPlanes).toBe(25);
    expect(infra.skills.agentSkillBindings).toBe(39);
    expect(infra.agents.canonicalAgents).toBe(12);
    expect(infra.agents.externalRuntimeAgents).toBe(1);
    expect(infra.agents.selfApprovalBlocked).toBe(true);
  });
});
