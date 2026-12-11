import {
  boundProjectionContextLimits,
  composeWorkMenu,
  connectorCategoriesFor,
  createEmptyProjectionProfile,
  resolveCommonNavigation,
  resolveEcosystemNavigation,
  resolvePlatformNavigation,
  resolveWorkbenchHost,
  type InteractionControl,
  type ProjectionDimensions,
  type ProjectionManifestSource,
  type ProjectionOneAccessBoundary,
  type ProjectionProfileAuthority,
  type ProjectionSourceBinding,
  type ProjectionSourceManifest,
  type ProjectionSourceView,
  type ResolvedBindingDescriptor,
  type ResolvedFieldVisibility,
  type ResolvedProjectionProfile,
  type ResolvedWorkView,
} from "@spineworkspace/workbench-config";

import type { ProjectionRequest } from "../types";

/** Deterministic, side-effect-free composer for the adaptive Workbench profile. */
export class ProjectionProfileResolver {
  constructor(private readonly source: ProjectionManifestSource) {}

  resolve(
    request: ProjectionRequest,
    authority: ProjectionProfileAuthority
  ): ResolvedProjectionProfile {
    const host = resolveWorkbenchHost(request.hostname, this.source);
    const dimensions = toDimensions(
      request,
      host.hostname ?? request.hostname.trim().toLowerCase()
    );
    const contextLimits = boundProjectionContextLimits(authority.contextLimits);

    if (host.kind === "unconfigured") {
      return createEmptyProjectionProfile("unconfigured", dimensions, contextLimits);
    }
    if (host.kind === "shared") {
      return {
        ...createEmptyProjectionProfile("shared_surface", dimensions, contextLimits),
        sharedOwner: host.owner,
      };
    }

    const manifest = this.source.getProjection(host.projectionId);
    if (!manifest || manifest.id !== host.projectionId) {
      return createEmptyProjectionProfile(
        "unconfigured",
        dimensions,
        contextLimits,
        host.projectionId
      );
    }

    const permittedViews = manifest.views.filter((view) =>
      permitsView(view, manifest, request, authority)
    );
    const work = permittedViews.map(toResolvedView);
    const requestedPath = normalizeViewPath(request.requestedViewPath);
    const requestedManifestView = requestedPath
      ? manifest.views.find((view) => normalizeViewPath(view.path) === requestedPath)
      : (manifest.views.find((view) => view.path === manifest.homeView) ?? manifest.views[0]);
    // Authorization (role/department/permission/entitlement/capability) is
    // evaluated separately from the view's context requirement: a missing
    // active entity / active Work is an empty state, never a denial.
    const authorizedRequestedView =
      requestedManifestView && authorizesView(requestedManifestView, manifest, request, authority)
        ? requestedManifestView
        : null;
    const selectedManifestView = requestedManifestView
      ? (permittedViews.find((view) => view.id === requestedManifestView.id) ??
        authorizedRequestedView)
      : null;
    const unmetRequirement = selectedManifestView
      ? unmetContextRequirement(selectedManifestView, request)
      : null;

    const status = !requestedManifestView
      ? "invalid_view"
      : !selectedManifestView
        ? "forbidden_view"
        : "configured";
    const selectedView = selectedManifestView ? toResolvedView(selectedManifestView) : null;

    return {
      status,
      ...(unmetRequirement
        ? {
            emptyState: {
              state: "awaiting_context" as const,
              requirement: unmetRequirement,
              nextActions:
                unmetRequirement === "active_work"
                  ? ["create_work", "select_work"]
                  : ["select_entity", "connect_source", "import_data", "create_work"],
            },
          }
        : {}),
      projectionId: host.projectionId,
      dimensions,
      navigation: {
        common: resolveCommonNavigation(authority.permissions),
        work,
        ecosystem: resolveEcosystemNavigation(authority.permissions),
        platform: resolvePlatformNavigation(authority.permissions),
      },
      selectedView,
      fieldVisibility: selectedManifestView
        ? resolveFieldVisibility(selectedManifestView, authority, contextLimits.maxFields)
        : [],
      contextLimits,
      capabilities: manifest.capabilityRefs.filter(
        (capability) =>
          matchesAny(authority.effectiveCapabilities, capability) &&
          isActivatedCapability(capability, authority.oneAccess)
      ),
      skills: resolveBindings(manifest.skills, authority),
      agents: resolveBindings(manifest.agents, authority),
      workflows: resolveBindings(manifest.workflows, authority),
      pipelines: resolveBindings(manifest.pipelines ?? [], authority),
      interactionPolicy: resolveInteractionPolicy(authority),
      // Work = Base Work + this domain's package, limited to the views
      // authorized above (never widened), + connector availability.
      workMenu: composeWorkMenu({
        domain: host.projectionId,
        roleIds: request.roleIds,
        departmentIds: request.departmentIds,
        permittedViews: work.map((view) => ({ id: view.id, label: view.label, path: view.path })),
        connectorCategories: authority.oneAccess
          ? connectorCategoriesFor(
              authority.oneAccess.confirmedConnections.map((connection) => connection.providerConfigKey)
            )
          : undefined,
        tenantConfig: null,
      }),
    };
  }
}

function toDimensions(request: ProjectionRequest, hostname: string): ProjectionDimensions {
  return {
    tenantId: request.tenantId,
    workspaceId: request.workspaceId,
    principalId: request.principalId,
    hostname,
    roleIds: [...request.roleIds],
    departmentIds: [...request.departmentIds],
    industryId: request.industryId,
    activeEntityId: request.activeEntityId,
    activeWorkId: request.activeWorkId,
    policySnapshotId: request.policySnapshotId,
  };
}

function permitsView(
  view: ProjectionSourceView,
  manifest: ProjectionSourceManifest,
  request: ProjectionRequest,
  authority: ProjectionProfileAuthority
): boolean {
  return (
    authorizesView(view, manifest, request, authority) &&
    unmetContextRequirement(view, request) === null
  );
}

function unmetContextRequirement(
  view: ProjectionSourceView,
  request: ProjectionRequest
): "active_entity" | "active_work" | null {
  if (view.contextRequirement === "active_entity" && !request.activeEntityId) return "active_entity";
  if (view.contextRequirement === "active_work" && !request.activeWorkId) return "active_work";
  return null;
}

/** Pure authorization: never consults data presence (active entity / Work). */
function authorizesView(
  view: ProjectionSourceView,
  manifest: ProjectionSourceManifest,
  request: ProjectionRequest,
  authority: ProjectionProfileAuthority
): boolean {
  const roleRules = view.roleRules ?? manifest.roleRules;
  const departmentRules = view.departmentRules ?? manifest.departmentRules ?? [];

  if (!matchesDimension(request.roleIds, roleRules)) return false;
  if (!matchesDimension(request.departmentIds, departmentRules)) return false;
  if (!includesEvery(authority.permissions, view.requiredPermissions ?? [])) return false;
  if (!includesEvery(authority.entitlements, view.requiredEntitlements ?? [])) return false;
  if (
    !(view.requiredCapabilities ?? []).every((required) =>
      matchesAny(authority.effectiveCapabilities, required)
    )
  ) {
    return false;
  }
  return true;
}

function resolveFieldVisibility(
  view: ProjectionSourceView,
  authority: ProjectionProfileAuthority,
  maxFields: number
): ResolvedFieldVisibility[] {
  const allowed = authority.fieldPolicy.allowedFieldIds;
  const denied = new Set(authority.fieldPolicy.deniedFieldIds);
  let visibleCount = 0;

  return (view.fields ?? []).map((field) => {
    const policyAllows =
      (allowed.includes("*") || allowed.includes(field.id)) && !denied.has(field.id);
    const visible = policyAllows && visibleCount < maxFields;
    if (visible) visibleCount += 1;
    return { ...field, visible };
  });
}

function resolveBindings(
  bindings: readonly ProjectionSourceBinding[],
  authority: ProjectionProfileAuthority
): ResolvedBindingDescriptor[] {
  return bindings
    .filter((binding) => {
      if (!includesEvery(authority.permissions, binding.requiredPermissions ?? [])) return false;
      if (!includesEvery(authority.entitlements, binding.requiredEntitlements ?? [])) return false;
      if (
        binding.capabilityRef &&
        !matchesAny(authority.effectiveCapabilities, binding.capabilityRef)
      ) {
        return false;
      }
      if (
        binding.capabilityRef &&
        !isActivatedCapability(binding.capabilityRef, authority.oneAccess)
      ) {
        return false;
      }
      return true;
    })
    .map((binding) => ({
      id: binding.id,
      label: binding.label,
      description: binding.description,
      ...(binding.capabilityRef ? { capabilityRef: binding.capabilityRef } : {}),
      ...(isWorkflow(binding) ? { trigger: binding.trigger } : {}),
      execution:
        binding.executableBindingRef &&
        authority.executableBindings.includes(binding.executableBindingRef) &&
        (!binding.capabilityRef ||
          isActivatedCapability(binding.capabilityRef, authority.oneAccess))
          ? { kind: "executable_binding", bindingRef: binding.executableBindingRef }
          : { kind: "descriptor" },
    }));
}

function isActivatedCapability(
  capabilityRef: string,
  oneAccess?: ProjectionOneAccessBoundary
): boolean {
  if (!oneAccess) return true;
  if (oneAccess.activationState.resolutionPlane === "unavailable") return false;
  const activated = [
    ...oneAccess.hostCapabilities,
    ...oneAccess.managedCapabilities,
    ...oneAccess.spineCapabilities,
  ];
  return activated.some((grant) => matchGrant(grant, capabilityRef));
}

function resolveInteractionPolicy(authority: ProjectionProfileAuthority) {
  const controls: InteractionControl[] = [];
  if (authority.permissions.includes("spine:store:propose")) {
    controls.push({ id: "store-in-spine", label: "Store in Spine" });
  }
  if (
    authority.permissions.includes("twin:ask") &&
    matchesAny(authority.effectiveCapabilities, "twin.ask")
  ) {
    controls.push({ id: "ask-twin", label: "Ask your Twin" });
  }
  if (
    authority.permissions.includes("twin:assign") &&
    matchesAny(authority.effectiveCapabilities, "twin.assign")
  ) {
    controls.push({ id: "assign-twin", label: "Assign your Twin" });
  }
  const proposalId = authority.interaction.pendingProposalId;
  if (
    proposalId &&
    authority.interaction.canApprovePendingProposal &&
    authority.permissions.includes("proposal:approve")
  ) {
    controls.push({
      id: "approve-twin-action",
      label: "Approve Twin's Action",
      proposalId,
    });
  }
  return {
    placement: "contextual" as const,
    globalSticky: false as const,
    twinState: authority.interaction.materialSignal
      ? ("material_signal" as const)
      : ("silent" as const),
    controls,
  };
}

const ADMIN_ROLES = new Set(["admin", "owner", "founder"]);

function matchesDimension(values: readonly string[], rules: readonly string[]): boolean {
  if (rules.length === 0) return true;
  const normalizedValues = new Set(values.map(normalizeDimension));
  // Admin/owner/founder roles bypass dimension checks
  if (values.some((v) => ADMIN_ROLES.has(normalizeDimension(v)))) return true;
  return rules.some((rule) => normalizedValues.has(normalizeDimension(rule)));
}

function normalizeDimension(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-");
}

function includesEvery(grants: readonly string[], required: readonly string[]): boolean {
  return required.every((value) => grants.includes("*") || grants.includes(value));
}

function matchesAny(grants: readonly string[], required: string): boolean {
  return grants.some((grant) => matchGrant(grant, required));
}

function matchGrant(grant: string, required: string): boolean {
  if (grant === "*" || grant === required) return true;
  if (grant.endsWith(".*")) {
    const prefix = grant.slice(0, -1);
    if (required.startsWith(prefix)) return true;
  }
  if (required.endsWith(".*")) {
    const prefix = required.slice(0, -1);
    if (grant.startsWith(prefix)) return true;
  }
  return false;
}

function normalizeViewPath(path?: string | null): string {
  return (path ?? "").trim().replace(/^\/+|\/+$/g, "");
}

function toResolvedView(view: ProjectionSourceView): ResolvedWorkView {
  return {
    id: view.id,
    label: view.label,
    path: normalizeViewPath(view.path),
    kind: view.kind,
    entity: view.entity,
    description: view.description,
    ...(view.fields ? { fields: view.fields } : {}),
    ...(view.metrics ? { metrics: view.metrics } : {}),
    ...(view.signals ? { signals: view.signals } : {}),
  };
}

function isWorkflow(
  binding: ProjectionSourceBinding
): binding is ProjectionSourceBinding & { trigger: "manual" | "signal" | "schedule" | "event" } {
  return "trigger" in binding;
}
