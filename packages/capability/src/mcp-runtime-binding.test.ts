import { describe, expect, it } from "vitest";

import type { ConnectionBinding } from "./contracts";
import {
  CONNECTION_FABRIC_AUTHORITY,
  MCP_POOL_DOES_NOT_OWN,
  classifyMcpConnectionRecord,
  evaluateMcpCapabilityAvailability,
  findForbiddenRuntimeFields,
  parseMcpRuntimeBinding,
  planMcpConnectionMigration,
  resolveMcpProviderCapability,
  selectConnectionSource,
} from "./mcp-runtime-binding";

const NOW = new Date("2026-11-13T00:00:00.000Z");

const hostBinding: ConnectionBinding = Object.freeze({
  id: "cnb_github_host",
  tenantId: "ten_acme",
  workspaceId: "wsp_revenue",
  host: "cursor",
  provider: "github",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: Object.freeze(["repo"]),
  discoveredAt: "2026-11-13T00:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: Object.freeze(["pol_github_read"]),
});

const directBinding: ConnectionBinding = Object.freeze({
  ...hostBinding,
  id: "cnb_github_direct",
  host: "spineworkspace-direct",
});

const githubRuntime = parseMcpRuntimeBinding({
  serverId: "github",
  endpoint: "https://api.githubcopilot.com/mcp/",
  transport: "http",
  protocolVersion: "unspecified",
  health: "unknown",
  provider: "github",
  connectionBindingId: hostBinding.id,
  tools: [{ name: "list_repos", capabilityId: "scm.repo.read" }],
  capabilities: ["scm.repo.read"],
});

function githubInput(overrides: Partial<Parameters<typeof resolveMcpProviderCapability>[0]> = {}) {
  if (!githubRuntime.ok) throw new Error(githubRuntime.reason);
  return {
    toolName: "list_repos",
    runtime: githubRuntime.binding,
    hostBinding,
    workspaceId: hostBinding.workspaceId,
    tenantId: hostBinding.tenantId,
    principalAllowed: true,
    policyAllowed: true,
    now: NOW,
    ...overrides,
  };
}

describe("mcp runtime binding contract", () => {
  it("freezes connection authority outside MCP Pool", () => {
    expect(CONNECTION_FABRIC_AUTHORITY).toContain("connection_binding");
    expect(MCP_POOL_DOES_NOT_OWN).toEqual([
      "provider_oauth",
      "provider_credentials",
      "duplicate_saas_connection",
      "business_authority",
      "governance_bypass",
    ]);
  });

  it("accepts a provider runtime only when it references a ConnectionBinding", () => {
    expect(githubRuntime.ok).toBe(true);
    if (!githubRuntime.ok) return;
    expect(githubRuntime.binding.connectionBindingId).toBe("cnb_github_host");
    expect(Object.keys(githubRuntime.binding)).not.toContain("access_token");
  });

  it("rejects provider token fields and credential templates", () => {
    const rejected = parseMcpRuntimeBinding({
      serverId: "github",
      endpoint: "https://mcp.example/${GITHUB_API_TOKEN}/mcp",
      transport: "http",
      protocolVersion: "unspecified",
      health: "unknown",
      provider: "github",
      connectionBindingId: "cnb_github_host",
      access_token: "should-not-be-here",
      tools: [],
      capabilities: [],
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.reason).toContain("provider_credential_field");
    expect(findForbiddenRuntimeFields({ env: { BRAVE_API_KEY: "${BRAVE_API_KEY}" } })).toEqual([
      "env.BRAVE_API_KEY",
    ]);
  });

  it("rejects a named provider with no binding reference", () => {
    const rejected = parseMcpRuntimeBinding({
      serverId: "hubspot",
      endpoint: "https://mcp.hubspot.com",
      transport: "http",
      protocolVersion: "unspecified",
      health: "unknown",
      provider: "hubspot",
      connectionBindingId: null,
      tools: [],
      capabilities: [],
    });
    expect(rejected).toEqual({ ok: false, reason: "provider_requires_connection_binding" });
  });
});

describe("GitHub host binding joins MCP runtime availability", () => {
  it("discovers the host binding, exposes the tool, and drops it when the host binding is revoked", () => {
    const available = resolveMcpProviderCapability(githubInput());
    expect(available).toEqual({
      available: true,
      connectionBindingId: "cnb_github_host",
      capabilityId: "scm.repo.read",
      serverId: "github",
    });

    const revoked = resolveMcpProviderCapability(
      githubInput({
        hostBinding: { ...hostBinding, authorizationStatus: "revoked" },
        directBinding,
      })
    );
    expect(revoked).toEqual({ available: false, reason: "binding_revoked" });
  });

  it("does not fall through to a direct connection while a host binding exists", () => {
    const choice = selectConnectionSource({
      hostBinding: { ...hostBinding, authorizationStatus: "revoked" },
      directBinding,
      now: NOW,
    });
    expect(choice.origin).toBe("none");
    if (choice.origin !== "none") return;
    expect(choice.reason).toBe("host_authorization_terminal");
  });

  it("uses a direct binding only when no host binding exists", () => {
    if (!githubRuntime.ok) throw new Error(githubRuntime.reason);
    const directRuntime = {
      ...githubRuntime.binding,
      connectionBindingId: directBinding.id,
    };
    const available = resolveMcpProviderCapability(
      githubInput({ runtime: directRuntime, hostBinding: undefined, directBinding })
    );
    expect(available).toMatchObject({ available: true, connectionBindingId: directBinding.id });
  });

  it("requires the workspace, the principal, and policy as well as the binding", () => {
    expect(resolveMcpProviderCapability(githubInput({ workspaceId: "wsp_other" }))).toEqual({
      available: false,
      reason: "workspace_denied",
    });
    expect(resolveMcpProviderCapability(githubInput({ principalAllowed: false }))).toEqual({
      available: false,
      reason: "principal_denied",
    });
    expect(resolveMcpProviderCapability(githubInput({ policyAllowed: false }))).toEqual({
      available: false,
      reason: "policy_denied",
    });
  });

  it("does not treat a mismatched runtime reference as the host binding", () => {
    if (!githubRuntime.ok) throw new Error(githubRuntime.reason);
    const pointedAtDirect = { ...githubRuntime.binding, connectionBindingId: directBinding.id };
    expect(resolveMcpProviderCapability(githubInput({ runtime: pointedAtDirect, directBinding }))).toEqual({
      available: false,
      reason: "binding_mismatch",
    });
  });

  it("evaluates a missing tool before the binding", () => {
    expect(evaluateMcpCapabilityAvailability({ ...githubInput(), toolName: "delete_repo", binding: hostBinding })).toEqual({
      available: false,
      reason: "tool_missing",
    });
  });
});

describe("legacy MCP connection classification", () => {
  const legacy = {
    connector_id: "cz-hubspot",
    provider: "hubspot",
    status: "active",
    auth_type: "oauth",
    scopes: ["crm.read", "crm.write"],
    config: { mode: "production", access_token: "do-not-keep" },
    health: "healthy",
  };

  it("keeps runtime metadata, migrates provider auth, and marks credentials for deletion without removing them", () => {
    const plan = planMcpConnectionMigration(legacy);
    const byPath = new Map(plan.classifications.map((item) => [item.path, item.disposition]));
    expect(byPath.get("connector_id")).toBe("keep");
    expect(byPath.get("status")).toBe("keep");
    expect(byPath.get("health")).toBe("keep");
    expect(byPath.get("provider")).toBe("migrate");
    expect(byPath.get("auth_type")).toBe("migrate");
    expect(byPath.get("scopes")).toBe("migrate");
    expect(byPath.get("config")).toBe("migrate");
    expect(byPath.get("config.access_token")).toBe("delete");
    expect(plan.deleteCandidates).toContain("config.access_token");
    expect(plan.removed).toBe(false);
    expect(plan.runtime).toBeNull();
    expect(plan.rejection).toBe("provider_requires_connection_binding");
    expect(JSON.stringify(plan.runtime)).not.toContain("do-not-keep");
  });

  it("projects a migrated reference once a ConnectionBinding id exists", () => {
    const plan = planMcpConnectionMigration({
      ...legacy,
      config: { mode: "production" },
      connection_binding_id: "cnb_migrate_cz_hubspot",
      endpoint: "https://mcp.hubspot.com",
      tools: [{ name: "crm_read", capabilityId: "crm.account.read" }],
      capabilities: ["crm.account.read"],
    });
    expect(plan.runtime).toMatchObject({
      serverId: "cz-hubspot",
      provider: "hubspot",
      connectionBindingId: "cnb_migrate_cz_hubspot",
      endpoint: "https://mcp.hubspot.com",
    });
    expect(JSON.stringify(plan.runtime)).not.toMatch(/access_token|oauth/);
    expect(classifyMcpConnectionRecord(legacy).some((item) => item.disposition === "delete")).toBe(true);
  });
});
