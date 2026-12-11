import { describe, expect, it } from "vitest";
import {
  decideMcpToolCall,
  effectiveMcpTools,
  tenantMcpToolPolicySchema,
  type VerifiedMcpCaller,
} from "./mcp-effective-tools";

const HASH = "a".repeat(64);
const projection = (tenantId = "tenant-a", workspaceId = "ws-a", principalId = "user-1") => ({
  version: "mcp-pool-projection.v1",
  tenantId,
  workspaceId,
  principalId,
  generatedAt: "2026-11-17T00:00:00.000Z",
  entries: [
    {
      instanceId: "crm-mcp",
      grantId: "grant-1",
      authorizationState: "authorized",
      instanceState: "active",
      grantState: "active",
      discoveryState: "verified",
      tools: [
        { name: "accounts.search", schemaHash: HASH },
        { name: "accounts.update", schemaHash: HASH },
        { name: "accounts.delete", schemaHash: HASH },
      ],
      evidenceReferences: ["audit:1", "grant:1"],
    },
  ],
});
const pool = (state = "active", tenantId = "tenant-a") => ({
  version: "tenant-mcp-pool.v1",
  tenantId,
  state,
});
const claude = (overrides: Record<string, unknown> = {}) => ({
  kind: "oauth_client",
  hostId: "claude-client",
  tenantId: "tenant-a",
  active: true,
  scopes: ["mcp:tools", "openid"],
  ...overrides,
});
const policy = (
  tool: string,
  risk: string,
  approval: string,
  roles: string[],
  extra: Record<string, unknown> = {}
) => ({
  version: "tenant-mcp-tool-policy.v1",
  tenantId: "tenant-a",
  instanceId: "crm-mcp",
  tool,
  risk,
  approval,
  roles,
  hosts: null,
  state: "active",
  updatedBy: "admin-1",
  updatedAt: "2026-11-17T00:00:00.000Z",
  ...extra,
});
const POLICIES = [
  policy("accounts.search", "read", "none", ["owner", "admin", "member", "integrator", "viewer"]),
  policy("accounts.update", "write", "required", ["owner", "admin", "member"]),
  policy("accounts.delete", "destructive", "required", ["owner", "admin"]),
];
const caller = (overrides: Partial<VerifiedMcpCaller> = {}): VerifiedMcpCaller => ({
  tenantId: "tenant-a",
  workspaceId: "ws-a",
  principalId: "user-1",
  role: "member",
  permissions: ["mcp:tools:read", "mcp:tools:invoke"],
  hostId: "claude-client",
  ...overrides,
});
const names = (set: ReturnType<typeof effectiveMcpTools>) => set.tools.map((tool) => tool.tool);
const base = { pool: pool(), projection: projection(), host: claude(), policies: POLICIES };

describe("effective tool set", () => {
  it("is the intersection of pool, workspace, role, permissions, host and policy", () => {
    const set = effectiveMcpTools(base, caller());
    expect(names(set)).toEqual(["accounts.search", "accounts.update"]);
    expect(set.denied).toEqual([
      { instanceId: "crm-mcp", tool: "accounts.delete", reason: "role_not_permitted" },
    ]);
    expect(set.tools.find((tool) => tool.tool === "accounts.update")).toMatchObject({
      risk: "write",
      approvalRequired: true,
    });
  });

  it("never admits another tenant's pool, workspace or principal", () => {
    expect(
      effectiveMcpTools({ ...base, projection: projection("tenant-b") }, caller()).denied[0].reason
    ).toBe("tenant_mismatch");
    expect(
      effectiveMcpTools({ ...base, projection: projection("tenant-a", "ws-b") }, caller()).denied[0]
        .reason
    ).toBe("workspace_mismatch");
    expect(
      effectiveMcpTools({ ...base, projection: projection("tenant-a", "ws-a", "user-2") }, caller())
        .denied[0].reason
    ).toBe("principal_mismatch");
    expect(
      effectiveMcpTools({ ...base, pool: pool("active", "tenant-b") }, caller()).denied[0].reason
    ).toBe("pool_not_active");
  });

  it("admits nothing from a suspended pool or an invalid projection", () => {
    expect(effectiveMcpTools({ ...base, pool: pool("suspended") }, caller()).tools).toEqual([]);
    expect(
      effectiveMcpTools({ ...base, projection: { version: "x" } }, caller()).denied[0].reason
    ).toBe("projection_invalid");
  });

  it("requires an authorized host: this tenant's active OAuth client with the MCP scope, or a first-party host", () => {
    for (const host of [
      claude({ tenantId: "tenant-b" }),
      claude({ active: false }),
      claude({ scopes: ["openid"] }),
      claude({ hostId: "other-client" }),
    ]) {
      const set = effectiveMcpTools({ ...base, host }, caller());
      expect(set.tools).toEqual([]);
      expect(set.denied[0].reason).toBe("host_not_authorized");
    }
    const workbench = effectiveMcpTools(
      { ...base, host: { kind: "first_party", hostId: "workbench" } },
      caller({ hostId: "workbench" })
    );
    expect(names(workbench)).toEqual(["accounts.search", "accounts.update"]);
  });

  it("limits viewers to read tools and requires the matching One Access permission", () => {
    expect(names(effectiveMcpTools(base, caller({ role: "viewer" })))).toEqual(["accounts.search"]);
    const readOnly = effectiveMcpTools(base, caller({ permissions: ["mcp:tools:read"] }));
    expect(names(readOnly)).toEqual(["accounts.search"]);
    expect(readOnly.denied.map((item) => item.reason)).toContain("permission_missing");
    expect(names(effectiveMcpTools(base, caller({ permissions: [] })))).toEqual([]);
  });

  it("treats a tool without a tenant policy as a write that needs approval", () => {
    const set = effectiveMcpTools({ ...base, policies: [] }, caller());
    expect(
      set.tools.every(
        (tool) => tool.risk === "write" && tool.approvalRequired && tool.policy === "default"
      )
    ).toBe(true);
    expect(names(effectiveMcpTools({ ...base, policies: [] }, caller({ role: "viewer" })))).toEqual(
      []
    );
  });

  it("ignores another tenant's policies and honours blocked tools and host limits", () => {
    const foreign = {
      ...policy("accounts.delete", "read", "none", ["viewer"]),
      tenantId: "tenant-b",
    };
    expect(
      names(
        effectiveMcpTools({ ...base, policies: [...POLICIES, foreign] }, caller({ role: "viewer" }))
      )
    ).toEqual(["accounts.search"]);
    const blocked = [policy("accounts.search", "read", "none", ["member"], { state: "blocked" })];
    expect(effectiveMcpTools({ ...base, policies: blocked }, caller()).denied[0]).toMatchObject({
      tool: "accounts.search",
      reason: "policy_blocked",
    });
    const workbenchOnly = [
      policy("accounts.search", "read", "none", ["member"], { hosts: ["workbench"] }),
    ];
    expect(effectiveMcpTools({ ...base, policies: workbenchOnly }, caller()).denied[0].reason).toBe(
      "host_not_permitted_for_tool"
    );
  });

  it("refuses unsafe policies", () => {
    expect(
      tenantMcpToolPolicySchema.safeParse(policy("x", "destructive", "none", ["owner"])).success
    ).toBe(false);
    expect(
      tenantMcpToolPolicySchema.safeParse(policy("x", "write", "required", ["viewer"])).success
    ).toBe(false);
  });
});

describe("tool call decision", () => {
  const set = effectiveMcpTools(base, caller({ role: "owner" }));

  it("executes reads and asks for approval on writes", () => {
    expect(
      decideMcpToolCall(set, { instanceId: "crm-mcp", tool: "accounts.search" }).decision
    ).toBe("execute");
    expect(
      decideMcpToolCall(set, { instanceId: "crm-mcp", tool: "accounts.update" }).decision
    ).toBe("approval_required");
    expect(
      decideMcpToolCall(set, {
        instanceId: "crm-mcp",
        tool: "accounts.delete",
        approvalReference: "  ",
      }).decision
    ).toBe("approval_required");
  });

  it("never trusts an offered approval reference without Governance", () => {
    expect(
      decideMcpToolCall(set, {
        instanceId: "crm-mcp",
        tool: "accounts.delete",
        approvalReference: "prop_123",
      })
    ).toMatchObject({
      decision: "verify_approval",
      approvalReference: "prop_123",
    });
  });

  it("denies tools outside the effective set, whatever the host asks for", () => {
    const member = effectiveMcpTools(base, caller());
    expect(
      decideMcpToolCall(member, {
        instanceId: "crm-mcp",
        tool: "accounts.delete",
        approvalReference: "prop_1",
      })
    ).toEqual({
      decision: "deny",
      reason: "tool_not_in_effective_set",
    });
    expect(
      decideMcpToolCall(member, { instanceId: "other", tool: "accounts.search" }).decision
    ).toBe("deny");
  });
});
