/**
 * Workbench Config — canonical role→capability mappings.
 *
 * Role configs and navigation are generated from the canonical workbench
 * spreadsheets by `tools/scripts/spreadsheet-importer`. Static role templates
 * and platform module constants remain in `./roles.ts` as defaults for the
 * generator but are no longer the exported face of the package.
 */

export type {
  RoleId,
  ModuleId,
  ConnectedSystem,
  ConnectorCategory,
  AiCapability,
  OperationalFeature,
  McpCapability,
  RoleConfig,
  ProjectionId,
  ProjectionViewKind,
  SharedHostDefinition,
  OperationalHostDefinition,
  WorkbenchHostResolution,
  ProjectionSourceField,
  ProjectionContextRequirement,
  ProjectionSourceView,
  ProjectionSourceBinding,
  ProjectionSourceWorkflow,
  ProjectionSourceManifest,
  ProjectionManifestSource,
  ProjectionProfileFieldPolicy,
  ProjectionContextLimits,
  ProjectionInteractionContext,
  ProjectionOneAccessConnection,
  ProjectionOneAccessActivationState,
  ProjectionOneAccessBoundary,
  ProjectionProfileAuthority,
  ProjectionDimensions,
  CommonNavigationItem,
  EcosystemNavigationItem,
  PlatformNavigationItem,
  NavigationGroup,
  WorkbenchNavigationGroup,
  ResolvedWorkView,
  ResolvedFieldVisibility,
  ResolvedBindingDescriptor,
  InteractionControl,
  ResolvedInteractionPolicy,
  ResolvedProjectionProfileStatus,
  ResolvedProjectionEmptyState,
  ResolvedProjectionProfile,
} from "./types";

export { SHARED_HOSTS, normalizeWorkbenchHostname, resolveWorkbenchHost } from "./hosts";

export {
  COMMON_NAVIGATION,
  ECOSYSTEM_NAVIGATION,
  PLATFORM_NAVIGATION,
  resolveCommonNavigation,
  resolveEcosystemNavigation,
  resolvePlatformNavigation,
} from "./navigation";

export {
  MAX_PROJECTION_CONTEXT_LIMITS,
  boundProjectionContextLimits,
  createEmptyProjectionProfile,
} from "./projection-profile";

/** Domain, role and cross-domain projection composition (ADR-2026-11-13-05). */
export {
  WORKBENCH_PROJECTION_LAYERS,
  PROJECTION_ENGINE_DIMENSIONS,
  composeProjection,
  validateProjectionComposition,
} from "./projection-composition";
export type {
  WorkbenchProjectionLayer,
  RoleProjectionContract,
  ComposedProjectionManifest,
  ProjectionCompositionRequest,
  ProjectionCompositionAuthority,
  ComposedDomainSections,
  ComposedAction,
  WithheldReason,
  WithheldItem,
  ComposedProjectionStatus,
  ComposedProjection,
} from "./projection-composition";

/**
 * Legacy static role builders and platform module constants.
 * Consumers should prefer `roleConfigs` (generated) for runtime composition.
 */
export {
  founderConfig,
  customerSuccessConfig,
  salesConfig,
  supportConfig,
  projectManagementConfig,
  marketingConfig,
  businessOperationsConfig,
  technologyConfig,
  humanResourcesConfig,
  financeConfig,
  legalConfig,
  personalConfig,
  PLATFORM_MODULES,
} from "./roles";

/** Generated role index and canonical role configurations. */
export { ROLE_INDEX, roleConfigs, generatedRoleIds } from "./generated/roles";

/** Entry hostname grammar — shared between web proxy and Gateway CORS. */
export {
  ENTRY_ROOT_DOMAIN,
  LEGACY_ENTRY_ROOT_DOMAIN,
  ENTRY_ROOT_DOMAINS,
  ENTRY_PROJECTION_LABELS,
  RESERVED_ENTRY_LABELS,
  normalizeEntryHostname,
  isValidTenantSlugHint,
  parseEntryHostname,
  isProjectionEntryHostname,
} from "./entry-hosts";
export type { EntryHost, EntryHostKind } from "./entry-hosts";

/** Multi-subdomain estate inventory (founder map — machine-checkable). */
export {
  WORK_PROJECTIONS,
  WORK_ALIASES,
  COMMON_CONTROL_SURFACES,
  INTERNAL_SURFACES as ESTATE_INTERNAL_SURFACES,
  CORPORATE_SURFACES,
  ALL_ESTATE_SURFACES,
  FIXED_SIDEBAR_GRAMMAR,
  PLATFORM_SECTIONS,
  ADMINISTRATION_SECTIONS,
  MY_WORK_CHILDREN,
  COMMUNICATIONS_CHILDREN,
  PERSONAL_CHILDREN,
  PLATFORM_CHILDREN,
  ADMINISTRATION_CHILDREN,
  estateReservedLabels,
  estateProjectionLabels,
  estateProjectionIdForLabel,
  FOUNDER_EXTERNAL_HOSTS,
  FOUNDER_COMMON_HOSTS,
  FOUNDER_INTERNAL_HOSTS,
  founderPlaneForLabel,
  DOMAIN_MAP,
  domainMapEntry,
  internalOnlyProjectionIds,
} from "./domain-estate";
export type {
  EstateClass,
  EstateSurface,
  DomainMapClass,
  DomainMapEntry,
  DomainAudience,
} from "./domain-estate";

/** Canonical stable shell (Home · My Work · Communications · Personal · Work · Platform · Administration). */
export {
  WORKBENCH_SHELL,
  WORKBENCH_SHELL_VERSION,
  BASE_WORK_ITEMS,
  getShellGroup,
  resolveWorkbenchShell,
  workbenchShellManifest,
  workbenchShellModuleIds,
  assertWorkbenchShellIntegrity,
} from "./workbench-shell";
export type {
  ShellGroup,
  ShellGroupId,
  ShellItem,
  ShellItemStatus,
  ShellSection,
  WorkbenchShellManifest,
} from "./workbench-shell";

/** Exact workbook-defined Workbench views (metadata only; no authority grant). */
export {
  WORKBOOK_CATALOG_VIEWS,
  WORKBOOK_CATALOG_TOTALS,
  WORKBOOK_DOMAIN_PROJECTIONS,
  workbookViewsForProjection,
  workbookViewBySourceId,
  workbookViewBySlug,
  unimplementedWorkbookViewsForProjection,
} from "./workbook-view-catalog";
export type {
  WorkbookDomainId,
  WorkbookViewState,
  WorkbookViewDefinition,
  WorkbookViewClassification,
} from "./workbook-view-catalog";

/** Full-Parity v2 domain shell IA (blank-first, 13 domains, Twin packs). */
export {
  DOMAIN_SHELL_IA_VERSION,
  SHARED_SHELL_NAV,
  SHARED_SHELL_ROUTES,
  SHARED_BLANK_CANVAS_BLUEPRINTS,
  WORKBENCH_MODES_V2,
  MY_TWIN_FACETS_V2,
  CANONICAL_DOMAIN_SHELL_IDS,
  DOMAIN_SHELL_WORK_MENUS,
  DOMAIN_SHELL_SUFFICIENCY_FLOOR,
  domainShellWorkMenu,
  domainShellViewCount,
  domainShellIsSufficient,
  domainWorkRoute,
  domainTeamRoute,
  domainOrganizationRoute,
  twinFacetRoute,
} from "./domain-shell-ia";
export type {
  DomainShellViewStatus,
  DomainShellView,
  DomainShellWorkMenu,
  DomainShellTwinPack,
  CanonicalDomainShellId,
} from "./domain-shell-ia";

/** Work as projection packages: Base + domain package + role/department + connectors + tenant config. */
export {
  WORK_PACKAGES_VERSION,
  WORK_PACKAGES,
  BASE_WORK_PACKAGE,
  ACCOUNT_SUCCESS_PACKAGE,
  SALES_PACKAGE,
  RELOCATED_WORK_ITEMS,
  getWorkPackage,
  relocationFor,
  composeWorkMenu,
  connectorCategoriesFor,
} from "./work-packages";
export type {
  WorkPackage,
  WorkPackageItem,
  RelocatedWorkItem,
  RelocationTarget,
  WorkTenantConfig,
  ComposeWorkMenuInput,
  WorkMenuItem,
  WorkMenuItemStatus,
  ResolvedWorkMenu,
} from "./work-packages";

/** Fixed Platform / Administration sidebar destinations (shell + control-plane). */
export {
  PLATFORM_NAV_ITEMS,
  ADMINISTRATION_NAV_ITEMS,
  COMMON_NAV_ITEMS,
  assertSidebarNavMatchesGrammar,
  PLATFORM_SURFACE_BY_ID,
} from "./sidebar-nav";
export type { SidebarNavItem, CommonNavItem, CommonNavGroup } from "./sidebar-nav";

export {
  PRODUCT_AREAS,
  BUSINESS_DOMAINS,
  LEGACY_PRODUCT_ROUTES,
  WORKBENCH_MODES,
  canonicalWorkbenchMode,
  workbenchModePath,
  canonicalProductPath,
  domainViewPath,
  domainEntryPath,
  resolveDomainRoute,
  compatibilityDestination,
} from "./product-routes";
export type { CompatibilityApp, WorkbenchMode } from "./product-routes";

import type { RoleConfig, RoleId } from "./types";
import { roleConfigs } from "./generated/roles";

/** Get role config by ID. */
export function getRoleConfig(roleId: RoleId): RoleConfig {
  return roleConfigs[roleId] as unknown as RoleConfig;
}

/** Get all role IDs. */
export function getAllRoleIds(): RoleId[] {
  return Object.keys(roleConfigs) as RoleId[];
}

/** Domain workbenches — 15 external work domains → 12 role projections (Role Mapping Package). */
export {
  DOMAIN_WORKBENCHES,
  INTERNAL_SURFACES,
  COMMON_PLATFORM_HOSTS,
  getDomainWorkbench,
  getDomainWorkbenchByHostname,
  getWorkNavigationForDomain,
} from "./domain-workbenches";
export type { DomainWorkbench, InternalSurface, CommonPlatformHost } from "./domain-workbenches";
export { ACCOUNT_SUCCESS_RESPONSIBILITIES, ROLE_PROJECTION_QUESTIONS, WORK_ROLE_OPTIONS, ORG_SPINE_DOMAINS, accountSuccessResponsibility, isAccountSuccessProjection, orgSpineNav, workRoleOption, workProfileFromMetadata, workProfileHomePath, workProfileEntryPath, safeWorkspacePath } from "./work-profile";
export type { AccountSuccessResponsibilityId, WorkProfile, WorkRole } from "./work-profile";
export {
  CORE_AGENT_IDS,
  DOMAIN_AGENT_DOMAINS,
  ROLE_TO_DOMAIN_MAP,
  authorizedAgentIdsForWorkRole,
  authorizeActivationAgents,
} from "./agent-activation-policy";
export type { AgentActivationDecision } from "./agent-activation-policy";

/** Governed template action → capability mappings (G16). */
export {
  TEMPLATE_ACTION_CAPABILITY_MAP,
  TEMPLATE_CONNECTOR_CAPABILITY_MAP,
  resolveTemplateActionCapability,
} from "./template-action-capabilities";
export type { TemplateActionCapabilityInput } from "./template-action-capabilities";

/** Get role config for a CTXEnum value. */
export function getRoleForContext(ctx: string): RoleConfig | undefined {
  const ctxMap: Record<string, RoleId> = {
    CTX_CS: "customer-success",
    CTX_SALES: "sales",
    CTX_SUPPORT: "support",
    CTX_PM: "project-management",
    CTX_MARKETING: "marketing",
    CTX_BIZOPS: "business-operations",
    CTX_TECH: "technology",
    CTX_HR: "human-resources",
    CTX_FINANCE: "finance",
    CTX_LEGAL: "legal",
  };
  const roleId = ctxMap[ctx];
  return roleId ? (roleConfigs[roleId] as unknown as RoleConfig) : undefined;
}

// Domain catalog — single source of truth for all entry surfaces
export {
  SURFACE_CATALOG,
  resolveSurface,
  resolveProjectionFamily,
  getWorkDomains,
  getSurfacesByClass,
  isWorkDomain,
  isValidSurface,
  type SurfaceClass,
  type SurfaceDefinition,
  type DomainLandingDefinition,
  type DomainFeature,
} from "./domain-catalog";

export {
  DOMAIN_REQUEST_HEADER,
  DOMAIN_CLASS_HEADER,
  DOMAIN_REQUEST_PARAM,
  DOMAIN_CLASSES,
  domainClassOf,
  domainLabelFromHost,
  normalizeDomainToken,
  resolveRequestedDomain,
  canonicalDomainIds,
  type DomainClass,
  type DomainRequestSource,
  type RequestedDomain,
  type DomainRequestInput,
} from "./domain-resolution";

// Solution entry contract (Detail A)
export * from "./solution-entry-contract";

// Seven customer-facing solution compositions (ADR-2026-11-16-06), now suites of domain apps
export * from "./solution-compositions";

// Thirteen domain apps, one per ontology domain (ADR-2026-11-17-01)
export * from "./domain-apps";
export * from "./domain-identity";

// Domain pricing contract (Detail C)
export * from "./domain-pricing-contract";
export {
  isVercelServicesEnabled,
  isVercelDeploymentHostname,
  isSandboxPreviewHostname,
  isV0PreviewHostname,
  forwardedProtocol,
  shouldLenientlyClassifyUnknownHosts,
  parseEntryHostnameLeniently,
} from "./vercel-entry";

export * from "./domain-access";

/** Domain product requirements and machine-checkable eight-gate completion evidence. */
export {
  DOMAIN_COMPLETION_GATES,
  ACCOUNT_SUCCESS_PRODUCT_MANIFEST,
  DOMAIN_PRODUCT_MANIFESTS,
  evaluateDomainCompletion,
} from "./domain-product-manifest";
export type {
  DomainCompletionGate,
  DomainEntityRequirement,
  DomainWorkflowRequirement,
  DomainProductManifest,
  DomainGateEvidence,
  DomainCompletionEvidence,
} from "./domain-product-manifest";

export {
  SHARED_APPLICATIONS,
  assertContextRef,
  buildSwitchUrl,
  isDomainWorkbenchHost,
  parseSwitchQuery,
  switchTargets,
  type SharedApplicationId,
  type SwitchTarget,
} from "./application-switching";

export {
  ENTITLEMENTS,
  ROLES,
  SwitchContextError,
  resolveSwitchContext,
  switchTargetsForActor,
  type ActorRole,
  type Entitlement,
  type GatewayActor,
  type SwitchContext,
} from "./switch-context";

export {
  SESSION_HOSTS,
  applicationSessionScope,
  sharedDomainCookie,
  type ApplicationSessionScope,
  type SharedDomainCookie,
  type SharedDomainCookieRequest,
} from "./session-scope";
