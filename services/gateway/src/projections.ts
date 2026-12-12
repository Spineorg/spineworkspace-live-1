/**
 * Projection Endpoints — authenticated Gateway boundary.
 *
 * Browser input selects a requested view only. Identity, hostname, membership,
 * policy and authority are supplied explicitly by the verified Gateway session.
 * ProjectionEngine remains the sole SharedWorkbench/profile composer.
 */

import { nextActionsFor, resolveWorkbenchState, type EntryDb, type WorkbenchState } from "./universal-entry";
import { internalErrorResponse } from "./lib/safe-error";
import { isInternalCompanyTenant, requestedDomainFromRequest } from "./domain-grants";
import {
  ProjectionCompositionError,
  ProjectionEngine,
  type ProjectionRequest,
} from "@spineworkspace/projection-engine";
import type {
  ProjectionContextLimits,
  ProjectionManifestSource,
  ProjectionProfileFieldPolicy,
  ProjectionSourceManifest,
} from "@spineworkspace/workbench-config";
import { resolveRequestedDomain, permissionsForDomain, MAX_PROJECTION_CONTEXT_LIMITS } from "@spineworkspace/workbench-config";

import {
  HOST_TO_PROJECTION,
  PROJECTION_REGISTRY,
  type ProjectionManifest,
} from "@spineworkspace/workbench-config/projection-registry/registry";
import type { Env } from "./index";
import { createHyperdriveKpiRecordReader, createHyperdriveSpineEntityReader } from "./spine-postgres";
import { withDomainEvidenceBoundary } from "./domain-evidence-boundary";
import {
  EXPLICIT_VIEW_POLICY_REFERENCES,
  EXPLICIT_WORKBOOK_VIEW_POLICY_REFERENCES,
  type ExplicitViewPolicyReference,
} from "./projection-view-policy";

/**
 * One Access resolution boundary — the connected/capability facet of the
 * resolved trust boundary. Emitted by the authority resolver alongside the
 * projection claims so a consumer answers the full boundary question
 * (identity → tenant → workspace → host → connections → capabilities →
 * activation) from one resolution instead of re-deriving it per surface.
 *
 * Every field is derived from authoritative planes only: `tenant_integrations`
 * for connections, the activated runtime manifest for capability bindings, and
 * the authority's own spine-native claims. An unavailable plane fails to
 * honest empties — never to a fabricated route.
 */
export interface OneAccessConnectionProjection {
  providerConfigKey: string;
  /** Opaque provider-owned connection reference; never a credential. */
  connectionReference: string;
  status: string;
  /** Reporting host that projected the row (e.g. "devin"); null for IW-managed. */
  host: string | null;
  /** Provider-granted scope labels recorded on the connection row. */
  scopes: string[];
  /** Capability ids this connection activated in the runtime manifest. */
  capabilityIds: string[];
  updatedAt: string | null;
}

export interface OneAccessActivationState {
  /**
   * Which plane resolved capability bindings:
   * - `activated_manifest`    — activation ran against the live runtime manifest
   * - `connection_registry`   — only the connection registry was visible; no
   *                           manifest means capabilityIds are unresolved, not
   *                           proven-empty
   * - `unavailable`           — the resolution plane failed closed
   */
  resolutionPlane: "activated_manifest" | "connection_registry" | "unavailable";
  manifestVersion: string | null;
  source: string | null;
  activatedAt: string | null;
  activatedBindingCount: number;
  confirmedConnectionCount: number;
}

export interface OneAccessBoundary {
  /** Connections whose status is active/connected — confirmed evidence. */
  confirmedConnections: OneAccessConnectionProjection[];
  /**
   * Per-connection workload projection: which capabilities each connection
   * activates. Rows exist for every registered connection regardless of status;
   * `status` carries revocation/degraded truth.
   */
  connectorProjections: OneAccessConnectionProjection[];
  /** Activated capabilities executed through host-reported connections. */
  hostCapabilities: string[];
  /** Activated capabilities executed through IW-managed live connections. */
  managedCapabilities: string[];
  /** Spine-native claims the boundary itself authorizes (no connection). */
  spineCapabilities: string[];
  activationState: OneAccessActivationState;
}

export interface AuthenticatedProjectionContext {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  hostname: string;
  roleIds: string[];
  departmentIds: string[];
  industryId: string | null;
  policySnapshotId: string;
  activeEntityId?: string | null;
  activeWorkId?: string | null;
  permissions: string[];
  entitlements: string[];
  effectiveCapabilities: string[];
  fieldPolicy: ProjectionProfileFieldPolicy;
  contextLimits: ProjectionContextLimits;
  interaction: {
    materialSignal: boolean;
    pendingProposalId: string | null;
    canApprovePendingProposal: boolean;
  };
  executableBindings: string[];
  oneAccess?: OneAccessBoundary;
}

export type ProjectionAuthorityGrant = Omit<
  AuthenticatedProjectionContext,
  "tenantId" | "workspaceId" | "principalId" | "hostname"
>;

export interface ProjectionAuthorityPorts {
  authority: {
    resolve(identity: ProjectionIdentity): Promise<ProjectionAuthorityGrant | null>;
  };
  audience: {
    resolve(identity: ProjectionIdentity): Promise<{ hostname: string } | null>;
  };
}

export interface ProjectionIdentity {
  tenantId: string;
  workspaceId: string;
  principalId: string;
}

export type ProjectionContextResolution =
  | { status: "ok"; context: AuthenticatedProjectionContext }
  | { status: "forbidden" }
  | { status: "unavailable" };

export interface ProjectionViewPolicy {
  requiredPermissions: string[];
  requiredEntitlements: string[];
  requiredCapabilities: string[];
  roleRules: string[];
  departmentRules: string[];
  industryScope: "all_authenticated";
  contextRequirement: "none" | "active_entity" | "active_work";
}

export interface ProjectionPolicyOverlay {
  views: Record<string, ProjectionViewPolicy>;
}

export async function resolveAuthenticatedProjectionContext(
  identity: ProjectionIdentity,
  requestOrigin: string,
  ports: ProjectionAuthorityPorts
): Promise<ProjectionContextResolution> {
  let authority: ProjectionAuthorityGrant | null;
  let audience: { hostname: string } | null;
  try {
    [authority, audience] = await Promise.all([
      ports.authority.resolve(identity),
      ports.audience.resolve(identity),
    ]);
  } catch {
    return { status: "unavailable" };
  }
  if (!authority || !audience || !audience.hostname) return { status: "unavailable" };

  const hostname = audience.hostname.trim().toLowerCase().replace(/:\d+$/, "");
  if (requestOrigin) {
    try {
      if (new URL(requestOrigin).hostname.toLowerCase() !== hostname)
        return { status: "forbidden" };
    } catch {
      return { status: "forbidden" };
    }
  }
  return { status: "ok", context: { ...authority, ...identity, hostname } };
}

const GRANT_REQUIRED_KEYS = [
  "roleIds",
  "departmentIds",
  "industryId",
  "policySnapshotId",
  "activeEntityId",
  "activeWorkId",
  "permissions",
  "entitlements",
  "effectiveCapabilities",
  "fieldPolicy",
  "contextLimits",
  "interaction",
  "executableBindings",
] as const;

const GRANT_OPTIONAL_KEYS = ["oneAccess"] as const;

const PROJECTION_KEYS = [
  "providerConfigKey",
  "connectionReference",
  "status",
  "host",
  "scopes",
  "capabilityIds",
  "updatedAt",
] as const;

const ACTIVATION_STATE_KEYS = [
  "resolutionPlane",
  "manifestVersion",
  "source",
  "activatedAt",
  "activatedBindingCount",
  "confirmedConnectionCount",
] as const;

const RESOLUTION_PLANES = new Set(["activated_manifest", "connection_registry", "unavailable"]);

function parseConnectionProjection(value: unknown): OneAccessConnectionProjection | null {
  if (!isExactObject(value, PROJECTION_KEYS)) return null;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.providerConfigKey !== "string" ||
    !candidate.providerConfigKey ||
    typeof candidate.connectionReference !== "string" ||
    typeof candidate.status !== "string" ||
    !isNullableString(candidate.host) ||
    !isStringArray(candidate.scopes) ||
    !isStringArray(candidate.capabilityIds) ||
    !isNullableString(candidate.updatedAt)
  )
    return null;
  return {
    providerConfigKey: candidate.providerConfigKey,
    connectionReference: candidate.connectionReference,
    status: candidate.status,
    host: candidate.host,
    scopes: [...candidate.scopes],
    capabilityIds: [...candidate.capabilityIds],
    updatedAt: candidate.updatedAt,
  };
}

function parseOneAccessBoundary(value: unknown): OneAccessBoundary | null {
  if (
    !isExactObject(value, [
      "confirmedConnections",
      "connectorProjections",
      "hostCapabilities",
      "managedCapabilities",
      "spineCapabilities",
      "activationState",
    ])
  )
    return null;
  const candidate = value as Record<string, unknown>;
  if (
    !Array.isArray(candidate.confirmedConnections) ||
    !Array.isArray(candidate.connectorProjections) ||
    !isStringArray(candidate.hostCapabilities) ||
    !isStringArray(candidate.managedCapabilities) ||
    !isStringArray(candidate.spineCapabilities)
  )
    return null;
  const confirmedConnections: OneAccessConnectionProjection[] = [];
  const connectorProjections: OneAccessConnectionProjection[] = [];
  for (const row of candidate.confirmedConnections) {
    const parsed = parseConnectionProjection(row);
    if (!parsed) return null;
    confirmedConnections.push(parsed);
  }
  for (const row of candidate.connectorProjections) {
    const parsed = parseConnectionProjection(row);
    if (!parsed) return null;
    connectorProjections.push(parsed);
  }
  if (!isExactObject(candidate.activationState, ACTIVATION_STATE_KEYS)) return null;
  const activation = candidate.activationState as Record<string, unknown>;
  if (
    typeof activation.resolutionPlane !== "string" ||
    !RESOLUTION_PLANES.has(activation.resolutionPlane) ||
    !isNullableString(activation.manifestVersion) ||
    !isNullableString(activation.source) ||
    !isNullableString(activation.activatedAt) ||
    !isNonNegativeInteger(activation.activatedBindingCount) ||
    !isNonNegativeInteger(activation.confirmedConnectionCount)
  )
    return null;
  return {
    confirmedConnections,
    connectorProjections,
    hostCapabilities: [...(candidate.hostCapabilities as string[])],
    managedCapabilities: [...(candidate.managedCapabilities as string[])],
    spineCapabilities: [...(candidate.spineCapabilities as string[])],
    activationState: {
      resolutionPlane: activation.resolutionPlane as OneAccessActivationState["resolutionPlane"],
      manifestVersion: activation.manifestVersion,
      source: activation.source,
      activatedAt: activation.activatedAt,
      activatedBindingCount: activation.activatedBindingCount,
      confirmedConnectionCount: activation.confirmedConnectionCount,
    },
  };
}

export function parseProjectionAuthorityGrant(value: unknown): ProjectionAuthorityGrant | null {
  if (!isAllowedObject(value, GRANT_REQUIRED_KEYS, GRANT_OPTIONAL_KEYS)) return null;

  const candidate = value as Record<string, unknown>;
  const arrayKeys = [
    "roleIds",
    "departmentIds",
    "permissions",
    "entitlements",
    "effectiveCapabilities",
    "executableBindings",
  ];
  if (!arrayKeys.every((key) => isStringArray(candidate[key]))) return null;
  if (
    !isNullableString(candidate.industryId) ||
    !isNullableString(candidate.activeEntityId) ||
    !isNullableString(candidate.activeWorkId)
  )
    return null;
  if (typeof candidate.policySnapshotId !== "string" || !candidate.policySnapshotId) return null;
  if (!isExactObject(candidate.fieldPolicy, ["allowedFieldIds", "deniedFieldIds"])) return null;
  const fieldPolicy = candidate.fieldPolicy as Record<string, unknown>;
  if (!isStringArray(fieldPolicy.allowedFieldIds) || !isStringArray(fieldPolicy.deniedFieldIds))
    return null;
  if (
    !isExactObject(candidate.contextLimits, [
      "maxEntities",
      "maxRelationships",
      "relationshipDepth",
      "maxFields",
      "maxContextBytes",
    ])
  )
    return null;
  const contextLimits = candidate.contextLimits as Record<string, unknown>;
  for (const [key, maximum] of Object.entries(MAX_PROJECTION_CONTEXT_LIMITS)) {
    const limit = contextLimits[key];
    if (
      typeof limit !== "number" ||
      !Number.isFinite(limit) ||
      !Number.isInteger(limit) ||
      limit < 0 ||
      limit > maximum
    )
      return null;
  }
  if (
    !isExactObject(candidate.interaction, [
      "materialSignal",
      "pendingProposalId",
      "canApprovePendingProposal",
    ])
  )
    return null;
  const interaction = candidate.interaction as Record<string, unknown>;
  if (
    typeof interaction.materialSignal !== "boolean" ||
    !isNullableString(interaction.pendingProposalId) ||
    typeof interaction.canApprovePendingProposal !== "boolean"
  )
    return null;

  const grant: ProjectionAuthorityGrant = {
    roleIds: [...(candidate.roleIds as string[])],
    departmentIds: [...(candidate.departmentIds as string[])],
    industryId: candidate.industryId as string | null,
    policySnapshotId: candidate.policySnapshotId,
    activeEntityId: candidate.activeEntityId as string | null,
    activeWorkId: candidate.activeWorkId as string | null,
    permissions: [...(candidate.permissions as string[])],
    entitlements: [...(candidate.entitlements as string[])],
    effectiveCapabilities: [...(candidate.effectiveCapabilities as string[])],
    fieldPolicy: {
      allowedFieldIds: [...(fieldPolicy.allowedFieldIds as string[])],
      deniedFieldIds: [...(fieldPolicy.deniedFieldIds as string[])],
    },
    contextLimits: {
      maxEntities: contextLimits.maxEntities as number,
      maxRelationships: contextLimits.maxRelationships as number,
      relationshipDepth: contextLimits.relationshipDepth as number,
      maxFields: contextLimits.maxFields as number,
      maxContextBytes: contextLimits.maxContextBytes as number,
    },
    interaction: {
      materialSignal: interaction.materialSignal,
      pendingProposalId: interaction.pendingProposalId as string | null,
      canApprovePendingProposal: interaction.canApprovePendingProposal,
    },
    executableBindings: [...(candidate.executableBindings as string[])],
  };

  if (candidate.oneAccess !== undefined) {
    const oneAccess = parseOneAccessBoundary(candidate.oneAccess);
    if (!oneAccess) return null;
    grant.oneAccess = oneAccess;
  }

  return grant;
}

function isExactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort())
  );
}

/** Required keys must all be present; optional keys may be present; nothing else. */
function isAllowedObject(
  value: unknown,
  required: readonly string[],
  optional: readonly string[]
): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const allowed = new Set([...required, ...optional]);
  const keys = Object.keys(value);
  return keys.every((key) => allowed.has(key)) && required.every((key) => key in value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function createExplicitProjectionPolicyOverlay(
  manifest: ProjectionManifest
): ProjectionPolicyOverlay {
  const viewPolicies =
    (
      EXPLICIT_VIEW_POLICY_REFERENCES as Record<string, Record<string, ExplicitViewPolicyReference>>
    )[manifest.id] || {};
  const workbookPolicies: Readonly<Record<string, ExplicitViewPolicyReference>> =
    EXPLICIT_WORKBOOK_VIEW_POLICY_REFERENCES[manifest.id] ?? {};
  return {
    views: Object.fromEntries(
      (manifest.views || []).map((view) => [
        view.id,
        policyFromExplicitReference(
          manifest,
          view.workbookSourceId
            ? workbookPolicies[view.id] ?? "context_free"
            : viewPolicies[view.id] || "context_free"
        ),
      ])
    ),
  };
}

function policyFromExplicitReference(
  manifest: ProjectionManifest,
  reference: ExplicitViewPolicyReference
): ProjectionViewPolicy {
  const elevated = reference === "elevated";
  return {
    requiredPermissions: ["work:read", ...(elevated ? ["platform:governance:read"] : [])],
    requiredEntitlements: [
      `${manifest.id}-workbench`,
      ...(elevated ? [`${manifest.id}-governance`] : []),
    ],
    requiredCapabilities: [`${manifest.id}.*`, ...(elevated ? [`${manifest.id}.governance`] : [])],
    roleRules: [
      ...((EXPLICIT_PROJECTION_ROLE_RULES as Record<string, readonly string[]>)[manifest.id] ??
        (manifest.roleRules?.length ? manifest.roleRules : [manifest.id])),
    ],
    departmentRules: DOMAIN_DEPARTMENT_ALIASES[manifest.id] ?? [manifest.id],
    industryScope: "all_authenticated",
    contextRequirement:
      reference === "active_entity"
        ? "active_entity"
        : reference === "active_work"
          ? "active_work"
          : "none",
  };
}

const DOMAIN_DEPARTMENT_ALIASES: Record<string, string[]> = {
  businessops: ["businessops", "operations", "ops"],
  operations: ["operations", "businessops", "ops"],
  founderops: ["founderops", "founder"],
  founder: ["founder", "founderops"],
  "account-success": ["account-success", "cs"],
  cs: ["cs", "account-success"],
  productengineering: ["productengineering", "engineering", "product"],
  engineering: ["engineering", "productengineering", "product"],
  product: ["product", "productengineering", "engineering"],
  ops: ["ops", "it-admin", "operations", "businessops"],
  service: ["service", "support"],
  support: ["support", "service"],
  content: ["content", "marketing"],
  marketing: ["marketing", "content", "campaigns"],
  campaigns: ["campaigns", "marketing"],
  humanresources: ["humanresources", "hr", "people"],
  legal: ["legal"],
  personal: ["personal"],
  finance: ["finance"],
  revops: ["revops"],
  sales: ["sales"],
  "business-intelligence": ["business-intelligence", "bi"],
  "knowledge-management": ["knowledge-management"],
  "technical-account-success": ["technical-account-success"],
  "book-of-records": ["book-of-records"],
};

const EXPLICIT_PROJECTION_ROLE_RULES = {
  founder: ["founder", "executive", "ceo", "coo"],
  sales: ["sales", "ae", "sdr", "sales-manager", "vp-sales"],
  marketing: ["marketing", "content", "demand-gen", "vp-marketing", "cmo"],
  finance: ["finance", "controller", "cfo", "accounting"],
  engineering: ["engineering", "developer", "sre", "vp-engineering", "cto"],
  "account-success": ["account-success", "csm", "strategic-csm", "cs-manager", "vp-cs"],
  "technical-account-success": ["technical-account-success", "tam", "solutions-engineer"],
  "business-intelligence": ["bi", "data-analyst", "data-engineer"],
  campaigns: ["campaigns", "demand-gen", "marketing"],
  "knowledge-management": ["knowledge-management", "technical-writer", "documentation"],
  support: ["support", "support-agent", "support-manager"],
  brandstore: ["brand", "marketing", "design", "creative"],
  "book-of-records": ["admin", "data-steward", "compliance", "governance"],
  orgmemory: ["admin", "data-steward", "compliance", "governance"],
  operations: ["operations", "ops", "coo", "program-manager"],
  businessops: ["operations", "ops", "coo", "program-manager"],
  ops: ["ops", "sre", "devops", "infrastructure", "it-admin"],
} as const;

/**
 * Adapter over the existing PR #128/#130 inventory. It validates the shape and
 * passes the original view/binding arrays through; it does not maintain a
 * second host or view catalogue.
 */
const projectionManifestSource: ProjectionManifestSource = {
  resolveProjectionId(hostname, explicitProjectionId?: string) {
    // 1. Explicit projection ID (highest priority)
    if (explicitProjectionId && (PROJECTION_REGISTRY as Record<string, unknown>)[explicitProjectionId]) {
      return explicitProjectionId;
    }
    // 2. Hostname-based resolution (spineworkspace.com subdomains)
    if (hostname && hostname.endsWith(".spineworkspace.com")) {
      const subdomain = hostname.slice(0, -".spineworkspace.com".length);
      if (subdomain && !subdomain.includes(".")) {
        const fromHost = HOST_TO_PROJECTION[subdomain];
        if (fromHost) return fromHost;
      }
    }
    // 3. No match
    return null;
  },
  getProjection(projectionId) {
    return adaptRegistryProjection(
      projectionId,
      PROJECTION_REGISTRY,
      EXPLICIT_VIEW_POLICY_REFERENCES
    );
  },
};

export function adaptRegistryProjection(
  projectionId: string,
  registry: Record<string, ProjectionManifest>,
  coverage?: Record<string, Record<string, ExplicitViewPolicyReference>>
): ProjectionSourceManifest | null {
  const manifest = registry[projectionId] ?? null;
  if (!manifest) return null;
  // Workbook-only additions must have a reviewed, explicit view policy even
  // for domains that have no full legacy policy coverage ledger yet.
  const workbookPolicies: Readonly<Record<string, ExplicitViewPolicyReference>> =
    EXPLICIT_WORKBOOK_VIEW_POLICY_REFERENCES[projectionId] ?? {};
  for (const view of manifest.views) {
    if (view.workbookSourceId && !isExplicitPolicyReference(workbookPolicies[view.id])) {
      return null;
    }
    if (view.workbookSourceId && !isDeclaredPolicyConsistent(view, workbookPolicies[view.id])) {
      return null;
    }
  }
  if (coverage && coverage[projectionId]) {
    const views = manifest.views || [];
    const live = views.map((v) => v.id).sort();
    const explicit = Object.keys(coverage[projectionId] || {}).sort();
    if (
      new Set(explicit).size !== explicit.length ||
      JSON.stringify(live) !== JSON.stringify(explicit)
    ) {
      return null;
    }
    for (const view of views) {
      const reference = coverage[projectionId][view.id];
      if (!isExplicitPolicyReference(reference) || !isDeclaredPolicyConsistent(view, reference)) {
        return null;
      }
    }
  }
  return adaptProjectionManifest(
    manifest,
    createExplicitProjectionPolicyOverlay(manifest),
    projectionId
  );
}

function isExplicitPolicyReference(value: unknown): value is ExplicitViewPolicyReference {
  return (
    value === "context_free" ||
    value === "active_entity" ||
    value === "active_work" ||
    value === "elevated"
  );
}

function isDeclaredPolicyConsistent(
  view: ProjectionManifest["views"][number],
  reference: ExplicitViewPolicyReference
): boolean {
  const semanticKey = `${view.id}/${view.path}`.toLowerCase();
  if (view.id === "dashboard" || view.path === "dashboard") return reference === "context_free";
  if (/(^|[-/])(governance|approvals?|admin|compliance|risks?)([-/]|$)/.test(semanticKey)) {
    return reference === "elevated";
  }
  if (/(^|[-/])(detail|360)([-/]|$)/.test(semanticKey)) return reference === "active_entity";
  if (view.kind === "canvas") return reference === "active_work";
  if (reference === "active_entity" || reference === "active_work") return Boolean(view.entity);
  return true;
}

function getEngine(env: Env): ProjectionEngine {
  // Inject the pooled Spine reader (Hyperdrive → Neon over TCP) so the shared
  // projection-engine package stays free of any DB driver dependency.
  const engineEnv = env.HYPERDRIVE
    ? {
        ...env,
        SPINE_ENTITY_READER: createHyperdriveSpineEntityReader(env.HYPERDRIVE),
        // Canonical KPI observations (spine.kpi_records) for Business Context.
        getCanonicalKpiRecords: createHyperdriveKpiRecordReader(env.HYPERDRIVE),
      }
    : env;
  return new ProjectionEngine(engineEnv, projectionManifestSource);
}

/** Route /api/v1/projections/* after Gateway authentication has completed. */
export async function routeProjectionRequest(
  request: Request,
  env: Env,
  authenticated?: AuthenticatedProjectionContext
): Promise<Response> {
  if (!authenticated) {
    return json({ error: "AUTHENTICATED_CONTEXT_REQUIRED" }, 401);
  }

  const url = new URL(request.url);
  const path = url.pathname.replace("/api/v1/projections", "");
  const requestedViewPath = url.searchParams.get("view") ?? "";
  // Domain = projection REQUEST (product topology): `?projection=` / `?domain=`
  // > `x-spine-domain` (or web host hint) > the session's audience host. The
  // request feeds projection compilation only; One Access grants decide.
  const requestedDomain = requestedDomainFromRequest(request, {
    param: url.searchParams.get("projection"),
    host: authenticated.hostname,
  });
  if (requestedDomain.domain !== null) {
    // Deny without leaking context: no profile, dimensions, workbench state or
    // hint whether the domain exists. Internal-company domains never resolve
    // for customer tenants, whatever their grants say.
    if (requestedDomain.internalOnly && !isInternalCompanyTenant(env, authenticated.tenantId)) {
      return domainNotPermitted();
    }
    if (!matchesTrustedDepartment(requestedDomain.domain, authenticated.departmentIds)) {
      return domainNotPermitted();
    }
  }
  const pathDomain = /^\/(?:compose|department)\/([^/]+)\/?$/.exec(path)?.[1];
  // A path is an additional department boundary, not a separate source of
  // projection permissions. Conflicting explicit selectors cannot mix roles.
  if (pathDomain && requestedDomain.source !== "host" && requestedDomain.domain !== null && resolveRequestedDomain({ param: pathDomain }).domain !== requestedDomain.domain) {
    return json({ error: "DOMAIN_CONTEXT_CHANGED" }, 409);
  }
  const explicitProjection = requestedDomain.source === "host" ? undefined : requestedDomain.domain ?? undefined;
  const projectionRequest = buildProjectionRequest(authenticated, requestedViewPath, explicitProjection);
  const authority = toProfileAuthority(authenticated);
  authority.permissions = permissionsForDomain(authority.permissions, requestedDomain.domain);
  const engine = getEngine(env);

  try {
    if (path === "/profile" || path === "/profile/") {
      const profile = engine.resolveProfile(projectionRequest, authority);
      const { state } = await resolveWorkbenchState(
        (env as { DB?: EntryDb }).DB,
        authenticated.tenantId
      );
      return json(
        { profile, ...workbenchStateFields(state, profile.emptyState?.nextActions) },
        profile.status === "unconfigured" ? 404 : 200
      );
    }

    if (path === "/morning-context" || path === "/morning-context/") {
      return await withDomainEvidenceBoundary(env.DB, authenticated, request, async () =>
        json(await engine.morningContext(projectionRequest))
      );
    }

    if (path.startsWith("/entity360/")) {
      const entityId = path.replace("/entity360/", "").replace(/\/$/, "");
      if (!entityId) return json({ error: "Missing entity ID" }, 400);
      return await withDomainEvidenceBoundary(env.DB, authenticated, request, async () =>
        json(await engine.entity360({ ...projectionRequest, entityId }))
      );
    }

    if (path === "/inbox" || path === "/inbox/") {
      return await withDomainEvidenceBoundary(env.DB, authenticated, request, async () =>
        json(await engine.inbox(projectionRequest))
      );
    }

    if (path.startsWith("/compose/") || path.startsWith("/department/")) {
      const requestedDepartment = path.replace(/^\/(compose|department)\//, "").replace(/\/$/, "");
      if (!requestedDepartment) return json({ error: "Missing department" }, 400);
      if (!matchesTrustedDepartment(requestedDepartment, authenticated.departmentIds)) {
        return json({ error: "DEPARTMENT_NOT_PERMITTED" }, 403);
      }
      const deadlineMs = composeDeadlineMs(env);
      const result = await withProjectionDeadline(engine.compose(projectionRequest, authority), deadlineMs);
      const { state } = await withProjectionDeadline(
        resolveWorkbenchState((env as { DB?: EntryDb }).DB, authenticated.tenantId),
        deadlineMs
      );
      const emptyState = (result as { workbench?: { profile?: { emptyState?: { nextActions?: string[] } } } })
        .workbench?.profile?.emptyState;
      return json({
        ...result,
        ...workbenchStateFields(state, emptyState?.nextActions),
        ...(emptyState ? { empty_state: emptyState } : {}),
      });
    }

    if (path === "/governance/board" || path === "/governance/board/") {
      const result = await withProjectionDeadline(
        engine.compose(projectionRequest, authority),
        composeDeadlineMs(env)
      );
      return json({
        governance: result.workbench.governance,
        capabilities: result.workbench.capabilities,
        readiness: result.workbench.readiness,
        profile: result.workbench.profile,
        generatedAt: new Date().toISOString(),
      });
    }

    if (path === "/context-bundle" || path === "/context-bundle/") {
      const payload =
        request.method === "POST"
          ? ((await request.json().catch(() => null)) as {
              domain?: unknown;
              workId?: unknown;
              sourceVersion?: unknown;
              freshnessSlaSeconds?: unknown;
              dependencies?: unknown;
            } | null)
          : null;
      const requestedBundleDomain =
        typeof payload?.domain === "string" && payload.domain.trim()
          ? payload.domain.trim()
          : explicitProjection ?? authenticated.departmentIds[0] ?? "platform";
      if (
        requestedBundleDomain !== "platform" &&
        !matchesTrustedDepartment(requestedBundleDomain, authenticated.departmentIds)
      ) {
        return domainNotPermitted();
      }
      const freshnessSlaSeconds =
        typeof payload?.freshnessSlaSeconds === "number" && payload.freshnessSlaSeconds > 0
          ? Math.min(payload.freshnessSlaSeconds, 86_400)
          : 300;
      const sourceVersion =
        typeof payload?.sourceVersion === "string" && payload.sourceVersion.trim()
          ? payload.sourceVersion.trim()
          : "spine-base-v1";
      const dependencies =
        Array.isArray(payload?.dependencies) && payload.dependencies.every((d) => typeof d === "string")
          ? [...new Set(payload.dependencies as string[])].sort()
          : [
              `spine.entities:${authenticated.tenantId}:${requestedBundleDomain}`,
              `context.frame:${authenticated.workspaceId}`,
            ];
      const now = new Date();
      const generatedAt = now.toISOString();
      const expiresAt = new Date(now.getTime() + freshnessSlaSeconds * 1000).toISOString();
      const seed = [
        authenticated.tenantId,
        authenticated.workspaceId,
        requestedBundleDomain,
        sourceVersion,
        authenticated.policySnapshotId,
        dependencies.join(","),
      ].join("|");
      let hash = 0x811c9dc5;
      for (let i = 0; i < seed.length; i += 1) {
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
      }
      const fingerprint = (hash >>> 0).toString(16).padStart(8, "0");

      return json({
        ok: true,
        bundle: {
          contractVersion: "2026-11-28.context-bundle.v1",
          bundleId: `ctxb_${fingerprint}`,
          tenantId: authenticated.tenantId,
          workspaceId: authenticated.workspaceId,
          domain: requestedBundleDomain,
          actorId: authenticated.principalId,
          workId: typeof payload?.workId === "string" ? payload.workId : authenticated.activeWorkId ?? null,
          sourceVersion,
          freshnessSlaSeconds,
          generatedAt,
          expiresAt,
          invalidationCheckpoint: `cp:${sourceVersion}:${fingerprint}`,
          dependencies,
          surfaces: ["platform", "agentic-home", "mcp", "workbench"],
          provenance: {
            owner: "services/projection",
            gatewayResolved: true,
            policySnapshotId: authenticated.policySnapshotId,
            authoritative: true,
          },
        },
      });
    }

    return json({ error: "Unknown projection" }, 404);
  } catch (error) {
    if (error instanceof ProjectionCompositionError) {
      return projectionCompositionErrorResponse(error);
    }
    if (error instanceof ProjectionDeadlineError) {
      console.error(`[gateway.projections${path}] composition deadline exceeded after ${error.deadlineMs}ms`);
      return json({ error: "PROJECTION_TIMEOUT" }, 504);
    }
    return internalErrorResponse(`gateway.projections${path}`, error, request, {
      error: "Projection failed",
    });
  }
}

/** Default wall-clock budget for one composition (all upstream reads included). */
export const DEFAULT_COMPOSE_DEADLINE_MS = 15_000;

class ProjectionDeadlineError extends Error {
  constructor(readonly deadlineMs: number) {
    super("PROJECTION_TIMEOUT");
    this.name = "ProjectionDeadlineError";
  }
}

function composeDeadlineMs(env: Env): number {
  const raw = Number((env as { PROJECTION_COMPOSE_DEADLINE_MS?: string | number }).PROJECTION_COMPOSE_DEADLINE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_COMPOSE_DEADLINE_MS;
}

/**
 * Bound a composition by a timer. A dependency that never settles (stalled
 * socket, cross-request I/O) would otherwise be cancelled by the Workers
 * runtime as "code had hung" — an HTML 500 outside every JSON error path.
 * The pending timer keeps the request alive long enough to answer in JSON.
 */
function withProjectionDeadline<T>(promise: Promise<T>, deadlineMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProjectionDeadlineError(deadlineMs)), deadlineMs);
  });
  return Promise.race([promise, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function projectionCompositionErrorResponse(error: ProjectionCompositionError): Response {
  const statusByCode: Record<ProjectionCompositionError["code"], number> = {
    PROJECTION_AUTHORITY_REQUIRED: 401,
    PROJECTION_UNCONFIGURED: 404,
    PROJECTION_SHARED_SURFACE: 404,
    PROJECTION_INVALID_VIEW: 400,
    PROJECTION_FORBIDDEN_VIEW: 403,
    PROJECTION_CONTEXT_BUDGET_EXCEEDED: 413,
  };
  return json(
    {
      error: error.code,
      ...(error.profile && error.code !== "PROJECTION_CONTEXT_BUDGET_EXCEEDED"
        ? { profile: error.profile }
        : {}),
    },
    statusByCode[error.code]
  );
}

function buildProjectionRequest(
  authenticated: AuthenticatedProjectionContext,
  requestedViewPath: string,
  explicitProjection?: string
): ProjectionRequest {
  // When an explicit projection ID is provided (from /workspace/work/{projection}/{view}),
  // synthesize a hostname that the resolver can map to the right projection.
  // This allows local dev (localhost) to resolve projections that normally
  // require *.spineworkspace.com hostnames.
  const hostname = explicitProjection
    ? `${explicitProjection}.spineworkspace.com`
    : authenticated.hostname;

  return {
    tenantId: authenticated.tenantId,
    workspaceId: authenticated.workspaceId,
    principalId: authenticated.principalId,
    hostname,
    roleIds: [...authenticated.roleIds],
    departmentIds: [...authenticated.departmentIds],
    industryId: authenticated.industryId,
    activeEntityId: authenticated.activeEntityId ?? null,
    activeWorkId: authenticated.activeWorkId ?? null,
    policySnapshotId: authenticated.policySnapshotId,
    requestedViewPath,
  };
}

function toProfileAuthority(authenticated: AuthenticatedProjectionContext) {
  return {
    permissions: [...authenticated.permissions],
    entitlements: [...authenticated.entitlements],
    effectiveCapabilities: [...authenticated.effectiveCapabilities],
    fieldPolicy: {
      allowedFieldIds: [...authenticated.fieldPolicy.allowedFieldIds],
      deniedFieldIds: [...authenticated.fieldPolicy.deniedFieldIds],
    },
    contextLimits: { ...authenticated.contextLimits },
    interaction: { ...authenticated.interaction },
    executableBindings: [...authenticated.executableBindings],
    ...(authenticated.oneAccess ? { oneAccess: authenticated.oneAccess } : {}),
  };
}

export function adaptProjectionManifest(
  manifest: ProjectionManifest | null,
  overlay?: ProjectionPolicyOverlay,
  projectionId?: string
): ProjectionSourceManifest | null {
  if (!manifest || !overlay || !Array.isArray(manifest.views)) return null;
  if (manifest.views.some((view) => !view.id || !view.path || !view.kind || !view.entity)) {
    return null;
  }
  if (manifest.views.some((view) => !overlay.views[view.id])) return null;
  if (manifest.views.some((view) => !isProjectionViewPolicy(overlay.views[view.id]))) return null;
  const targetId = projectionId || manifest.id;
  return {
    ...manifest,
    id: targetId,
    views: manifest.views.map((view) => {
      const policy = overlay.views[view.id];
      return {
        ...view,
        requiredPermissions: [...policy.requiredPermissions],
        requiredEntitlements: [
          `${targetId}-workbench`,
          ...(policy.requiredEntitlements.some((e) => e.endsWith("-governance"))
            ? [`${targetId}-governance`]
            : []),
        ],
        requiredCapabilities: [`${targetId}.*`],
        roleRules: [...policy.roleRules],
        departmentRules: [targetId, ...policy.departmentRules],
        industryRules: [],
        contextRequirement: policy.contextRequirement,
      };
    }),
  } as unknown as ProjectionSourceManifest;
}

function isProjectionViewPolicy(value: unknown): value is ProjectionViewPolicy {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (
    !isExactObject(candidate, [
      "requiredPermissions",
      "requiredEntitlements",
      "requiredCapabilities",
      "roleRules",
      "departmentRules",
      "industryScope",
      "contextRequirement",
    ])
  )
    return false;
  for (const key of [
    "requiredPermissions",
    "requiredEntitlements",
    "requiredCapabilities",
    "roleRules",
    "departmentRules",
  ]) {
    if (!isStringArray(candidate[key]) || (candidate[key] as string[]).length === 0) return false;
  }
  return (
    candidate.industryScope === "all_authenticated" &&
    ["none", "active_entity", "active_work"].includes(candidate.contextRequirement as string)
  );
}

function normalizeDepartmentToken(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-");
}

function departmentAliasSet(token: string): Set<string> {
  const normalized = normalizeDepartmentToken(token);
  const aliases = DOMAIN_DEPARTMENT_ALIASES[normalized] ?? [normalized];
  return new Set(aliases.map(normalizeDepartmentToken));
}

/** Exported for unit coverage — compose/authorize path uses the same rule. */
export function matchesTrustedDepartment(
  requested: string,
  trusted: readonly string[]
): boolean {
  const requestedSet = departmentAliasSet(requested);
  return trusted.some((department) => {
    const trustedSet = departmentAliasSet(department);
    for (const alias of requestedSet) {
      if (trustedSet.has(alias)) return true;
    }
    return false;
  });
}

/** Unauthorized domain: a bare 403 that never echoes the domain or any projection context. */
export function domainNotPermitted(): Response {
  return new Response(JSON.stringify({ error: "DOMAIN_NOT_PERMITTED" }), {
    status: 403,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

/** Universal entry: explicit Workbench state on every projection response. */
function workbenchStateFields(state: WorkbenchState | null, extraActions?: readonly string[]) {
  return {
    workbench_state: state,
    next_actions: [...new Set([...(extraActions ?? []), ...nextActionsFor(state)])],
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-correlation-id",
    },
  });
}
