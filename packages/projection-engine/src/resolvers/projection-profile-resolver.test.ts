import { describe, expect, it } from "vitest";

import {
  SHARED_HOSTS,
  resolveWorkbenchHost,
  type ProjectionManifestSource,
  type ProjectionProfileAuthority,
  type ProjectionSourceManifest,
} from "@spineworkspace/workbench-config";
import type { ProjectionRequest } from "../types";
import { ProjectionProfileResolver } from "./projection-profile-resolver";

const baseManifest: ProjectionSourceManifest = {
  id: "sales",
  name: "Sales",
  description: "Sales work",
  homeView: "pipeline",
  roleRules: ["sales", "owner"],
  departmentRules: ["revenue"],
  industryRules: ["saas"],
  views: [
    {
      id: "pipeline",
      label: "Pipeline",
      path: "pipeline",
      kind: "board",
      entity: "opportunity",
      description: "Permitted opportunities",
      fields: [
        { id: "name", label: "Name", type: "text" },
        { id: "amount", label: "Amount", type: "currency" },
        { id: "margin", label: "Margin", type: "percent" },
      ],
      requiredPermissions: ["work:read"],
      requiredEntitlements: ["sales-workbench"],
      requiredCapabilities: ["sales.pipeline.read"],
    },
    {
      id: "account-context",
      label: "Account Context",
      path: "account-context",
      kind: "canvas",
      entity: "account",
      description: "Selected account context",
      contextRequirement: "active_entity",
      requiredPermissions: ["context:read"],
    },
    {
      id: "deal-room",
      label: "Deal Room",
      path: "deal-room",
      kind: "canvas",
      entity: "work",
      description: "Selected work context",
      contextRequirement: "active_work",
      requiredPermissions: ["work:read"],
    },
    {
      id: "enterprise-forecast",
      label: "Enterprise Forecast",
      path: "enterprise-forecast",
      kind: "dashboard",
      entity: "forecast",
      description: "Enterprise forecast",
      industryRules: ["enterprise"],
      requiredPermissions: ["work:read"],
      requiredEntitlements: ["sales-workbench"],
      requiredCapabilities: ["sales.pipeline.read"],
    },
    {
      id: "finance-review",
      label: "Finance Review",
      path: "finance-review",
      kind: "table",
      entity: "forecast",
      description: "Finance-only review",
      departmentRules: ["finance"],
      requiredPermissions: ["work:read"],
    },
  ],
  capabilityRefs: ["sales.pipeline.read", "sales.pipeline.write", "billing.admin"],
  skills: [
    {
      id: "deal-analysis",
      label: "Deal Analysis",
      capabilityRef: "sales.pipeline.read",
      description: "Analyze a deal",
    },
    {
      id: "admin-billing",
      label: "Billing Admin",
      capabilityRef: "billing.admin",
      description: "Administer billing",
    },
  ],
  agents: [
    {
      id: "sales-twin",
      label: "Sales Twin",
      capabilityRef: "sales.pipeline.read",
      description: "Sales reasoning binding",
    },
  ],
  workflows: [
    {
      id: "pipeline-review",
      label: "Pipeline Review",
      trigger: "schedule",
      description: "Review the pipeline",
      capabilityRef: "sales.pipeline.read",
    },
  ],
  pipelines: [
    {
      id: "sales-sync",
      label: "Sales Sync",
      description: "Sales projection refresh",
      capabilityRef: "sales.pipeline.read",
      executableBindingRef: "pipeline:sales-sync",
    },
  ],
};

const operationalHosts = [
  ["founder.spineworkspace.com", "founder"],
  ["sales.spineworkspace.com", "sales"],
  ["cs.spineworkspace.com", "cs"],
  ["marketing.spineworkspace.com", "marketing"],
  ["finance.spineworkspace.com", "finance"],
  ["operations.spineworkspace.com", "operations"],
  ["product.spineworkspace.com", "product"],
  ["engineering.spineworkspace.com", "engineering"],
  ["account-success.spineworkspace.com", "account-success"],
  ["technical-account-success.spineworkspace.com", "technical-account-success"],
  ["business-intelligence.spineworkspace.com", "business-intelligence"],
  ["campaigns.spineworkspace.com", "campaigns"],
  ["knowledge-management.spineworkspace.com", "knowledge-management"],
  ["revops.spineworkspace.com", "revops"],
  ["support.spineworkspace.com", "support"],
  ["brandstore.spineworkspace.com", "brandstore"],
  ["book-of-records.spineworkspace.com", "book-of-records"],
  ["ops.spineworkspace.com", "ops"],
] as const;

const source: ProjectionManifestSource = {
  resolveProjectionId(hostname) {
    return operationalHosts.find(([candidate]) => candidate === hostname)?.[1] ?? null;
  },
  getProjection(projectionId) {
    return projectionId === "sales" ? baseManifest : null;
  },
};

const request: ProjectionRequest = {
  tenantId: "tenant-1",
  workspaceId: "workspace-1",
  principalId: "principal-1",
  hostname: "sales.spineworkspace.com",
  roleIds: ["sales"],
  departmentIds: ["revenue"],
  industryId: "saas",
  activeEntityId: null,
  activeWorkId: null,
  policySnapshotId: "policy-1",
  requestedViewPath: "pipeline",
};

const authority: ProjectionProfileAuthority = {
  permissions: [
    "common:read",
    "work:read",
    "context:read",
    "platform:read",
    "twin:ask",
    "twin:assign",
    "spine:store:propose",
  ],
  entitlements: ["sales-workbench"],
  effectiveCapabilities: ["sales.pipeline.read", "sales.pipeline.write", "twin.ask", "twin.assign"],
  fieldPolicy: {
    allowedFieldIds: ["name", "amount", "margin"],
    deniedFieldIds: ["margin"],
  },
  contextLimits: {
    maxEntities: 10_000,
    maxRelationships: 10_000,
    relationshipDepth: 50,
    maxFields: 2,
    maxContextBytes: 10_000_000,
  },
  interaction: {
    materialSignal: true,
    pendingProposalId: null,
    canApprovePendingProposal: false,
  },
  executableBindings: ["pipeline:sales-sync"],
};

describe("Workbench host resolution", () => {
  it("resolves the shared hosts to their separate application owners", () => {
    expect(SHARED_HOSTS).toHaveLength(10);
    expect(SHARED_HOSTS.map((host) => [host.hostname, host.owner])).toEqual([
      ["www.spineworkspace.com", "apps/marketing"],
      ["auth.spineworkspace.com", "services/gateway"],
      ["connector.spineworkspace.com", "services/connector"],
      ["marketplace.spineworkspace.com", "services/marketplace-installation"],
      ["platform.spineworkspace.com", "apps/platform"],
      ["mcp.spineworkspace.com", "services/mcp-connector"],
      ["mcp-gateway.spineworkspace.com", "services/mcp-gateway"],
      ["admin.spineworkspace.com", "apps/platform"],
      ["admin-api.spineworkspace.com", "services/admin"],
      ["console.spineworkspace.com", "apps/admin"],
    ]);

    for (const expected of SHARED_HOSTS) {
      expect(resolveWorkbenchHost(expected.hostname, source)).toEqual({
        kind: "shared",
        ...expected,
      });
    }
  });

  it("resolves all 18 operational hosts to the apps/web projection inventory", () => {
    expect(operationalHosts).toHaveLength(18);

    for (const [hostname, projectionId] of operationalHosts) {
      expect(resolveWorkbenchHost(hostname, source)).toEqual({
        kind: "operational",
        hostname,
        projectionId,
        runtimeOwner: "apps/web",
      });
    }
  });

  it("does not resolve an operational host when the authoritative registry adapter omits it", () => {
    expect(
      resolveWorkbenchHost("sales.spineworkspace.com", {
        ...source,
        resolveProjectionId: () => null,
      })
    ).toEqual({ kind: "unconfigured", hostname: "sales.spineworkspace.com" });
  });

  it("normalizes case, a trailing root dot, and numeric ports", () => {
    expect(resolveWorkbenchHost("  SALES.SPINEWORKSPACE.COM.:443 ", source)).toMatchObject({
      kind: "operational",
      projectionId: "sales",
      hostname: "sales.spineworkspace.com",
    });
  });

  it.each([
    "",
    "sales",
    "sales.spineworkspace.com/path",
    "https://sales.spineworkspace.com",
    "sales..spineworkspace.com",
    "-sales.spineworkspace.com",
    "sales.spineworkspace.com:not-a-port",
    "sales.spineworkspace.com:70000",
    "unknown.spineworkspace.com",
    "founder.attacker.example",
  ])("fails closed for unknown or malformed hostname %j", (hostname) => {
    const resolution = resolveWorkbenchHost(hostname, source);
    expect(resolution.kind).toBe("unconfigured");
    expect(resolution).not.toMatchObject({ projectionId: "founder" });
  });
});

describe("ProjectionProfileResolver", () => {
  it("composes all eight dimensions into one server-owned profile", () => {
    const profile = new ProjectionProfileResolver(source).resolve(request, authority);

    expect(profile.status).toBe("configured");
    expect(profile.projectionId).toBe("sales");
    expect(profile.dimensions).toEqual({
      tenantId: "tenant-1",
      workspaceId: "workspace-1",
      hostname: "sales.spineworkspace.com",
      roleIds: ["sales"],
      departmentIds: ["revenue"],
      industryId: "saas",
      activeEntityId: null,
      activeWorkId: null,
      policySnapshotId: "policy-1",
      principalId: "principal-1",
    });
    expect(profile.navigation.common.map((item) => item.id)).toContain("home");
    expect(profile.navigation.work.map((item) => item.path)).toEqual([
      "pipeline",
      "enterprise-forecast",
    ]);
    expect(profile.navigation.platform.map((item) => item.id)).toContain("integration-manager");
    expect(profile.navigation.platform.every((item) => item.group === "platform")).toBe(true);
    expect(profile.navigation.platform.map((item) => item.id)).not.toContain("organizations");
    expect(profile.navigation.ecosystem).toEqual([]);
    expect(profile.selectedView?.path).toBe("pipeline");
    expect(profile.fieldVisibility).toEqual([
      { id: "name", label: "Name", type: "text", visible: true },
      { id: "amount", label: "Amount", type: "currency", visible: true },
      { id: "margin", label: "Margin", type: "percent", visible: false },
    ]);
    expect(profile.contextLimits).toEqual({
      maxEntities: 100,
      maxRelationships: 500,
      relationshipDepth: 3,
      maxFields: 2,
      maxContextBytes: 262_144,
    });
    expect(profile.capabilities).toEqual(["sales.pipeline.read", "sales.pipeline.write"]);
    // Work menu = Base Work + Sales package, limited to views authorized above.
    expect(profile.workMenu?.packages).toEqual(["base", "sales"]);
    expect(profile.workMenu?.items[0]).toMatchObject({ id: "all-work", source: "base" });
    expect(profile.workMenu?.items.find((item) => item.id === "pipeline")).toMatchObject({
      status: "available",
      href: "/workspace/work/sales/pipeline",
    });
    expect(profile.workMenu?.items.find((item) => item.id === "territory")?.status).toBe("planned");
    // Unauthorized / absent views are never added by the package.
    expect(profile.workMenu?.items.some((item) => item.viewId === "deal-room")).toBe(false);
    expect(profile.skills.map((binding) => binding.id)).toEqual(["deal-analysis"]);
    expect(profile.agents.map((binding) => binding.id)).toEqual(["sales-twin"]);
    expect(profile.workflows.map((binding) => binding.id)).toEqual(["pipeline-review"]);
    expect(profile.pipelines).toEqual([
      expect.objectContaining({
        id: "sales-sync",
        execution: { kind: "executable_binding", bindingRef: "pipeline:sales-sync" },
      }),
    ]);
    expect(profile.interactionPolicy.controls.map((control) => control.label)).toEqual([
      "Store in Spine",
      "Ask your Twin",
      "Assign your Twin",
    ]);
    expect(profile.interactionPolicy.placement).toBe("contextual");
    expect(profile.interactionPolicy.globalSticky).toBe(false);
  });

  it("selects Work by role and department while keeping industry as view context", () => {
    const resolver = new ProjectionProfileResolver(source);

    expect(
      resolver.resolve({ ...request, roleIds: ["support"] }, authority).navigation.work
    ).toEqual([]);
    expect(
      resolver
        .resolve({ ...request, departmentIds: ["finance"] }, authority)
        .navigation.work.map((v) => v.path)
    ).toEqual(["finance-review"]);
    const saasProfile = resolver.resolve(request, authority);
    const enterpriseProfile = resolver.resolve({ ...request, industryId: "enterprise" }, authority);
    expect(enterpriseProfile.navigation.work.map((v) => v.path)).toEqual(
      saasProfile.navigation.work.map((v) => v.path)
    );
    expect(enterpriseProfile.selectedView?.path).toBe(saasProfile.selectedView?.path);
    expect(enterpriseProfile.dimensions.industryId).toBe("enterprise");
    expect(
      resolver
        .resolve({ ...request, activeEntityId: "account-1" }, authority)
        .navigation.work.map((v) => v.path)
    ).toEqual(["pipeline", "account-context", "enterprise-forecast"]);
    expect(
      resolver
        .resolve({ ...request, activeWorkId: "deal-1" }, authority)
        .navigation.work.map((v) => v.path)
    ).toEqual(["pipeline", "deal-room", "enterprise-forecast"]);
  });

  it("filters views and bindings by permission, entitlement, and effective capability", () => {
    const resolver = new ProjectionProfileResolver(source);

    const withoutPermission = resolver.resolve(request, {
      ...authority,
      permissions: authority.permissions.filter((value) => value !== "work:read"),
    });
    expect(withoutPermission.navigation.work).toEqual([]);

    const withoutEntitlement = resolver.resolve(request, {
      ...authority,
      entitlements: [],
    });
    expect(withoutEntitlement.navigation.work).toEqual([]);

    const withoutCapability = resolver.resolve(request, {
      ...authority,
      effectiveCapabilities: ["twin.ask"],
    });
    expect(withoutCapability.navigation.work).toEqual([]);
    expect(withoutCapability.capabilities).toEqual([]);
    expect(withoutCapability.skills).toEqual([]);
    expect(withoutCapability.agents).toEqual([]);
    expect(withoutCapability.workflows).toEqual([]);
    expect(withoutCapability.pipelines).toEqual([]);
  });

  it("does not substitute a home view when the requested view is invalid", () => {
    const profile = new ProjectionProfileResolver(source).resolve(
      { ...request, requestedViewPath: "admin-secret" },
      authority
    );

    expect(profile.status).toBe("invalid_view");
    expect(profile.selectedView).toBeNull();
    expect(profile.navigation.work.map((view) => view.path)).toEqual([
      "pipeline",
      "enterprise-forecast",
    ]);
  });

  it("returns unconfigured for unknown hosts or an absent authoritative manifest", () => {
    const resolver = new ProjectionProfileResolver(source);
    expect(
      resolver.resolve({ ...request, hostname: "unknown.spineworkspace.com" }, authority)
    ).toMatchObject({ status: "unconfigured", projectionId: null, selectedView: null });
    expect(
      resolver.resolve({ ...request, hostname: "founder.spineworkspace.com" }, authority)
    ).toMatchObject({ status: "unconfigured", projectionId: "founder", selectedView: null });
  });

  it("keeps metadata bindings descriptive unless an executable binding is permitted", () => {
    const profile = new ProjectionProfileResolver(source).resolve(request, {
      ...authority,
      executableBindings: [],
    });

    expect(profile.skills[0].execution).toEqual({ kind: "descriptor" });
    expect(profile.agents[0].execution).toEqual({ kind: "descriptor" });
    expect(profile.workflows[0].execution).toEqual({ kind: "descriptor" });
    expect(profile.pipelines[0].execution).toEqual({ kind: "descriptor" });
  });

  it("enforces One Access activation boundaries on capabilities and bindings", () => {
    const resolver = new ProjectionProfileResolver(source);
    const limitedOneAccess = {
      confirmedConnections: [],
      connectorProjections: [],
      hostCapabilities: [],
      managedCapabilities: [],
      spineCapabilities: ["twin.*"],
      activationState: {
        resolutionPlane: "activated_manifest" as const,
        manifestVersion: "v-test",
        source: "bootstrap",
        activatedAt: "2026-09-18T00:00:00.000Z",
        activatedBindingCount: 1,
        confirmedConnectionCount: 0,
      },
    };

    const profile = resolver.resolve(request, { ...authority, oneAccess: limitedOneAccess });
    expect(profile.capabilities).toEqual([]);
    expect(profile.skills).toEqual([]);
    expect(profile.agents).toEqual([]);
    expect(profile.workflows).toEqual([]);
    expect(profile.pipelines).toEqual([]);
  });

  it("keeps executable bindings when One Access confirms the capability plane", () => {
    const resolver = new ProjectionProfileResolver(source);
    const activatedOneAccess = {
      confirmedConnections: [],
      connectorProjections: [],
      hostCapabilities: ["sales.pipeline.read"],
      managedCapabilities: [],
      spineCapabilities: ["sales.*"],
      activationState: {
        resolutionPlane: "activated_manifest" as const,
        manifestVersion: "v-test",
        source: "bootstrap",
        activatedAt: "2026-09-18T00:00:00.000Z",
        activatedBindingCount: 1,
        confirmedConnectionCount: 0,
      },
    };

    const profile = resolver.resolve(request, { ...authority, oneAccess: activatedOneAccess });
    expect(profile.capabilities).toContain("sales.pipeline.read");
    expect(profile.pipelines[0].execution).toEqual({
      kind: "executable_binding",
      bindingRef: "pipeline:sales-sync",
    });
  });

  it("shows approval only for a concrete pending proposal and matching authority", () => {
    const resolver = new ProjectionProfileResolver(source);
    const withoutProposal = resolver.resolve(request, authority);
    expect(withoutProposal.interactionPolicy.controls.map((control) => control.id)).not.toContain(
      "approve-twin-action"
    );

    const withProposal = resolver.resolve(request, {
      ...authority,
      permissions: [...authority.permissions, "proposal:approve"],
      interaction: {
        materialSignal: true,
        pendingProposalId: "proposal-1",
        canApprovePendingProposal: true,
      },
    });
    expect(withProposal.interactionPolicy.controls).toContainEqual({
      id: "approve-twin-action",
      label: "Approve Twin's Action",
      proposalId: "proposal-1",
    });
  });
});
