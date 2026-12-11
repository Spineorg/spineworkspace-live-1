import { describe, expect, it } from "vitest";

import type {
  ProjectionManifestSource,
  ProjectionProfileAuthority,
  ProjectionSourceManifest,
} from "@spineworkspace/workbench-config";
import type { ProjectionRequest } from "../types";
import { ProjectionProfileResolver } from "./projection-profile-resolver";

// Universal entry model: an authorized principal whose workspace has no data
// yet (no active entity / no active Work) gets an explicit empty state, never
// `forbidden_view`. Real authorization failures stay `forbidden_view`.
const manifest: ProjectionSourceManifest = {
  id: "account-success",
  name: "Account Success",
  description: "Account work",
  homeView: "dashboard",
  roleRules: ["owner", "member"],
  departmentRules: ["account-success"],
  industryRules: [],
  views: [
    { id: "dashboard", label: "Dashboard", path: "dashboard", kind: "dashboard", entity: "account", description: "Home", requiredPermissions: ["work:read"] },
    { id: "accounts", label: "Accounts", path: "accounts", kind: "table", entity: "account", description: "Accounts", contextRequirement: "active_entity", requiredPermissions: ["work:read"] },
    { id: "work-canvas", label: "Work", path: "work-canvas", kind: "canvas", entity: "work", description: "Active Work", contextRequirement: "active_work", requiredPermissions: ["work:read"] },
    { id: "governance", label: "Governance", path: "governance", kind: "table", entity: "policy", description: "Elevated", requiredPermissions: ["platform:governance:read"] },
  ],
  capabilityRefs: [],
  skills: [],
  agents: [],
  workflows: [],
  pipelines: [],
};

const source: ProjectionManifestSource = {
  resolveProjectionId: (hostname) => (hostname === "account-success.spineworkspace.com" ? "account-success" : null),
  getProjection: (id) => (id === "account-success" ? manifest : null),
};

const newOwner: ProjectionRequest = {
  tenantId: "tenant-new",
  workspaceId: "ws-tenant-new",
  principalId: "U-new",
  hostname: "account-success.spineworkspace.com",
  roleIds: ["owner"],
  departmentIds: ["account-success"],
  industryId: null,
  activeEntityId: null,
  activeWorkId: null,
  policySnapshotId: "membership-v1",
  requestedViewPath: "accounts",
};

const authority: ProjectionProfileAuthority = {
  permissions: ["work:read", "work:write"],
  entitlements: [],
  effectiveCapabilities: [],
  fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: [] },
  contextLimits: { maxEntities: 100, maxRelationships: 100, relationshipDepth: 2, maxFields: 50, maxContextBytes: 100_000 },
  interaction: { materialSignal: false, pendingProposalId: null, canApprovePendingProposal: false },
  executableBindings: [],
};

describe("ProjectionProfileResolver empty states (universal entry)", () => {
  const resolver = new ProjectionProfileResolver(source);

  it("returns configured + awaiting_context for an authorized view without an active entity", () => {
    const profile = resolver.resolve(newOwner, authority);
    expect(profile.status).toBe("configured");
    expect(profile.selectedView?.id).toBe("accounts");
    expect(profile.emptyState).toEqual({
      state: "awaiting_context",
      requirement: "active_entity",
      nextActions: ["select_entity", "connect_source", "import_data", "create_work"],
    });
  });

  it("returns awaiting_context with create_work for an active_work view without Work", () => {
    const profile = resolver.resolve({ ...newOwner, requestedViewPath: "work-canvas" }, authority);
    expect(profile.status).toBe("configured");
    expect(profile.emptyState?.requirement).toBe("active_work");
    expect(profile.emptyState?.nextActions).toContain("create_work");
  });

  it("has no emptyState once the context requirement is satisfied (resume path)", () => {
    const profile = resolver.resolve({ ...newOwner, activeEntityId: "acct-1" }, authority);
    expect(profile.status).toBe("configured");
    expect(profile.emptyState).toBeUndefined();
  });

  it("still denies a view the principal is not authorized for (missing permission)", () => {
    const profile = resolver.resolve({ ...newOwner, requestedViewPath: "governance" }, authority);
    expect(profile.status).toBe("forbidden_view");
    expect(profile.selectedView).toBeNull();
    expect(profile.emptyState).toBeUndefined();
  });

  it("still denies when the role is not permitted, even with no data", () => {
    const profile = resolver.resolve({ ...newOwner, roleIds: ["viewer"] }, authority);
    expect(profile.status).toBe("forbidden_view");
    expect(profile.emptyState).toBeUndefined();
  });

  it("still denies when the department is not permitted, even with no data", () => {
    const profile = resolver.resolve({ ...newOwner, departmentIds: ["finance"] }, authority);
    expect(profile.status).toBe("forbidden_view");
  });

  it("keeps navigation limited to views whose context is satisfied", () => {
    const profile = resolver.resolve(newOwner, authority);
    expect(profile.navigation.work.map((view) => view.id)).toEqual(["dashboard"]);
  });
});
