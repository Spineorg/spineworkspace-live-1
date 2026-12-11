import { describe, expect, it } from "vitest";
import {
  SPINE_PLATFORM_MCP_URL,
  VERIFIED_DYNAMIC_OAUTH_HOSTS,
  buildCustomerByoAgentRegistration,
  findVerifiedDynamicHostByClientId,
} from "./dynamic-hosts";

describe("dynamic OAuth hosts & BYO-agent contracts", () => {
  it("contains live verified Cursor and Grok dynamic OAuth client IDs", () => {
    expect(findVerifiedDynamicHostByClientId("dyn_dd75ff0599334a9a")?.id).toBe("cursor");
    expect(findVerifiedDynamicHostByClientId("dyn_c705c85aac084a4b")?.id).toBe("grok");
    expect(VERIFIED_DYNAMIC_OAUTH_HOSTS.length).toBeGreaterThanOrEqual(6);
  });

  it("validates self-serve customer BYO-agent registrations with Approval Gate defaults", () => {
    const spec = buildCustomerByoAgentRegistration({
      agentName: "Acme Renewal Copilot",
      runtimeKind: "mcp-http",
      endpointUrl: "https://agents.acme.example/mcp",
      authMode: "oauth2-pkce",
      scopes: ["mcp:read", "approvals:propose"],
    });

    expect(spec.requireApprovalGate).toBe(true);
    expect(spec.mcpServerUrl).toBe(SPINE_PLATFORM_MCP_URL);
  });
});
