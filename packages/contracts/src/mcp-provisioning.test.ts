import { describe, expect, it } from "vitest";
import {
  mcpDiscoveryEvidenceSchema,
  mcpProvisioningTestPlanSchema,
  mcpProvisioningReadModelSchema,
  mcpRegistryEntrySchema,
  mcpServerInstanceSchema,
  mcpWorkspaceGrantSchema,
  projectAuthorizedMcpPoolEntry,
  selectMcpProvisioningTest,
} from "./mcp-provisioning";

const now = "2026-11-14T23:30:00.000Z";
const registry = (serverKey: string) =>
  mcpRegistryEntrySchema.parse({
    version: "mcp-registry-entry.v1",
    resourceId: `mcp:${serverKey}`,
    serverKey,
    publisherId: "publisher:fixture",
    publisherName: "Fixture Publisher",
    serverName: `${serverKey} MCP`,
    releaseVersion: "1.0.0",
    protocolVersions: ["2025-06-18"],
    transports: ["streamable_http"],
    canonicalEndpoint: `https://${serverKey}.example.com/mcp`,
    capabilityManifestRef: `manifest:${serverKey}:1`,
    declaredCapabilities: ["tools"],
    trust: "verified_publisher",
    provenanceRef: `provenance:${serverKey}`,
    supportedBindingSubjects: ["organization", "user"],
    registrationStatus: "published",
    registeredAt: now,
    updatedAt: now,
  });
const instance = mcpServerInstanceSchema.parse({
  version: "mcp-server-instance.v1",
  instanceId: "instance-a",
  registryResourceId: "mcp:server-a",
  owner: {
    scope: "organization",
    targetId: "organization-a",
    tenantId: "tenant-a",
    principalId: "admin-a",
  },
  transport: "streamable_http",
  endpoint: "https://server-a.example.com/mcp",
  configurationRef: "configuration:instance-a",
  credentialReference: "vault:mcp/instance-a",
  authorizationState: "authorized",
  lifecycleState: "active",
  instanceVersion: 1,
  auditReference: "audit:instance-a",
  updatedAt: now,
});
const grant = mcpWorkspaceGrantSchema.parse({
  version: "mcp-workspace-grant.v1",
  grantId: "grant-a",
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  instanceId: "instance-a",
  state: "active",
  allowedTools: ["account.read"],
  policyReference: "policy:mcp-read",
  grantVersion: 1,
  approvedBy: "admin-a",
  evidenceReference: "evidence:grant-a",
  updatedAt: now,
});
const discovery = mcpDiscoveryEvidenceSchema.parse({
  version: "mcp-discovery-evidence.v1",
  instanceId: "instance-a",
  protocolVersion: "2025-06-18",
  tools: [
    { name: "account.read", schemaHash: "a".repeat(64) },
    { name: "account.write", schemaHash: "b".repeat(64) },
  ],
  resources: [],
  prompts: [],
  snapshotHash: "c".repeat(64),
  state: "verified",
  source: "gateway:mcp-discovery:instance-a",
  observedAt: now,
  reason: null,
});

describe("MCP provisioning contracts", () => {
  it("keeps registration separate from scoped instances and credentials", () => {
    const entry = registry("server-a");
    expect(entry.supportedBindingSubjects).toEqual(["organization", "user"]);
    expect(entry).not.toHaveProperty("owner");
    expect(entry).not.toHaveProperty("credentialReference");
  });

  it.each(["organization", "user"] as const)("supports one %s-owned server instance", (scope) => {
    expect(
      mcpServerInstanceSchema.parse({
        ...instance,
        owner: {
          scope,
          targetId: `${scope}-a`,
          tenantId: "tenant-a",
          principalId: "admin-a",
        },
      }).owner.scope
    ).toBe(scope);
  });

  it("keeps workspace access as a grant over an instance", () => {
    expect(grant.instanceId).toBe(instance.instanceId);
    expect(grant).not.toHaveProperty("endpoint");
    expect(grant).not.toHaveProperty("credentialReference");
  });

  it("keeps a non-authorized instance out of an otherwise reviewed Pool projection", () => {
    expect(
      mcpProvisioningReadModelSchema.parse({
        version: "mcp-provisioning-read-model.v1",
        instance: {
          ...instance,
          authorizationState: "pending",
          lifecycleState: "testing",
        },
        workspaceGrant: grant,
        discovery,
        poolEntry: null,
        executionStatus: "blocked_instance_authorization",
      }).poolEntry
    ).toBeNull();
  });

  it("admits only explicitly allowed verified tools to the logical pool", () => {
    expect(
      projectAuthorizedMcpPoolEntry(instance, grant, discovery, {
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
      })
    ).toMatchObject({
      instanceId: "instance-a",
      grantId: "grant-a",
      tools: [{ name: "account.read" }],
    });
  });

  it("admits a platform-owned instance only through the tenant's explicit workspace grant", () => {
    const platformInstance = mcpServerInstanceSchema.parse({
      ...instance,
      owner: {
        scope: "platform",
        targetId: "spine-platform",
        tenantId: null,
        principalId: "platform-operator",
      },
    });
    expect(
      projectAuthorizedMcpPoolEntry(platformInstance, grant, discovery, {
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
      })
    ).toMatchObject({
      instanceId: "instance-a",
      grantId: "grant-a",
      tools: [{ name: "account.read" }],
    });
    expect(
      projectAuthorizedMcpPoolEntry(platformInstance, grant, discovery, {
        tenantId: "tenant-b",
        workspaceId: "workspace-a",
      })
    ).toBeNull();
  });

  it.each([
    [{ ...instance, authorizationState: "expired" }, grant, discovery],
    [instance, { ...grant, state: "revoked" }, discovery],
    [instance, grant, { ...discovery, state: "stale" }],
  ])("does not admit unauthorized, revoked or stale evidence to the pool", (i, g, d) => {
    expect(
      projectAuthorizedMcpPoolEntry(i, g, d, {
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
      })
    ).toBeNull();
  });

  it("fails closed across tenant and workspace boundaries", () => {
    expect(
      projectAuthorizedMcpPoolEntry(instance, grant, discovery, {
        tenantId: "tenant-b",
        workspaceId: "workspace-a",
      })
    ).toBeNull();
    expect(
      projectAuthorizedMcpPoolEntry(instance, grant, discovery, {
        tenantId: "tenant-a",
        workspaceId: "workspace-b",
      })
    ).toBeNull();
  });

  it.each(["user", "organization"] as const)(
    "selects a replayable seeded %s test without changing registry inventory",
    (subject) => {
      const entries = [registry("server-a"), registry("server-b")];
      const input = {
        seed: `phase-03:${subject}:17`,
        subject,
        subjectId: `${subject}-a`,
        depth: "protocol_discovery" as const,
        stateChangingApprovalReference: null,
      };
      expect(selectMcpProvisioningTest(entries, input)).toEqual(
        selectMcpProvisioningTest(entries, input)
      );
      expect(entries).toHaveLength(2);
    }
  );

  it("requires explicit approval for a state-changing MCP test", () => {
    expect(
      mcpProvisioningTestPlanSchema.safeParse({
        version: "mcp-provisioning-test.v1",
        seed: "phase-03:action:17",
        subject: "organization",
        subjectId: "organization-a",
        registryResourceId: "mcp:server-a",
        depth: "governed_action",
        stateChangingApprovalReference: null,
      }).success
    ).toBe(false);
  });

  it("rejects raw credential fields and unsafe endpoints", () => {
    expect(
      mcpServerInstanceSchema.safeParse({
        ...instance,
        token: "do-not-store",
      }).success
    ).toBe(false);
    expect(
      mcpServerInstanceSchema.safeParse({
        ...instance,
        endpoint: "https://127.0.0.1/mcp",
      }).success
    ).toBe(false);
  });
});
