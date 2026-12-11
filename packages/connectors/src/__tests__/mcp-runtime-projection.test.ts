import { describe, expect, it } from "vitest";
import { buildDevManifest, classifyMcpManifest, toClientConfig, toRuntimeManifest } from "../mcp-pool";

describe("MCP Pool runtime projection", () => {
  const manifest = buildDevManifest({ repoRoot: "/repo" });

  it("keeps the source manifest for migration and does not delete credential rows", () => {
    const raw = JSON.stringify(manifest);
    expect(raw).toContain("PIPEDRIVE_API_TOKEN");
    expect(raw).toContain("BRAVE_API_KEY");
    expect(raw).toContain("GRAFANA_SERVICE_ACCOUNT_TOKEN");
    expect(raw).toContain("FIRECRAWL_API_KEY");
    const plan = classifyMcpManifest(manifest);
    expect(plan.removed).toBe(false);
    expect(plan.items.some((item) => item.disposition === "delete" && item.path.endsWith("PIPEDRIVE_API_TOKEN"))).toBe(
      true
    );
    expect(plan.items.some((item) => item.disposition === "keep" && item.path.endsWith(".id"))).toBe(true);
    expect(plan.items.some((item) => item.disposition === "migrate" && item.path.endsWith(".transport.auth"))).toBe(
      true
    );
  });

  it("serves a runtime projection with no provider token fields", () => {
    const projected = toRuntimeManifest(manifest);
    const client = toClientConfig(manifest);
    const serialized = JSON.stringify({ projected, client });
    expect(projected.contract).toBe("mcp_runtime_binding.v1");
    expect(projected.connectionAuthority).toBe("connection_fabric");
    expect(projected.credentialFieldsStripped).toBeGreaterThan(0);
    expect(serialized).not.toMatch(
      /PIPEDRIVE_API_TOKEN|BRAVE_API_KEY|GRAFANA_SERVICE_ACCOUNT_TOKEN|FIRECRAWL_API_KEY|access_token|"auth":"oauth"/
    );
    const github = projected.servers.find((server) => server.id === "github");
    expect(github).toMatchObject({
      provider: "github",
      connectionBindingId: null,
      connectionBindingRequired: true,
      endpoint: "https://api.githubcopilot.com/mcp/",
    });
    const bridge = projected.servers.find((server) => server.id === "iw-mcp");
    expect(bridge?.connectionBindingRequired).toBe(false);
    expect(bridge?.provider).toBeNull();
  });
});
