import { handlePersonalContinuityGateway } from "./personal-continuity";
import { handlePlatformClosureRoute } from "./platform-closure-routes";
import { readBuildMarker, type BuildMarkerEnv } from "@spineworkspace/contracts";
import { SQL_ACTIVE_MEMBERSHIP_TENANT } from "./active-tenant";
/**
 * SpineWorkspace Gateway - Single Entry Point (KT Note §5.2)
 *
 * The Gateway is the SOLE entry point for ALL requests into the workspace.
 *
 * KT NOTE: "The Gateway is the single entry point. It validates JWTs, resolves
 * tenant context, injects trusted headers like tenant and user identity, applies
 * rate limiting and policy, and routes requests to the correct service."
 *
 * ARCHITECTURE LAYERS (KT Note §3):
 *
 * Experience → Gateway → Workspace Runtime → External Connectivity → Data Plane → SSOT/Spine
 *
 * ROUTING TABLE:
 *
 * - CONNECTOR:     Loader + MCP-connector + Store (External Connectivity)
 * - PIPELINE:      Normalizer + Spine-v2 (Data Plane / SSOT)
 * - INTELLIGENCE:  Think + Act + Govern + Agents (Cognitive Layer)
 * - KNOWLEDGE:     Knowledge Service (Context/Evidence)
 * - BFF:           Workflow (Workspace Runtime / Backend-for-Frontend)
 *
 * SECURITY ENFORCEMENTS:
 * - JWT validation on all routes
 * - x-tenant-id header injection (resolved from JWT)
 * - Rate limiting via RATE_LIMITS KV
 * - CORS policy enforcement
 * - Webhook signature verification (per-provider)
 *
 * NO BYPASS POLICY:
 * - No service can be reached directly except through Gateway
 * - All service bindings are internal to Gateway only
 * - Webhooks are verified and routed through webhook-ingress
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import {
  resilientFetch,
  probeService,
  modelSwitchFetch,
  DEFAULT_MODEL_CHAIN,
} from "./lib/resilience";
import { proxyContinuityRunRead } from "./continuity-run-proxy";
import { handleOnboardingSchema } from "./onboarding-schema";
import { handleOnboardingActivation } from "./onboarding-activation";
import { ACTIVATION_SOURCES_PATH, handleActivationRunRequest } from "./activation-run";
import { activationConnectionPorts } from "./activation-sources";
import { readActivationHydrationCoverage } from "./activation-hydration";
import { hopContextInvalidation } from "./context-invalidate";
import { routeWorkspaceHttp } from "./workspace-http";
import { configuredProjectionAudience } from "./projection-audience";
import { neonAuthBaseUrlFromEnv, SQL_PRINCIPAL_MATCH, workbenchProjectionInitFrame } from "@spineworkspace/types";
import {
  findTenantPrimaryWorkspaceId,
  ensurePrimaryWorkspace,
  listPrincipalMemberships,
  provisionExternalWorkspace,
} from "./external-workspace";
import { signJWT, verifyJWT, descopeIssuerProjectId, PUBLIC_JWK } from "./lib/jwt";
import { internalErrorResponse } from "./lib/safe-error";
import {
  routeWorkspaceSpineRequest,
  getConnectorCatalog,
  getSpineEntities,
} from "./workspace-spine";
import {
  resolveAuthenticatedProjectionContext,
  parseProjectionAuthorityGrant,
  routeProjectionRequest,
  type AuthenticatedProjectionContext,
  type ProjectionAuthorityPorts,
} from "./projections";
import { handleTwinHandoff } from "./twin-handoff";
import { routeAuthRequest } from "./auth";
import { applicationAuthConfig } from "./application-auth-config";
import { routeIntegrationRequest, handleNangoCallback } from "./integrations";
import { handleCapabilityStatusRequest } from "./capability-status";
import type { VerifiedPrincipal } from "./descope-auth";
import { resolveIdentityPrincipal } from "./identity-principal";
import { profileFromMembershipRows } from "./tenant-membership-profile";
import { ensureVerifiedTenantMembership } from "./tenant-membership-sync";
import { descopeCallback, descopeCallbackHealth } from "./descope-callback";
import {
  getActivatedWorkbenchRuntimeEvidence,
  routeWorkbenchCapabilityRequest,
} from "./workbench-capabilities";
import {
  resolveConnectedEcosystemEvidence,
  routeConnectedEcosystemRequest,
} from "./connected-ecosystem";
import { routeWorkbenchMcpPoolRequest } from "./workbench-mcp-pool";
import { routeTemplateInstanceRequest } from "./template-instances";
import { gatewayResolutionBoundary } from "./canonical-resolution";
import { routeInitialData } from "./initial-data";
import { routeHostExecutionRequest } from "./host-execution";
import { routeTwinProposalRequest } from "./twin-proposal";
import { getPluginManifest } from "./ai-plugin-marketplace";
import {
  isPlatformDiscoveryPath,
  platformDiscoveryOptionsResponse,
  routePlatformDiscoveryRequest,
} from "./platform-catalog";
import { handleWorkspaceDiscovery } from "./platform-discovery";
import {
  contextConfigPinFromEnv,
  deriveContextPermissions,
  routeContextFetchRequest,
  routeContextTracesRequest,
} from "./context-fetch";
import {
  buildEntryDecision,
  contextEmptyStateResponse,
  ensureBaseWorkbench,
  nextActionsFor,
  resolveWorkbenchState,
  routeManualWorkRequest,
} from "./universal-entry";
import {
  fieldPolicyForRole,
  isInternalCompanyTenant,
  requestedDomainFromRequest,
  roleGrantFor,
} from "./domain-grants";
import { workProfileFromMetadata } from "@spineworkspace/workbench-config";
import {
  applyCorsHeaders,
  applyPublicFormCors,
  corsPreflight,
  ensureCredentialedCors,
  isPublicFormPath,
  parseAllowedOrigins,
  publicFormPreflight,
  resolveCorsOrigin,
  withAllowlistedCors,
} from "./cors-policy";
import {
  ensureEffectiveConfigBoot,
  effectiveConfigBootBlocksTraffic,
  getEffectiveConfigBootState,
  resolveIdentityProjectIdForRuntime,
} from "./effective-config-boot";
import { buildSessionContext } from "./session-context";
import { routeTwinMachineContextFetch } from "./twin-machine-context";
import { accessLevelForRole, stripClientTrustHeaders } from "./trust-headers";
import {
  authorityDenialResponse,
  resolveRequestAuthority,
  type AuthorityOk,
} from "./request-authority";
import { persistManualWorkCanonical } from "./canonical-registration";
import { COMPOSIO_PROVIDER_PATH, MANAGED_PROVIDER_PATH, routeManagedProviders } from "./managed-provider-connections";
import { scheduleCanonicalTenantRegistration } from "./canonical-registration-intent";
import { handleContinuityStatus } from "./continuity-status";
import { knowledgeSearchRequest } from "./knowledge-search-request";
import { handleWorkspaceApprovalReview } from "./workspace-approval-review";
import { handleWorkspaceApprovalWorkflow } from "./workspace-approval-workflow";
import { handlePipelineConsoleGateway } from "./pipeline-console";
import { handleGovernanceConsoleGateway } from "./governance-console";
import { handleControlConsoleGateway } from "./control-console";
import { handleContextGraphGateway } from "./context-graph";
import { handleAgentRuntimeStatus } from "./agent-runtime-status";
import { handleAgentRegistryGateway } from "./agent-registry";
import { handleDataQualityGateway } from "./data-quality";
import { handleIntelligenceConsoleGateway, handleWorkspaceTwinChat, handleWorkspaceTwinOperation } from "./intelligence-console";
import { handleConfigurationLifecycleGateway } from "./configuration-lifecycle";
import { handleMcpInventory, type McpDiscoveryBinding } from "./mcp-inventory";
import { handleMcpRegistryManagement } from "./mcp-pool-management";
import { handleUnifiedRegistryGateway } from "./unified-registry-gateway";
import { handleContinuityConsoleGateway } from "./continuity-console";
import { handleOperatorReconciliationGateway } from "./operator-reconciliation";
import { handlePersonalActivation } from "./personal-activation";
import { handleInvitationEntry } from "./invitation-entry";
import { handleMembershipRecoveryEntry } from "./membership-recovery-entry";
import { handleAccessGrantsGateway } from "./access-grants";
import {
  deriveHandoffCredential,
  handleHandoffIssue,
  handleHandoffRedeem,
  handoffAudiences,
} from "./auth-handoff";
import { d1HandoffStore } from "@spineworkspace/session";
import { handleApiKeysGateway, handleApiKeyAccessGateway } from "./api-keys";
import { handleRegistryConsoleGateway } from "./registry-console";
import { handleDomainRolesGateway } from "./domain-roles";
import { enforceDomainAccess, isDomainAccessControlledPath } from "./domain-access-enforcement";
import { isLegacyBusinessTarget, withDomainEvidenceBoundary } from "./domain-evidence-boundary";
import { handleDeveloperConsole, type DeveloperDeliveryBinding } from "./developer-console";
import { isManagedConnectionIntentPath, routeManagedConnectionIntents } from "./managed-connection-intents";
import {
  isConnectServicePath,
  isOrganizationInstallationPath,
  organizationInstallationConfig,
  routeConnectService,
  routeOrganizationInstallations,
  syncIntervalMs,
} from "./organization-installations";
import { vercelOidcPolicy, verifyVercelServiceToken } from "./vercel-oidc";
import { routeConnectionRegistry } from "./connection-registry";
import { CONNECTION_REGISTRY_PATH } from "@spineworkspace/contracts";
import { PERSONAL_HUBSPOT_GRANTS, routePersonalHubSpotCompany } from "./personal-hubspot-company";
import { HUBSPOT_ADOPTION_PATH, routeHubSpotAdoption } from "./hubspot-adoption";
import { resolveAuthHostBrowserRedirect } from "./auth-host-browser-entry";
import {
  injectTraceContextToHeaders,
  resolveMultiTenantTraceContext,
} from "@spineworkspace/context-contracts";

function oauthVerifyKey(env: Env): JsonWebKey | undefined {
  if (!env.OAUTH_PUBLIC_JWK) return undefined;
  try {
    return JSON.parse(env.OAUTH_PUBLIC_JWK) as JsonWebKey;
  } catch {
    return undefined;
  }
}

// Explicit principal authority takes precedence over historical membership ids.
const SQL_VERIFIED_TENANT_PRINCIPAL_MATCH = "tenant_id = ? AND (principal_id = ? OR (id = ? AND COALESCE(principal_id, '') = ''))";

export interface Env {
  // D1 Database (auth + tenant resolution)
  DB: D1Database;
  // Consolidated downstream Workers (v3.6: 5 external)
  CONNECTOR: Fetcher;
  /** Public 19-tool Spine MCP / semantic continuity boundary. */
  MCP_CONNECTOR: Fetcher;
  /**
   * Optional catalog address for Spine Network MCP. Production omits this and
   * uses the published endpoint. Local dev sets it to the local MCP server.
   */
  SPINE_NETWORK_MCP_URL?: string;
  CONNECTOR_SYNC?: Fetcher;
  PIPELINE: Fetcher;
  /** Only the three private, authenticated memory-review operations. */
  PIPELINE_MEMORY_REVIEW?: Fetcher;
  INTELLIGENCE: Fetcher;
  KNOWLEDGE: Fetcher;
  /** Bounded Active Context Bundle service; callable only through this Gateway. */
  CONTEXT_FETCH?: Fetcher;
  BFF: Fetcher;
  AGENT_RUNTIME: Fetcher;
  /** Canonical Spine service; it owns the authenticated Neon Workbench boundary. */
  SPINE?: Fetcher;
  MCP_POOL?: Fetcher;
  /**
   * Opt-in shared secret for the MCP Pool / Registry bearer guard.
   * Provisioned via `wrangler secret put MCP_POOL_API_KEY`.
   */
  MCP_POOL_API_KEY?: string;
  /** Isolated engineering Dev MCP worker (`services/dev-mcp`). */
  DEV_MCP?: Fetcher;
  DEV_MCP_INGRESS_SECRET?: string;
  PLATFORM_OPERATOR_TENANT_ID?: string;
  DEV_ALLOWED_TENANTS?: string;
  /**
   * MarketplaceInstallation state machine. Owns the governed onboarding
   * sequence for every entry channel:
   *   initiated → identity_required → workspace_required → consent_required
   *            → binding → hydrating → active
   * Installation state must never be written as generic Spine table CRUD;
   * `consent_required` is a governance gate and only this service enforces it.
   */
  MARKETPLACE_INSTALLATION?: Fetcher;
  // Real-time Webhook Ingress
  WEBHOOK_INGRESS?: Fetcher; // Webhook ingestion and real-time broadcasting
  // KV
  RATE_LIMITS: KVNamespace;
  /** Authenticated traffic throttle; native counters tolerate concurrent panel reads. */
  TENANT_RATE_LIMITER?: RateLimit;
  SESSIONS: KVNamespace;
  /** Connector install/runtime status + installation-id→tenant mappings (shared) */
  CONNECTOR_STATUS?: KVNamespace;
  SIGNAL_CACHE?: KVNamespace;
  METRICS?: KVNamespace;
  OAUTH_STATE_KV?: KVNamespace;
  // @deprecated Supabase removed from gateway code paths (DECISION 22). Retained
  // optionally only for legacy test mocks; no live gateway code reads these.
  FORTRESS_DATABASE_URL?: string;
  FORTRESS_DATABASE_AUTH_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  /**
   * Route-scoped CORS allowlist for the two PUBLIC form routes only
   * (`POST /api/v1/public/contact`, `POST /api/v1/public/newsletter`).
   * Comma-separated exact origins (e.g. the marketing site). These origins get
   * a credential-less CORS grant on those routes ONLY — never on any other
   * route, and never with Access-Control-Allow-Credentials. Distinct from
   * ALLOWED_ORIGINS (app origins, credentialed, every route). Empty disables
   * the public-form grant entirely (rollback). */
  PUBLIC_FORM_ORIGINS?: string;
  /** Deployment's token issuer — defaults to https://auth.spineworkspace.com. */
  AUTH_ISSUER?: string;
  /** Deployment's token audience — defaults to https://app.spineworkspace.com. */
  AUTH_AUDIENCE?: string;
  /** Native MCP OAuth authority, distinct from the app session audience. */
  OAUTH_ISSUER?: string;
  OAUTH_RESOURCE?: string;
  /** Deployment's Customer Zero email domain — defaults to spineworkspace.com. */
  CUSTOMER_ZERO_DOMAIN?: string;
  HUBSPOT_WEBHOOK_SECRET?: string;
  SALESFORCE_WEBHOOK_SECRET?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string | { get(): Promise<string> };
  RAZORPAY_WEBHOOK_SECRET?: string;
  /** Slack app signing secret for webhook signature verification (Slack = connection layer for AIs, tools, connectors) */
  SLACK_SIGNING_SECRET?: string;
  ENABLE_SIGNALS?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  NANGO_SECRET_KEY?: string | { get(): Promise<string> };
  FOLDER_WATCHER?: Fetcher;

  HUB_CONTROLLER: Fetcher;
  ADMIN: Fetcher;
  BILLING: Fetcher;
  TENANTS: Fetcher;
  /** Authenticated membership/policy/billing/capability/field authority aggregate. */
  PROJECTION_AUTHORITY?: Fetcher;
  /** Session/ingress-bound operational hostname audience. */
  PROJECTION_AUDIENCE?: Fetcher;
  /**
   * When `"true"`, missing PROJECTION_* service bindings may invoke co-hosted
   * AuthorityResolver / AudienceResolver entrypoints in-process (local dev only).
   * Production deployments must leave this unset and bind PROJECTION_* explicitly.
   */
  PROJECTION_INLINE_RESOLVERS?: string;
  // Orchestration and infrastructure services
  GOVERN?: Fetcher;
  HERMES?: Fetcher;
  AGENT_REGISTRY?: Fetcher;
  CONTINUITY?: Fetcher;
  LOADER?: Fetcher;
  STORE?: Fetcher;
  SIGNALS?: Fetcher;
  TELEMETRY?: Fetcher;
  TWIN_ORCHESTRATOR?: Fetcher;
  INTEGRATION_MANAGEMENT_MCP?: Fetcher;
  PROVIDER_MANAGEMENT_MCP?: Fetcher;
  SCHEMA_AI?: Fetcher;
  /** Shared secret for schema-ai /schema/versions/* (must match schema-ai's value). */
  SCHEMA_AI_INTERNAL_TOKEN?: string;
  TASK_MANAGEMENT?: Fetcher;
  OAUTH_PRIVATE_KEY?: string | { get(): Promise<string> };
  OAUTH_HS256_SECRET?: string | { get(): Promise<string> };
  /** Optional RS256 verify override (JSON JWK); tests/dev only — prod uses PUBLIC_JWK. */
  OAUTH_PUBLIC_JWK?: string;
  /** Shared with mcp-connector to authenticate Gateway-forwarded identity headers. */
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
  HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT?: string;
  MANAGED_CONNECTION_ENVIRONMENT?: string;
  HUBSPOT_APPROVED_CONNECTIONS?: string;
  /** Scoped Pipeline admission for organization installation records (producer only). */
  PIPELINE_QUEUE?: Queue;
  /** Vercel OIDC service identity for the Vercel `connect` runtime; all required, or the surface fails closed. */
  VERCEL_OIDC_ISSUER?: string;
  CONNECT_SERVICE_AUDIENCE?: string;
  CONNECT_SERVICE_SUBJECTS?: string;
  VERCEL_CONNECT_PROJECT_ID?: string;
  VERCEL_CONNECT_OWNER_ID?: string;
  /** Operator configuration for organization installations; never browser input. */
  CONNECT_OPERATOR_TENANT_ID?: string;
  CONNECT_GITHUB_CONNECTOR_UID?: string;
  CONNECT_GITHUB_OPERATOR_INSTALLATION_ID?: string;
  CONNECT_SYNC_INTERVAL_MINUTES?: string;
  /** Context-only HMAC key; never shared with MCP or other Gateway routes. */
  CONTEXT_FETCH_ASSERTION_SECRET?: string | { get(): Promise<string> };
  /** Must match Tenants' CONTEXT_GATEWAY_ASSERTION_SECRET; no browser credentials. */
  TENANTS_GATEWAY_ASSERTION_SECRET?: string | { get(): Promise<string> };
  DEVELOPER_DELIVERY?: DeveloperDeliveryBinding;
  DEVELOPER_WEBHOOK_ENCRYPTION_KEY?: string | { get(): Promise<string> };
  DEVELOPER_WEBHOOK_ALLOWED_ORIGINS?: string;
  MCP_DISCOVERY?: McpDiscoveryBinding;
  MCP_DISCOVERY_ALLOWED_ORIGINS?: string;
  ENVIRONMENT?: string;
  APP_URL?: string;
  TENANT0_ENDPOINTS?: DurableObjectNamespace<any>;
  /** Neon Auth issuer. JWKS is `${NEON_AUTH_URL}/.well-known/jwks.json`. */
  NEON_AUTH_URL?: string;
  /** Same setting as NEON_AUTH_URL. Accepted so existing env names keep working. */
  NEON_AUTH_BASE_URL?: string;
  /** Descope project id. Product sessions do not use it. */
  DESCOPE_PROJECT_ID?: string;
  /** Identity-provider project id alias used by the generic auth-provider branch. */
  AUTH_PROVIDER_PROJECT_ID?: string;
  /** JSON bundle from fabric:compile (bundle.json) — shadow/compiled boot (G-22). */
  EFFECTIVE_CONFIG_JSON?: string;
  EFFECTIVE_CONFIG_KV?: KVNamespace;
  ENV_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_SHA?: string;
  /** `compiled` = fail closed on missing/invalid pin; default `legacy` = shadow only. */
  EFFECTIVE_CONFIG_AUTHORITY?: string;
  /** When `"true"`, boot may load the fabric-compile embedded bundle. */
  EFFECTIVE_CONFIG_USE_EMBEDDED?: string;
  /** Bound Twin service principal — never derived from a missing header. */
  TWIN_SERVICE_PRINCIPAL_ID?: string;
  /** Descope management key for server-side session validation. */
  DESCOPE_MANAGEMENT_KEY?: string | { get(): Promise<string> };
  /** Clerk secret key for server-side session validation. */
  CLERK_SECRET_KEY?: string | { get(): Promise<string> };
  /** Clerk JWT verification SPKI public key, issuer, JWKS URL, API URL, and authorized parties. */
  CLERK_JWT_KEY?: string | { get(): Promise<string> };
  CLERK_ISSUER?: string;
  CLERK_API_URL?: string;
  CLERK_JWKS_URL?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
  /** Hyperdrive pool to the Neon Business Context Spine (TCP Postgres). */
  HYPERDRIVE?: Hyperdrive;
  CANONICAL_REGISTRATION_TARGET?: string;
  /**
   * Comma-separated tenant ids of the internal company (IW). Only these may
   * ever be served internal-only domains (brandstore, orgmemory, docs, admin…).
   * Unset ⇒ internal-only domains are denied for every tenant.
   */
  INTERNAL_COMPANY_TENANT_IDS?: string;
  /** Workers AI binding (edge inference). */
  AI?: Ai;
  AI_GATEWAY_ID?: string;
  AI_GATEWAY_ACCOUNT_ID?: string;
  /** Shared service secret for inter-service communication (Hermes, Govern, etc.) */
  SERVICE_SECRET?: string | { get(): Promise<string> };
  /** Clerk publishable key (for frontend). */
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function corsHeaders(env: Env, request: Request): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()) : [];
  const origin = request.headers.get("Origin") || "";
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0] || "";
  return allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin } : {};
}

function isSpineWorkspaceSurfaceHost(hostname: string, surface: "auth" | "mcp"): boolean {
  return (
    hostname === `${surface}.spineworkspace.com` ||
    hostname.startsWith(`${surface}.spineworkspace.`) ||
    hostname.startsWith(`${surface}.test.spineworkspace.`) ||
    // Legacy hosts retained until DNS cut-over completes.
    hostname.startsWith(`${surface}.spineworkspace.`) ||
    hostname.startsWith(`${surface}.test.spineworkspace.`)
  );
}

/** Keep OAuth discovery, token audiences and the advertised MCP endpoint in one deployment. */
function resolveMcpOAuthSurface(hostname: string, env: Env): { issuer: string; resource: string; serverUrl: string } | null {
  const knownHost = /^(?:(?:auth|mcp|gateway|api|app)\.)?((?:test\.)?spineworkspace\.(?:com|local))$/.exec(hostname);
  const issuer = env.OAUTH_ISSUER ?? (knownHost ? `https://auth.${knownHost[1]}` : undefined);
  const resource = env.OAUTH_RESOURCE ?? (knownHost ? `https://mcp.${knownHost[1]}` : undefined);
  if (!issuer || !resource) return null;
  try {
    const issuerUrl = new URL(issuer);
    const resourceUrl = new URL(resource);
    for (const url of [issuerUrl, resourceUrl]) {
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    }
    if (knownHost && (issuerUrl.origin !== `https://auth.${knownHost[1]}` || resourceUrl.origin !== `https://mcp.${knownHost[1]}`)) return null;
    return { issuer: issuerUrl.origin, resource: resourceUrl.origin, serverUrl: `${resourceUrl.origin}/mcp` };
  } catch {
    return null;
  }
}

/** MCP native tokens are bound to this deployment, even when a signing key is shared. */
async function verifyMcpSurfaceJWT(
  token: string,
  surface: { issuer: string; resource: string },
  env: Env,
): ReturnType<typeof verifyJWT> {
  const descopeProjectId = resolveIdentityProjectIdForRuntime(env) ?? env.DESCOPE_PROJECT_ID;
  const verified = await verifyJWT(token, surface.issuer, surface.resource,
    oauthVerifyKey(env), env.OAUTH_HS256_SECRET, { descopeProjectId });
  if (!verified.valid || !verified.payload) return verified;
  const payload = verified.payload;
  const audiences: unknown[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const native = payload.iss === surface.issuer && audiences.includes(surface.resource);
  // verifyJWT's configured Descope RS256 path verifies against that project's
  // JWKS. A native HS256 token must never impersonate that provider path.
  let descope = false;
  if (descopeProjectId && typeof payload.iss === "string" &&
      descopeIssuerProjectId(payload.iss) === descopeProjectId) {
    try {
      const header = token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
      descope = JSON.parse(atob(header.padEnd(Math.ceil(header.length / 4) * 4, "="))).alg === "RS256";
    } catch { /* invalid encoding remains denied */ }
  }
  if ((!native && !descope) || typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) {
    return { valid: false, error: "Token is not valid for this MCP resource" };
  }
  return verified;
}

/** Application continuity APIs accept the deployment's app session audience too. */
function applicationBridgeOAuthSurface(mcp: { issuer: string; resource: string }, env: Env): { issuer: string; resource: string } | null {
  // Match the existing AUTH_ISSUER/AUTH_AUDIENCE contract. Derive defaults only
  // for canonical Spine hosts so TEST never inherits a production app audience.
  if (!env.AUTH_AUDIENCE && !/^https:\/\/mcp\.(?:test\.)?spineworkspace\.(?:com|local)$/.test(mcp.resource)) return null;
  const app = applicationAuthConfig({ ...env, OAUTH_ISSUER: mcp.issuer, OAUTH_RESOURCE: mcp.resource });
  return { issuer: app.issuer, resource: app.audience };
}

function mcpOAuthUnavailable(): Response {
  return Response.json({ error: "oauth_configuration_unavailable" }, { status: 503 });
}

// Route table: path prefix → binding name or internal handlers
type RouteTarget =
  | keyof Env
  | "INTERNAL_ADMIN"
  | "INTERNAL_AUTH"
  | "INTERNAL_BILLING"
  | "INTERNAL_TENANTS"
  | "INTERNAL_SUPPORT"
  | "INTERNAL_PROJECTIONS"
  | "INTERNAL_CAPABILITY_STATUS"
  | "CONNECTOR"
  | "INTELLIGENCE"
  | "KNOWLEDGE"
  | "WEBHOOK_INGRESS"
  | "AGENT_RUNTIME"
  | "HERMES";
const ROUTES: [string, RouteTarget][] = [
  ["/api/v1/auth", "INTERNAL_AUTH"],
  ["/api/v1/projections", "INTERNAL_PROJECTIONS"],
  ["/api/v1/capabilities/status", "INTERNAL_CAPABILITY_STATUS"],
  ["/api/v1/billing", "INTERNAL_BILLING"],
  ["/api/v1/tenants", "INTERNAL_TENANTS"],
  ["/api/v1/support", "INTERNAL_SUPPORT"],
  ["/api/v1/analytics", "BFF"],
  ["/api/v1/agents", "INTELLIGENCE"],
  // Workspace routes (must come before /api/v1/connectors to take precedence)
  ["/api/v1/workspace", "BFF"],
  // Continuity assembler (F-V16): the continuity service verifies the Gateway
  // assertion itself; this entry must precede the generic /api route so
  // continuity requests never fall through to Hub Controller.
  ["/api/v1/continuity", "CONTINUITY"],
  // Semantic continuity facade used by the Product Workbench. This precedes
  // the generic /api route so context never falls through to Hub Controller.
  ["/api/v1/spine-network", "MCP_CONNECTOR"],
  ["/api/v1/connectors", "CONNECTOR"],
  ["/api/v1/connector", "CONNECTOR"],
  ["/api/v1/loader", "CONNECTOR"],
  ["/api/v1/pipeline", "PIPELINE"],
  ["/api/v1/spine", "SPINE"],
  ["/api/v1/intelligence", "INTELLIGENCE"],
  ["/api/v1/cognitive/spine", "PIPELINE"],
  ["/api/v1/cognitive/entity360", "PIPELINE"],
  ["/api/v1/entity360", "PIPELINE"],
  ["/api/v1/identity", "PIPELINE"],
  ["/api/v1/cognitive/evidence", "BFF"],
  ["/api/v1/cognitive/memories", "KNOWLEDGE"],
  ["/api/v1/cognitive/signals", "INTELLIGENCE"],
  ["/api/v1/cognitive/think", "INTELLIGENCE"],
  ["/api/v1/cognitive/act", "INTELLIGENCE"],
  ["/api/v1/cognitive/govern", "INTELLIGENCE"],
  ["/api/v1/cognitive/context-to-truth", "INTELLIGENCE"],
  ["/api/v1/cognitive/hitl", "BFF"],
  ["/api/v1/brainstorm", "INTELLIGENCE"],
  ["/api/v1/knowledge", "KNOWLEDGE"],
  ["/api/v1/cognitive/twin", "AGENT_RUNTIME"],
  ["/api/v1/cognitive/brain", "AGENT_RUNTIME"],
  ["/api/v1/execution-packages", "AGENT_RUNTIME"],
  ["/api/v1/cognitive/insights", "INTELLIGENCE"],
  ["/api/v1/cognitive/audit", "BFF"],
  ["/api/v1/cognitive/agents", "INTELLIGENCE"],
  // Coda Control Surface routes
  ["/api/v1/cognitive/memory", "KNOWLEDGE"],
  ["/api/v1/cognitive/truth", "KNOWLEDGE"],
  ["/api/v1/cognitive/projects", "KNOWLEDGE"],
  ["/api/v1/cognitive/status", "KNOWLEDGE"],
  ["/ws", "BFF"],
  ["/sse", "BFF"],
  ["/stream", "BFF"],
  ["/admin", "INTERNAL_ADMIN"],
  ["/oauth", "INTERNAL_AUTH"],
  ["/webhooks/slack-workflow", "WEBHOOK_INGRESS"],
  ["/webhooks/slack/interactivity", "WEBHOOK_INGRESS"],
  ["/webhooks/billing", "INTERNAL_BILLING"],
  ["/webhooks", "WEBHOOK_INGRESS"],

  // Hermes orchestration layer
  ["/api/v1/hermes/execute", "HERMES"],
  ["/api/v1/hermes/stream/:taskId", "HERMES"],
  ["/api/v1/hermes/orchestrate", "HERMES"],
  ["/api/v1/hermes/health", "HERMES"],
  ["/api/v1/hermes/tasks/:taskId", "HERMES"],
  ["/api/v1/hermes", "HERMES"],

  ["/api", "HUB_CONTROLLER"],
];

const WEBHOOK_INGRESS_PROVIDERS = new Set(["hubspot", "salesforce", "github", "slack-workflow"]);
const CONNECTOR_WEBHOOK_PROVIDERS = new Set([
  "hubspot",
  "salesforce",
  "stripe",
  "github",
  "slack",
  "razorpay",
  "discord",
  "notion",
  "ai-relay",
  "asana",
  "webflow",
  "cron",
  "loader",
  "brainstorm",
  "neutron",
  "data-sync",
  "scheduler",
  "linkedin",
  "canva",
  "pipedrive",
  "google-ads",
  "meta",
  "whatsapp",
  "todoist",
]);

function limitStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): ReadableStream<Uint8Array> {
  let bytesRead = 0;
  const reader = stream.getReader();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      bytesRead += value.byteLength;
      if (bytesRead > maxBytes) {
        controller.error(new Error("Payload too large (stream limit exceeded)"));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      reader.releaseLock();
      stream.cancel(reason);
    },
  });
}

/** Secrets Store bindings resolve as {get()} objects, not strings — unwrap. */
async function resolveSecretString(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { get?: unknown }).get === "function") {
    return (raw as { get(): Promise<string> }).get();
  }
  return "";
}

function createForwardRequest(
  url: string,
  request: Request,
  headers: HeadersInit = request.headers
) {
  const reqHeaders = new Headers(headers);
  const traceCtx = resolveMultiTenantTraceContext({
    headers: reqHeaders,
  });
  injectTraceContextToHeaders(reqHeaders, traceCtx, { asChildSpan: true });

  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: reqHeaders,
  };

  if (request.method !== "GET" && request.method !== "HEAD" && request.body) {
    const path = new URL(url).pathname.toLowerCase();
    const maxBytes = path.startsWith("/webhooks") ? 1 * 1024 * 1024 : 10 * 1024 * 1024;
    init.body = limitStream(request.body, maxBytes);
    init.duplex = "half";
  }

  return new Request(url, init);
}

/**
 * Route to either an external Worker (via service binding) or an internal handler
 */
function routeAdminRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const rest = path.startsWith("/admin") ? path.slice("/admin".length) || "/" : path;
  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = rest;
  const rewritten = createForwardRequest(rewrittenUrl.toString(), request);
  if (!env.ADMIN) {
    return Promise.resolve(new Response("ADMIN service unavailable", { status: 503 }));
  }
  return env.ADMIN.fetch(rewritten);

  return Promise.resolve(env.ADMIN.fetch(rewritten));
}

function routeSupportRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let rewrittenPath = url.pathname;

  if (rewrittenPath === "/api/v1/public/contact") {
    rewrittenPath = "/v1/public/contact";
  } else if (rewrittenPath === "/api/v1/public/newsletter") {
    rewrittenPath = "/v1/public/newsletter";
  } else if (rewrittenPath === "/api/v1/support/tickets") {
    rewrittenPath = "/v1/support/tickets";
  } else if (rewrittenPath === "/api/v1/support/feedback") {
    rewrittenPath = "/v1/support/feedback";
  } else if (rewrittenPath === "/api/v1/support/csat") {
    rewrittenPath = "/v1/support/csat";
  } else if (rewrittenPath === "/api/v1/support/nps") {
    rewrittenPath = "/v1/support/nps";
  } else if (rewrittenPath === "/api/v1/support/me") {
    rewrittenPath = "/v1/support/me";
  }

  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = rewrittenPath;
  const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request);

  if (!env.ADMIN) {
    return Promise.resolve(new Response("ADMIN service unavailable", { status: 503 }));
  }
  return env.ADMIN.fetch(rewrittenRequest);

  return Promise.resolve(env.ADMIN.fetch(rewrittenRequest));
}

/**
 * Map route targets to service names for circuit breaker tracking.
 */
const TARGET_TO_SERVICE: Record<string, string> = {
  CONNECTOR: "spineworkspace-connector",
  MCP_CONNECTOR: "spineworkspace-mcp-connector",
  CONNECTOR_SYNC: "spineworkspace-connector-sync",
  PIPELINE: "spineworkspace-pipeline",
  INTELLIGENCE: "spineworkspace-intelligence",
  KNOWLEDGE: "spineworkspace-knowledge",
  SPINE: "spineworkspace-spine",
  BFF: "workflow",
  AGENT_RUNTIME: "iw-agent-runtime",
  WEBHOOK_INGRESS: "spineworkspace-webhook-ingress",
  MARKETPLACE_INSTALLATION: "spineworkspace-marketplace-installation",
  MCP_POOL: "spineworkspace-mcp-pool",
  HUB_CONTROLLER: "hub-controller-api",
  ADMIN: "spineworkspace-admin",
  BILLING: "spineworkspace-billing",
  TENANTS: "spineworkspace-tenants",
  HERMES: "spineworkspace-hermes",
  CONTINUITY: "continuity",
  LOADER: "spineworkspace-loader",
  STORE: "spineworkspace-store",
  SIGNALS: "spineworkspace-signals",
  TELEMETRY: "spineworkspace-telemetry",
  TWIN_ORCHESTRATOR: "twin-orchestrator",
  INTEGRATION_MANAGEMENT_MCP: "spineworkspace-integration-management-mcp",
  PROVIDER_MANAGEMENT_MCP: "spineworkspace-provider-management-mcp",
  SCHEMA_AI: "spineworkspace-schema-ai",
  TASK_MANAGEMENT: "spineworkspace-task-management",
};

function getTenantId(request: Request): string | undefined {
  return request.headers.get("x-tenant-id") || undefined;
}

function asServiceFetcher(value: unknown): Fetcher | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (typeof (value as { fetch?: unknown }).fetch !== "function") return undefined;
  return value as Fetcher;
}

/**
 * Co-hosted One Access resolvers live on this Worker. Cloudflare `ctx.exports`
 * is the supported loopback (enable_ctx_exports). Wrangler may still list
 * `env.PROJECTION_AUTHORITY = gateway-test#AuthorityResolver`, but that
 * self-binding requires a service-registry write deploy cannot perform — the
 * Fetcher is present and then fails at runtime (live TEST 503).
 */
function loopbackResolverFetcher(
  ctx: ExecutionContext | undefined,
  exportName: "AuthorityResolver" | "AudienceResolver"
): Fetcher | undefined {
  const exported = (ctx as { exports?: Record<string, unknown> } | undefined)?.exports?.[
    exportName
  ];
  if (typeof exported === "function") {
    try {
      return asServiceFetcher((exported as () => unknown)()) ?? asServiceFetcher(exported);
    } catch {
      return asServiceFetcher(exported);
    }
  }
  return asServiceFetcher(exported);
}

export function projectionAuthorityPorts(
  env: Env,
  requestOrigin?: string,
  ctx?: ExecutionContext
): ProjectionAuthorityPorts {
  const allowInlineResolvers =
    env.PROJECTION_INLINE_RESOLVERS === "true" ||
    env.PROJECTION_INLINE_RESOLVERS === "1" ||
    env.ENVIRONMENT === "test";
  const entrypointFallback = <T extends WorkerEntrypoint<Env>>(
    cls: new (ctx: ExecutionContext, env: Env) => T
  ): Fetcher =>
    ({
      fetch: (input: RequestInfo | URL, init?: RequestInit) => {
        const ep = new cls({} as ExecutionContext, env);
        return ep.fetch!(new Request(input, init));
      },
    }) as unknown as Fetcher;
  const coHostedResolver = (
    exportName: "AuthorityResolver" | "AudienceResolver",
    entrypoint: typeof AuthorityResolver | typeof AudienceResolver,
    envBinding: Fetcher | undefined
  ): Fetcher | undefined => {
    const loopback = loopbackResolverFetcher(ctx, exportName);
    const inline = allowInlineResolvers ? entrypointFallback(entrypoint) : undefined;
    // TEST: skip broken gateway-test#* service bindings; prefer loopback then in-process resolvers.
    if (allowInlineResolvers) {
      return loopback ?? inline ?? envBinding;
    }
    return loopback ?? envBinding ?? inline;
  };
  const authorityBinding = coHostedResolver(
    "AuthorityResolver",
    AuthorityResolver,
    env.PROJECTION_AUTHORITY
  );
  const audienceBinding = coHostedResolver(
    "AudienceResolver",
    AudienceResolver,
    env.PROJECTION_AUDIENCE
  );
  const resolve = async (binding: Fetcher | undefined, path: string, identity: object) => {
    if (!binding) return null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (requestOrigin !== undefined) headers["x-request-origin"] = requestOrigin;
    const response = await binding.fetch(`https://projection-authority.internal${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(identity),
    });
    if (!response.ok) return null;
    const value: unknown = await response.json();
    return value && typeof value === "object" ? value : null;
  };
  return {
    authority: {
      resolve: async (identity) => {
        const value = await resolve(authorityBinding, "/resolve", identity);
        return parseProjectionAuthorityGrant(value);
      },
    },
    audience: {
      resolve: async (identity) => {
        const value = await resolve(audienceBinding, "/resolve", identity);
        if (!value || typeof (value as Record<string, unknown>).hostname !== "string") return null;
        return { hostname: (value as { hostname: string }).hostname };
      },
    },
  };
}

async function routeRequest(
  request: Request,
  env: Env,
  target: RouteTarget,
  projectionContext?: AuthenticatedProjectionContext
): Promise<Response> {
  const tenantId = getTenantId(request);

  switch (target) {
    case "INTERNAL_ADMIN":
      return routeAdminRequest(request, env);
    case "INTERNAL_AUTH":
      return routeAuthRequest(request, env);
    case "INTERNAL_SUPPORT":
      return routeSupportRequest(request, env);
    case "INTERNAL_BILLING":
      return routeBillingRequest(request, env);
    case "INTERNAL_PROJECTIONS":
      return routeProjectionRequest(request, env, projectionContext);
    case "INTERNAL_CAPABILITY_STATUS":
      return handleCapabilityStatusRequest(request, env);
    case "CONNECTOR":
      return routeConnectorRequest(request, env);
    case "INTELLIGENCE":
      return routeIntelligenceRequest(request, env);
    case "CONTINUITY":
      return routeContinuityRequest(request, env);
    case "KNOWLEDGE":
      return routeKnowledgeRequest(request, env);
    case "INTERNAL_TENANTS":
      return routeTenantsRequest(request, env);
    case "WEBHOOK_INGRESS":
      return routeWebhookIngressRequest(request, env);
    case "AGENT_RUNTIME":
      return routeAgentRuntimeRequest(request, env);
    default: {
      const fetcher = env[target] as Fetcher;
      const serviceName = TARGET_TO_SERVICE[target] || String(target);
      const reqHeaders = new Headers(request.headers);
      reqHeaders.set("cf-worker", "gateway");
      if (tenantId) reqHeaders.set("x-tenant-id", tenantId);
      if (target === "HERMES") {
        const secret = await resolveSecretString(env.SERVICE_SECRET);
        if (secret) reqHeaders.set("x-service-secret", secret);
      }
      const traceCtx = resolveMultiTenantTraceContext({
        headers: reqHeaders,
        tenantId: tenantId || undefined,
      });
      injectTraceContextToHeaders(reqHeaders, traceCtx, { asChildSpan: true });
      const forwardReq = new Request(request, { headers: reqHeaders });
      return resilientFetch(serviceName, fetcher, forwardReq, tenantId);
    }
  }
}

function routeServiceAliasRequest(
  request: Request,
  env: Env,
  target: keyof Env,
  pathname: string
): Promise<Response> {
  const fetcher = env[target] as Fetcher | undefined;
  if (!fetcher) {
    return Promise.resolve(new Response(`${String(target)} service unavailable`, { status: 503 }));
  }

  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = pathname;
  const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request);

  return resilientFetch(
    TARGET_TO_SERVICE[String(target)] || String(target),
    fetcher,
    rewrittenRequest,
    getTenantId(request)
  );
}

/**
 * Route webhook requests to the ingress service
 * Handles: /webhooks/:provider (hubspot, stripe, github, salesforce)
 */
/**
 * Route tenants service: rewrite /api/v1/tenants/* and /oauth/* to tenant app paths.
 * Tenants app expects: /context, /resolve/:slug, /limits/:plan, /v1/tenants/*, /v1/connectors/*.
 */
function routeTenantsRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.startsWith("/api/v1/tenants")) {
    path = path.slice("/api/v1/tenants".length) || "/";
  } else if (path.startsWith("/oauth")) {
    path = path.slice("/oauth".length) || "/";
  }
  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = path;
  const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request);
  if (!env.TENANTS) {
    return Promise.resolve(new Response("TENANTS service unavailable", { status: 503 }));
  }
  return env.TENANTS.fetch(rewrittenRequest);

  return Promise.resolve(env.TENANTS.fetch(rewrittenRequest));
}

function routeWebhookIngressRequest(request: Request, env: Env): Promise<Response> {
  if (!env.WEBHOOK_INGRESS) {
    // Fallback to CONNECTOR if webhook-ingress not deployed
    return routeConnectorRequest(request, env);
  }

  const url = new URL(request.url);
  const path = url.pathname.toLowerCase();

  if (path.startsWith("/webhooks/slack/")) {
    return resilientFetch("spineworkspace-webhook-ingress", env.WEBHOOK_INGRESS, request);
  }

  // Route specific provider webhooks
  const providerMatch = path.match(/^\/webhooks\/([^/]+)$/);
  if (providerMatch) {
    const provider = providerMatch[1];

    if (WEBHOOK_INGRESS_PROVIDERS.has(provider)) {
      return resilientFetch("spineworkspace-webhook-ingress", env.WEBHOOK_INGRESS, request);
    }

    if (CONNECTOR_WEBHOOK_PROVIDERS.has(provider)) {
      return routeConnectorRequest(request, env);
    }

    return Promise.resolve(new Response("Unknown webhook provider", { status: 400 }));
  }

  // Route to webhook-ingress service
  return resilientFetch("spineworkspace-webhook-ingress", env.WEBHOOK_INGRESS, request);
}

async function routeAgentRuntimeRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let rewrittenPath = url.pathname;

  // SECURITY FIX (C5): Never default to founder identity — reject unauthenticated requests.
  const userId = request.headers.get("x-user-id");
  const tenantId = request.headers.get("x-tenant-id");
  if (!userId || !tenantId) {
    return Promise.resolve(
      new Response(
        JSON.stringify({ error: "Missing auth context for agent runtime", code: "AUTH_REQUIRED" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );
  }

  // /api/v1/cognitive/twin/* -> /v1/twin/:userId/*
  if (rewrittenPath.startsWith("/api/v1/cognitive/twin/")) {
    let action = rewrittenPath.slice("/api/v1/cognitive/twin/".length);
    if (action.startsWith(`${userId}/`)) {
      action = action.slice(userId.length + 1);
    }
    rewrittenPath = `/v1/twin/${userId}/${action}`;
  } else if (rewrittenPath === "/api/v1/cognitive/twin") {
    rewrittenPath = `/v1/twin/${userId}`;
  }

  // /api/v1/cognitive/brain/* -> /do/brain/:tenant_id/*
  if (rewrittenPath.startsWith("/api/v1/cognitive/brain/")) {
    const action = rewrittenPath.slice("/api/v1/cognitive/brain/".length);
    rewrittenPath = `/do/brain/${tenantId}/${action}`;
  } else if (rewrittenPath === "/api/v1/cognitive/brain") {
    rewrittenPath = `/do/brain/${tenantId}`;
  }

  // Execution packages for L5/L6 CZ pickup (Twin generated handoffs)
  if (
    rewrittenPath === "/api/v1/execution-packages" ||
    rewrittenPath.startsWith("/api/v1/execution-packages/")
  ) {
    rewrittenPath = rewrittenPath.replace("/api/v1/execution-packages", "/v1/execution-packages");
  }

  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = rewrittenPath;
  const internalHeaders = new Headers(request.headers);
  internalHeaders.delete("cf-worker");
  internalHeaders.delete("x-iw-gateway-auth");
  const gatewayAssertion = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  if (!gatewayAssertion) {
    return Response.json({ error: "Agent runtime authentication unavailable" }, { status: 503 });
  }
  internalHeaders.set("cf-worker", "spineworkspace-gateway");
  internalHeaders.set("x-iw-gateway-auth", gatewayAssertion);
  const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request, internalHeaders);

  if (env.ENVIRONMENT === "dev") {
    // In local dev, service bindings can fail to connect automatically.
    // Fall back to direct local HTTP routing to port 8788.
    const devUrl = new URL(rewrittenRequest.url);
    devUrl.protocol = "http:";
    devUrl.host = "127.0.0.1:8788";
    const devRequest = createForwardRequest(devUrl.toString(), rewrittenRequest);
    return resilientFetch(
      "iw-agent-runtime",
      {
        fetch: (req: Request) => fetch(req),
      } as Fetcher,
      devRequest,
      tenantId
    );
  }

  return resilientFetch("iw-agent-runtime", env.AGENT_RUNTIME, rewrittenRequest, tenantId);
}

/**
 * F-V16: forward continuity requests to the continuity service with the
 * private Gateway assertion. The service verifies the assertion itself and
 * treats the resolved identity headers as authoritative only then — the
 * gateway must NOT forward client-supplied identity without having verified
 * the JWT (this handler is reached only post-auth).
 */
async function routeContinuityRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let rewrittenPath = url.pathname;
  if (rewrittenPath.startsWith("/api/v1/continuity/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/continuity/", "/v1/continuity/");
  } else if (rewrittenPath === "/api/v1/continuity") {
    rewrittenPath = "/v1/continuity";
  }

  if (!env.CONTINUITY) {
    return Promise.resolve(new Response("CONTINUITY service unavailable", { status: 503 }));
  }

  const internalHeaders = new Headers(request.headers);
  // Strip client-forged internal markers, then assert Gateway authority.
  internalHeaders.delete("cf-worker");
  internalHeaders.delete("x-iw-gateway-auth");
  {
    const gwAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
    if (gwAuth) {
      internalHeaders.set("cf-worker", "spineworkspace-gateway");
      internalHeaders.set("x-iw-gateway-auth", gwAuth);
    }
  }
  const rewrittenUrl = new URL(request.url);
  rewrittenUrl.pathname = rewrittenPath;
  const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request, internalHeaders);

  return resilientFetch("continuity", env.CONTINUITY, rewrittenRequest, getTenantId(request));
}

function routeIntelligenceRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let rewrittenPath = url.pathname;

  // /api/v1/intelligence/* -> think/govern compatible paths
  if (rewrittenPath === "/api/v1/intelligence/signals") {
    rewrittenPath = "/v1/signals";
  } else if (rewrittenPath === "/api/v1/intelligence/situations") {
    rewrittenPath = "/v1/situations";
  } else if (rewrittenPath === "/api/v1/intelligence/agents") {
    rewrittenPath = "/health";
  } else if (rewrittenPath === "/api/v1/intelligence/proposals") {
    rewrittenPath = "/v1/proposals";
  } else if (rewrittenPath.startsWith("/api/v1/intelligence/proposals/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/intelligence/proposals/", "/v1/proposals/");
  } else if (rewrittenPath.startsWith("/api/v1/intelligence/knowledge/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/intelligence/knowledge/", "/v1/knowledge/");
  } else if (rewrittenPath === "/api/v1/intelligence/knowledge") {
    rewrittenPath = "/v1/knowledge";
  } else if (rewrittenPath.startsWith("/api/v1/intelligence/memory/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/intelligence/memory/", "/v1/memory/");
  } else if (rewrittenPath === "/api/v1/intelligence/memory") {
    rewrittenPath = "/v1/memory";
  } else if (rewrittenPath.startsWith("/api/v1/continuity/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/continuity/", "/v1/continuity/");
  } else if (rewrittenPath === "/api/v1/continuity") {
    rewrittenPath = "/v1/continuity";
  } else if (rewrittenPath.startsWith("/api/v1/intelligence/accelerator/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/intelligence/accelerator/", "/v1/accelerator/");
  }

  // /api/v1/cognitive/twin/* -> digital twin (proactive + memories) on think/cognitive-brain
  if (rewrittenPath.startsWith("/api/v1/cognitive/twin")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/twin", "/v1/twin");
  } else if (
    rewrittenPath === "/api/v1/cognitive/insights" ||
    rewrittenPath.startsWith("/api/v1/cognitive/insights/")
  ) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/insights", "/v1/insights");
  } else if (rewrittenPath === "/api/v1/brainstorm" || rewrittenPath === "/api/v1/brainstorm/") {
    rewrittenPath = "/v1/brainstorm";
  }
  // /api/v1/cognitive/* -> consolidated intelligence routes
  if (rewrittenPath === "/api/v1/cognitive/signals") {
    rewrittenPath = "/v1/signals";
  } else if (rewrittenPath === "/api/v1/cognitive/context-to-truth") {
    rewrittenPath = "/v1/cognitive/context-to-truth";
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/context-to-truth/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/", "/v1/cognitive/");
  } else if (rewrittenPath === "/api/v1/cognitive/think/analyze") {
    rewrittenPath = "/v1/think/analyze";
  } else if (rewrittenPath === "/api/v1/cognitive/act/execute") {
    rewrittenPath = "/act/execute";
  } else if (rewrittenPath === "/api/v1/cognitive/govern/policies") {
    rewrittenPath = "/v1/policies";
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/govern/policies/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/govern/policies/", "/v1/policies/");
  }

  // /api/v1/agents/* frontend aliases -> agents worker routes
  if (rewrittenPath === "/api/v1/agents/colony/run") {
    rewrittenPath = "/colony/run";
  } else if (rewrittenPath.startsWith("/api/v1/agents/colony/history/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/agents/colony/history/", "/colony/history/");
  } else if (rewrittenPath.startsWith("/api/v1/agents/colony/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/agents/colony/", "/colony/");
  } else if (rewrittenPath === "/api/v1/agents/health") {
    rewrittenPath = "/health";
  } else {
    const agentRunMatch = rewrittenPath.match(
      /^\/api\/v1\/agents\/(research|analyst|writer|planner|executor)$/
    );
    if (agentRunMatch) {
      rewrittenPath = `/agent/${agentRunMatch[1]}`;
    }
  }

  if (rewrittenPath !== url.pathname) {
    const rewrittenUrl = new URL(request.url);
    rewrittenUrl.pathname = rewrittenPath;
    const rewrittenRequest = new Request(rewrittenUrl.toString(), request);

    // AI routes: use model fallback chain
    const isAiRoute =
      rewrittenPath === "/v1/brainstorm" ||
      rewrittenPath.startsWith("/v1/cognitive/") ||
      rewrittenPath.startsWith("/v1/twin") ||
      rewrittenPath.startsWith("/v1/insights");
    if (isAiRoute) {
      return modelSwitchFetch(env.INTELLIGENCE, rewrittenRequest);
    }
    return resilientFetch(
      "spineworkspace-intelligence",
      env.INTELLIGENCE,
      rewrittenRequest,
      getTenantId(request)
    );
  }

  // AI routes: use model fallback chain
  const isAiRoute =
    url.pathname === "/api/v1/brainstorm" ||
    url.pathname.startsWith("/api/v1/cognitive/") ||
    url.pathname.startsWith("/api/v1/cognitive/twin") ||
    url.pathname.startsWith("/api/v1/cognitive/insights");
  if (isAiRoute) {
    return modelSwitchFetch(env.INTELLIGENCE, request);
  }
  return resilientFetch(
    "spineworkspace-intelligence",
    env.INTELLIGENCE,
    request,
    getTenantId(request)
  );
}

function routeBillingRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  let rewrittenPath = url.pathname;

  // Legacy aliases for billing endpoints implemented under /v1/* in billing service.
  if (rewrittenPath.startsWith("/api/v1/billing/entitlements/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/billing/entitlements/", "/v1/entitlements/");
  } else if (rewrittenPath.startsWith("/api/v1/billing/usage/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/billing/usage/", "/v1/usage/");
  } else if (rewrittenPath === "/api/v1/billing/usage") {
    rewrittenPath = "/v1/usage";
  } else if (rewrittenPath.startsWith("/api/v1/billing/invoices/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/billing/invoices/", "/v1/invoices/");
  } else if (rewrittenPath === "/api/v1/billing/subscriptions") {
    rewrittenPath = "/v1/subscriptions";
  } else if (rewrittenPath.startsWith("/api/v1/billing/subscriptions/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/billing/subscriptions/", "/v1/subscriptions/");
  } else if (rewrittenPath.startsWith("/api/v1/billing")) {
    // Canonical billing v1 namespace is /v1/billing/* for plan, checkout, and webhook APIs.
    rewrittenPath = rewrittenPath.replace(/^\/api/, "");
  }

  // Backward compatibility for legacy webhook ingress path.
  if (rewrittenPath.startsWith("/webhooks/billing/")) {
    rewrittenPath = rewrittenPath.replace("/webhooks/billing/", "/v1/billing/webhooks/");
  }

  if (rewrittenPath !== url.pathname) {
    const rewrittenUrl = new URL(request.url);
    rewrittenUrl.pathname = rewrittenPath;
    const rewrittenRequest = new Request(rewrittenUrl.toString(), request);
    if (!env.BILLING) {
      return Promise.resolve(new Response("BILLING service unavailable", { status: 503 }));
    }
    return env.BILLING.fetch(rewrittenRequest);
  }

  if (!env.BILLING) {
    return Promise.resolve(new Response("BILLING service unavailable", { status: 503 }));
  }
  return env.BILLING.fetch(request);
}

async function fallbackConnectorSyncStatus(
  env: Env,
  tenantId: string,
  provider?: string
): Promise<Response> {
  const kv = env.CONNECTOR_STATUS;

  if (!kv) {
    return new Response(JSON.stringify({ error: "Connector sync status unavailable" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    if (provider) {
      const raw = await kv.get(`sync:${tenantId}:${provider}`);
      if (!raw) {
        return new Response(
          JSON.stringify({
            provider,
            status: "not_configured",
            message: `${provider} connector not configured for this tenant`,
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }

      return new Response(raw, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const prefix = `sync:${tenantId}:`;
    const listed = await kv.list({ prefix });
    const connectors: Record<string, unknown> = {};

    for (const key of listed.keys) {
      const raw = await kv.get(key.name);
      if (!raw) continue;
      const connectorProvider = key.name.slice(prefix.length);
      connectors[connectorProvider] = JSON.parse(raw);
    }

    return new Response(JSON.stringify({ tenantId, connectors }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("KV operation failed in fallbackConnectorSyncStatus:", err);
    return new Response(JSON.stringify({ error: "Connector status storage error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

function routeConnectorSyncStatusRequest(
  request: Request,
  env: Env,
  provider?: string
): Promise<Response> {
  const tenantId = request.headers.get("x-tenant-id") || "";

  if (!tenantId) {
    return Promise.resolve(
      new Response(JSON.stringify({ error: "Missing tenant context" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
    );
  }

  if (env.CONNECTOR_SYNC) {
    const targetPath = provider ? `/api/status/${tenantId}/${provider}` : `/api/status/${tenantId}`;
    const targetUrl = new URL(targetPath, request.url);
    const proxiedHeaders = new Headers(request.headers);
    proxiedHeaders.set("x-tenant-id", tenantId);

    return env.CONNECTOR_SYNC.fetch(
      new Request(targetUrl.toString(), {
        method: "GET",
        headers: proxiedHeaders,
      })
    );
  }

  return fallbackConnectorSyncStatus(env, tenantId, provider);
}

/** Desktop MCP transports on the gateway API. Distinct from mcp-inventory and mcp-pool. */
function isWorkbenchMcpTransport(pathname: string): boolean {
  return pathname === "/api/v1/mcp"
    || pathname === "/api/v1/mcp/sse"
    || pathname === "/api/v1/mcp/sse/message";
}

async function advertiseGatewaySseMessagePath(response: Response, publicMessageUrl: string): Promise<Response> {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream")) return response;
  const text = await response.text();
  const rewritten = text.replace(
    /data:\s*(https?:\/\/\S+\/sse\/message)(\?\S*)?/g,
    (_match, _url, query: string | undefined) => `data: ${publicMessageUrl}${query ?? ""}`,
  );
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(rewritten, { status: response.status, statusText: response.statusText, headers });
}

async function routeConnectorRequest(request: Request, env: Env): Promise<Response> {
  // Strip any client-supplied internal markers. The connector trusts resolved
  // tenant/user headers only when this private service assertion is present.
  const internalHeaders = new Headers(request.headers);
  internalHeaders.delete("cf-worker");
  internalHeaders.delete("x-iw-gateway-auth");
  {
    const gwAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
    if (gwAuth) {
      internalHeaders.set("cf-worker", "spineworkspace-gateway");
      internalHeaders.set("x-iw-gateway-auth", gwAuth);
    }
  }
  request = createForwardRequest(request.url, request, internalHeaders);

  const url = new URL(request.url);
  let rewrittenPath = url.pathname;
  const rewrittenMethod = request.method;
  const isContinuityBridge =
    rewrittenPath === "/api/v1/spine-network" ||
    rewrittenPath.startsWith("/api/v1/spine-network/") ||
    rewrittenPath === "/v1/spine-network" ||
    rewrittenPath.startsWith("/v1/spine-network/") ||
    rewrittenPath === "/mcp" ||
    rewrittenPath.startsWith("/mcp/") ||
    rewrittenPath === "/tools" ||
    rewrittenPath.startsWith("/tools/") ||
    rewrittenPath === "/sessions" ||
    rewrittenPath.startsWith("/sessions/") ||
    rewrittenPath === "/config/mcp-server" ||
    rewrittenPath.startsWith("/config/") ||
    rewrittenPath.startsWith("/v1/mcp/") ||
    rewrittenPath.startsWith("/v1/continuity-bridge/") ||
    isWorkbenchMcpTransport(rewrittenPath);

  // Workbench → Gateway → IW-Spine-Network MCP. The connector is the single
  // deployed host for the semantic facade; identity arrives in trusted headers
  // resolved by this Gateway, not in the browser event payload.
  if (rewrittenPath.startsWith("/api/v1/spine-network/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/spine-network/", "/v1/continuity-bridge/");
  } else if (rewrittenPath.startsWith("/v1/spine-network/")) {
    rewrittenPath = rewrittenPath.replace("/v1/spine-network/", "/v1/continuity-bridge/");
  } else if (rewrittenPath === "/api/v1/spine-network" || rewrittenPath === "/v1/spine-network") {
    rewrittenPath = "/";
  } else if (rewrittenPath === "/api/v1/mcp") {
    rewrittenPath = "/mcp";
  } else if (rewrittenPath === "/api/v1/mcp/sse" || rewrittenPath === "/mcp/sse") {
    rewrittenPath = "/sse";
  } else if (rewrittenPath === "/api/v1/mcp/sse/message" || rewrittenPath === "/mcp/sse/message") {
    rewrittenPath = "/sse/message";
  }

  if (isContinuityBridge) {
    const publicSseMessagePath = url.pathname === "/api/v1/mcp/sse"
      ? "/api/v1/mcp/sse/message"
      : url.pathname === "/mcp/sse"
        ? "/mcp/sse/message"
        : null;
    const rewrittenUrl = new URL(request.url);
    rewrittenUrl.pathname = rewrittenPath;
    const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request);
    const response = await resilientFetch(
      "spineworkspace-mcp-connector",
      env.MCP_CONNECTOR,
      rewrittenRequest,
      getTenantId(request)
    );
    if (request.method === "GET" && publicSseMessagePath) {
      return advertiseGatewaySseMessagePath(response, `${url.origin}${publicSseMessagePath}`);
    }
    return response;
  }

  // Backward compatibility for legacy tenant-scoped connector status route.
  // Route to provider-scoped status endpoint handled by connector service.
  const hubspotStatusMatch = rewrittenPath.match(/^\/api\/v1\/connector\/status\/(.+)$/);
  if (hubspotStatusMatch) {
    rewrittenPath = "/api/v1/connector/status/hubspot";
  }

  // Sync: route to CONNECTOR (Loader) for initial hydration and delta sync.
  // Auth: same as other API routes (JWT → x-tenant-id); wire strict auth after final testing.
  const syncMatch = rewrittenPath.match(/^\/api\/v1\/connector\/sync\/([^/]+)\/([^/]+)$/);
  if (syncMatch && request.method === "POST") {
    return resilientFetch(
      "spineworkspace-connector",
      env.CONNECTOR,
      new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: request.body,
        ...({ duplex: "half" } as object),
      }),
      getTenantId(request)
    );
  }

  if (rewrittenPath === "/api/v1/connectors/sync-status" && request.method === "GET") {
    return routeConnectorSyncStatusRequest(request, env);
  }

  const providerSyncStatusMatch = rewrittenPath.match(
    /^\/api\/v1\/connectors\/([^/]+)\/sync-status$/
  );
  if (providerSyncStatusMatch && request.method === "GET") {
    return routeConnectorSyncStatusRequest(request, env, providerSyncStatusMatch[1]);
  }

  // Connector catalog (available connectors for discovery) — D1-direct, no Supabase
  if (rewrittenPath === "/api/v1/connectors/catalog") {
    return getConnectorCatalog(env as Env & { DB: D1Database });
  }

  // Support legacy/pluralized frontend connector routes.
  if (rewrittenPath === "/api/v1/connectors/list" || rewrittenPath === "/api/v1/connector/list") {
    // Route to tenants service which queries Supabase connectors table
    return Promise.resolve(
      env.TENANTS.fetch(
        new Request(new URL("/v1/connectors/list", request.url).toString(), request)
      )
    );
  } else {
    // OAuth authorize/callback → route to tenants service (full OAuth implementation)
    const authorizeMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/authorize$/);
    if (authorizeMatch) {
      return Promise.resolve(
        env.TENANTS.fetch(
          new Request(
            new URL(`/v1/connectors/${authorizeMatch[1]}/authorize`, request.url).toString(),
            request
          )
        )
      );
    }

    const callbackMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/callback$/);
    if (callbackMatch) {
      const callbackUrl = new URL(`/v1/connectors/${callbackMatch[1]}/callback`, request.url);
      callbackUrl.search = url.search;
      return Promise.resolve(
        env.TENANTS.fetch(
          new Request(
            new URL(`/v1/connectors/${callbackMatch[1]}/callback`, request.url).toString(),
            request
          )
        )
      );
    }

    const disconnectMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/disconnect$/);
    if (disconnectMatch) {
      return Promise.resolve(
        env.TENANTS.fetch(
          new Request(
            new URL(`/v1/connectors/${disconnectMatch[1]}/disconnect`, request.url).toString(),
            request
          )
        )
      );
    }

    const statusMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/status$/);
    if (statusMatch) {
      return Promise.resolve(
        env.TENANTS.fetch(
          new Request(
            new URL(`/v1/connectors/${statusMatch[1]}/status`, request.url).toString(),
            request
          )
        )
      );
    }
  }

  // OAuth authorize/callback → route to tenants service (full OAuth implementation)
  const authorizeMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/authorize$/);
  if (authorizeMatch) {
    return Promise.resolve(
      env.TENANTS.fetch(
        new Request(
          new URL(`/v1/connectors/${authorizeMatch[1]}/authorize`, request.url).toString(),
          request
        )
      )
    );
  }

  const callbackMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/callback$/);
  if (callbackMatch) {
    const callbackUrl = new URL(`/v1/connectors/${callbackMatch[1]}/callback`, request.url);
    callbackUrl.search = url.search;
    return Promise.resolve(env.TENANTS.fetch(new Request(callbackUrl.toString(), request)));
  }

  const disconnectMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/disconnect$/);
  if (disconnectMatch) {
    return Promise.resolve(
      env.TENANTS.fetch(
        new Request(
          new URL(`/v1/connectors/${disconnectMatch[1]}/disconnect`, request.url).toString(),
          request
        )
      )
    );
  }

  const statusMatch = rewrittenPath.match(/^\/api\/v1\/connectors\/([^/]+)\/status$/);
  if (statusMatch) {
    return Promise.resolve(
      env.TENANTS.fetch(
        new Request(
          new URL(`/v1/connectors/${statusMatch[1]}/status`, request.url).toString(),
          request
        )
      )
    );
  }

  if (rewrittenPath !== url.pathname || rewrittenMethod !== request.method) {
    const rewrittenUrl = new URL(request.url);
    rewrittenUrl.pathname = rewrittenPath;
    rewrittenUrl.search = url.search;
    const rewrittenRequest = createForwardRequest(rewrittenUrl.toString(), request);
    return resilientFetch(
      "spineworkspace-connector",
      env.CONNECTOR,
      rewrittenRequest,
      getTenantId(request)
    );
  }

  return resilientFetch("spineworkspace-connector", env.CONNECTOR, request, getTenantId(request));
}

async function routeKnowledgeRequest(request: Request, env: Env): Promise<Response> {
  // Called only after Gateway authentication and membership resolution.
  const internalHeaders = new Headers(request.headers);
  internalHeaders.delete("cf-worker");
  internalHeaders.delete("x-iw-gateway-auth");
  const gatewayAssertion = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  if (!gatewayAssertion) {
    return Response.json({ error: "Knowledge authority is unavailable", code: "AUTHORITY_UNAVAILABLE" }, { status: 503 });
  }
  if (gatewayAssertion) {
    internalHeaders.set("cf-worker", "spineworkspace-gateway");
    internalHeaders.set("x-iw-gateway-auth", gatewayAssertion);
  }
  request = createForwardRequest(request.url, request, internalHeaders);
  const url = new URL(request.url);
  if (url.pathname === "/api/v1/knowledge/search" && request.method === "GET") {
    const searchRequest = knowledgeSearchRequest(request);
    if (searchRequest instanceof Response) return searchRequest;
    return resilientFetch("spineworkspace-knowledge", env.KNOWLEDGE, searchRequest, getTenantId(request));
  }
  let rewrittenPath = url.pathname;

  // Gateway /api/v1/knowledge/* compatibility for knowledge worker path contracts.
  if (/^\/api\/v1\/knowledge\/conversations(?:\/|$)/.test(rewrittenPath)) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/conversations", "/iq/conversations");
  } else if (/^\/api\/v1\/knowledge\/private-memories(?:\/|$)/.test(rewrittenPath)) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/private-memories", "/iq/memories");
  } else if (rewrittenPath === "/api/v1/knowledge/search") {
    rewrittenPath = "/knowledge/search";
  } else if (rewrittenPath === "/api/v1/knowledge/sessions") {
    rewrittenPath = "/knowledge/search/sessions";
  } else if (rewrittenPath === "/api/v1/knowledge/upload") {
    rewrittenPath = "/v1/store/upload";
  } else if (rewrittenPath === "/api/v1/knowledge/ingest") {
    rewrittenPath = "/v1/knowledge/ingest";
  } else if (rewrittenPath.startsWith("/api/v1/knowledge/processing-status/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/", "/v1/knowledge/");
  } else if (rewrittenPath === "/api/v1/knowledge/extraction-feedback") {
    rewrittenPath = "/v1/knowledge/extraction-feedback";
  } else if (rewrittenPath.startsWith("/api/v1/knowledge/reprocess/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/", "/v1/knowledge/");
  } else if (rewrittenPath.startsWith("/api/v1/knowledge/triage")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/triage", "/v1/triage");
  } else if (rewrittenPath === "/api/v1/knowledge/inbox") {
    rewrittenPath = "/v1/knowledge/inbox";
  } else if (rewrittenPath === "/api/v1/knowledge/documents") {
    rewrittenPath = "/v1/knowledge/documents";
  } else if (rewrittenPath.startsWith("/api/v1/knowledge/topics/")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/", "/v1/knowledge/");
  } else if (rewrittenPath === "/api/v1/knowledge/topics") {
    rewrittenPath = "/v1/knowledge/topics";
  } else if (rewrittenPath.startsWith("/api/v1/knowledge/memories")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/knowledge/", "/v1/knowledge/");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/memories")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/memories", "/v1/knowledge/memories");
  }
  // Coda Control Surface routes → Knowledge service
  else if (rewrittenPath.startsWith("/api/v1/cognitive/memory/org")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/memory/org", "/v1/memory/org");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/memory/personal")) {
    rewrittenPath = rewrittenPath.replace(
      "/api/v1/cognitive/memory/personal",
      "/v1/memory/personal"
    );
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/memory/triage")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/memory/triage", "/v1/memory/triage");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/memory/approve")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/memory/approve", "/v1/memory/approve");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/memory/archive")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/memory/archive", "/v1/memory/archive");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/truth/commit")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/truth/commit", "/v1/truth/commit");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/projects")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/projects", "/v1/projects");
  } else if (rewrittenPath.startsWith("/api/v1/cognitive/status")) {
    rewrittenPath = rewrittenPath.replace("/api/v1/cognitive/status", "/v1/status");
  }

  if (rewrittenPath !== url.pathname) {
    const rewrittenUrl = new URL(request.url);
    rewrittenUrl.pathname = rewrittenPath;
    const rewrittenRequest = new Request(rewrittenUrl.toString(), request);
    return resilientFetch(
      "spineworkspace-knowledge",
      env.KNOWLEDGE,
      rewrittenRequest,
      getTenantId(request)
    );
  }

  return resilientFetch("spineworkspace-knowledge", env.KNOWLEDGE, request, getTenantId(request));
}

const handler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const hostname = url.hostname;

    if (path === "/api/v1/host-ingestion") {
      return Response.json({ error: "host_ingestion_surface_retired", tool: "store_in_spine",
        message: "Submit host observations through the authenticated Spine Network MCP tool." }, { status: 410 });
    }

    // ── Public Connector Catalog (no auth required) ──────────────────────
    // Returns available connectors from Nango + AI providers for onboarding discovery.
    // This bypasses the auth gate entirely, so it must attach its own CORS headers —
    // the browser's preflight OPTIONS for this path succeeds further down in this
    // handler, but that does not cover the actual GET response, which was returned
    // here before any Access-Control-Allow-Origin header was ever set. Onboarding
    // callers send `Content-Type: application/json` on every request (apiFetch),
    // which makes this a non-simple CORS request, so the missing header caused the
    // browser to block the response outright — surfacing as "Unable to load
    // connectors" in the onboarding connectors step.
    if (path === "/api/v1/connectors/catalog" && request.method === "GET" && url.searchParams.get("view") !== "marketplace") {
      const catalogResponse = await getConnectorCatalog(env as Env & { DB: D1Database });
      const catalogAllowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
      const corsResponse = new Response(catalogResponse.body, catalogResponse);
      return applyCorsHeaders(corsResponse, request, catalogAllowedOrigins, { credentials: true });
    }

    // ── Descope OAuth callback ───────────────────────────────────────────
    if (path === "/api/v1/descope/callback" && request.method === "POST") {
      return descopeCallback(request, env);
    }
    if (path === "/api/v1/descope/health" && request.method === "GET") {
      return descopeCallbackHealth(env);
    }
    if (path === "/api/v1/platform/effective-config/health" && request.method === "GET") {
      const boot = await ensureEffectiveConfigBoot(env);
      return new Response(
        JSON.stringify({
          status: boot.status,
          authority: boot.authority,
          environment: boot.bundle?.provenance.environment ?? null,
          envConfigSha: boot.bundle?.provenance.envConfigSha ?? null,
          mismatch: boot.mismatch ?? null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (path === "/internal/v1/twin/context:fetch") {
      return routeTwinMachineContextFetch(request, env);
    }

    // ── CORS ───────────────────────────────────���──────────────────────────
    let allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    let requestOrigin = request.headers.get("Origin") || "";
    // Only reflect an explicitly allowlisted origin. Never pair credentials with a wildcard or fallback origin.
    let corsOrigin = resolveCorsOrigin(request, allowedOrigins);
    const mcpOAuth = resolveMcpOAuthSurface(hostname, env);

    const isAuthPath =
      path === "/.well-known/oauth-authorization-server" ||
      path === "/.well-known/openid-configuration" ||
      path === "/.well-known/jwks.json" ||
      path === "/.well-known/ai-plugin.json" ||
      (path.startsWith("/oauth/") && !path.startsWith("/api/v1/auth/oauth/"));

    // 1. Authorization Server (auth.spineworkspace.com / auth.spineworkspace.local, or OAuth endpoints on gateway)
    if (isSpineWorkspaceSurfaceHost(hostname, "auth") || isAuthPath) {
      // CORS preflight for OAuth endpoints
      if (request.method === "OPTIONS") {
        return corsPreflight(request, allowedOrigins, { credentials: true });
      }

      // Serve ChatGPT / external AI plugin manifest
      if (path === "/.well-known/ai-plugin.json") {
        const pluginResponse = await getPluginManifest();
        return applyCorsHeaders(pluginResponse, request, allowedOrigins);
      }

      // Serve OAuth metadata (local — no proxy needed, references this domain)
      if (
        path === "/.well-known/oauth-authorization-server" ||
        path === "/.well-known/openid-configuration"
      ) {
        if (!mcpOAuth) return mcpOAuthUnavailable();
        const metadata = {
          issuer: `${mcpOAuth.issuer}`,
          authorization_endpoint: `${mcpOAuth.issuer}/oauth/authorize`,
          token_endpoint: `${mcpOAuth.issuer}/oauth/token`,
          registration_endpoint: `${mcpOAuth.issuer}/oauth/register`,
          revocation_endpoint: `${mcpOAuth.issuer}/oauth/revoke`,
          jwks_uri: `${mcpOAuth.issuer}/.well-known/jwks.json`,
          scopes_supported: [
            "mcp:tools",
            "mcp:resources",
            "tenant:read",
            "tenant:write",
            "memory:read",
            "memory:write",
            "continuity:read",
            "continuity:observe",
            "continuity:think",
            "continuity:write",
            "continuity:approve",
            "context:share",
          ],
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "client_credentials", "refresh_token"],
          token_endpoint_auth_methods_supported: [
            "client_secret_post",
            "client_secret_basic",
            "none",
          ],
        };
        const metadataResponse = new Response(JSON.stringify(metadata), {
          headers: { "Content-Type": "application/json" },
        });
        return applyCorsHeaders(metadataResponse, request, allowedOrigins);
      }

      // Serve JWKS containing our public key
      if (path === "/.well-known/jwks.json") {
        const jwksResponse = new Response(JSON.stringify({ keys: [PUBLIC_JWK] }), {
          headers: { "Content-Type": "application/json" },
        });
        return applyCorsHeaders(jwksResponse, request, allowedOrigins);
      }

      // ─── OAuth Endpoints: Proxy to the private OAuth implementation ─────────
      // auth.spineworkspace.com is the ONE public authorization node. The MCP
      // connector owns the private client registry, refresh-token logic, and
      // signing implementation, but is reachable here only through a Worker
      // service binding. mcp.spineworkspace.com remains a protected resource and
      // never becomes a second public authorization server.
      if (path.startsWith("/oauth/")) {
        const proxyHeaders = stripClientTrustHeaders(new Headers(request.headers));
        proxyHeaders.set("x-forwarded-host", hostname);
        proxyHeaders.set("x-forwarded-by", "spineworkspace-gateway");
        const gatewayAssertion = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
        if (gatewayAssertion) {
          proxyHeaders.set("cf-worker", "spineworkspace-gateway");
          proxyHeaders.set("x-iw-gateway-auth", gatewayAssertion);
        }

        const proxyRequest = new Request(request.url, {
          method: request.method,
          headers: proxyHeaders,
          body: request.body,
          redirect: "manual",
          ...({ duplex: "half" } as object),
        });

        // manual — the consent 302 must reach the browser verbatim; a follow
        // would try to retransmit the streamed body and throw.
        return env.MCP_CONNECTOR.fetch(proxyRequest);
      }

      if (isSpineWorkspaceSurfaceHost(hostname, "auth")) {
        const browserEntry = resolveAuthHostBrowserRedirect(url, request.method);
        if (browserEntry) return Response.redirect(browserEntry, 302);
        return new Response("Not Found", { status: 404 });
      }
    }

    // 2. Protected Resource Server (mcp.spineworkspace.com / mcp.spineworkspace.local)
    if (isSpineWorkspaceSurfaceHost(hostname, "mcp")) {
      if (!mcpOAuth) return mcpOAuthUnavailable();
      // Serve protected resource metadata
      if (path === "/.well-known/oauth-protected-resource") {
        const metadata = {
          resource: mcpOAuth.resource,
          authorization_servers: [mcpOAuth.issuer],
          scopes_supported: [
            "mcp:tools",
            "mcp:resources",
            "tenant:read",
            "tenant:write",
            "memory:read",
            "memory:write",
            "continuity:read",
            "continuity:observe",
            "continuity:think",
            "continuity:write",
            "continuity:approve",
            "context:share",
          ],
        };
        const metadataResponse = new Response(JSON.stringify(metadata), {
          headers: { "Content-Type": "application/json" },
        });
        return applyCorsHeaders(metadataResponse, request, allowedOrigins);
      }

      // Intercept MCP routes
      const isMcpPath =
        path === "/tools" ||
        path.startsWith("/tools/") ||
        path === "/invoke" ||
        path.startsWith("/invoke") ||
        path === "/mcp" ||
        path.startsWith("/mcp/") ||
        path === "/sessions" ||
        path.startsWith("/sessions/") ||
        path === "/config/mcp-server" ||
        path.startsWith("/config/") ||
        path.startsWith("/v1/mcp/") ||
        path.startsWith("/v1/spine-network/");

      if (isMcpPath) {
        const authHeader = request.headers.get("Authorization");
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
          return new Response(
            JSON.stringify({ error: "unauthorized", message: "Bearer token required" }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": corsOrigin,
                "Access-Control-Allow-Credentials": "true",
                Vary: "Origin",
                "WWW-Authenticate": `Bearer resource_metadata="https://${hostname}/.well-known/oauth-protected-resource"`,
              },
            }
          );
        }

        const token = authHeader.replace("Bearer ", "");
        const result = await verifyMcpSurfaceJWT(token, mcpOAuth, env);
        if (!result.valid || !result.payload) {
          return new Response(JSON.stringify({ error: "invalid_token", message: result.error }), {
            status: 401,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
              "WWW-Authenticate": `Bearer error="invalid_token", error_description="${result.error || "Invalid token"}", resource_metadata="https://${hostname}/.well-known/oauth-protected-resource"`,
            },
          });
        }

        const payload = result.payload;

        // Enrich headers and route to connector
        const enrichedHeaders = stripClientTrustHeaders(new Headers(request.headers));
        enrichedHeaders.set("x-tenant-id", payload.tenant_id);
        enrichedHeaders.set("x-user-id", payload.sub);
        enrichedHeaders.set("x-user-role", payload.role);
        enrichedHeaders.set("x-oauth-scope", payload.scope || "");
        const rawHostAdapter =
          (payload.host_adapter as string) || (payload as any).hostAdapter;
        const hostAdapter =
          typeof rawHostAdapter === "string" ? rawHostAdapter.trim() : "";
        if (hostAdapter) {
          enrichedHeaders.set("x-host-adapter", hostAdapter);
        }
        enrichedHeaders.set("cf-worker", "spineworkspace-gateway"); // internal trust assertion

        const enrichedRequest = createForwardRequest(request.url, request, enrichedHeaders);
        const response = await routeConnectorRequest(enrichedRequest, env);
        const corsResponse = new Response(response.body, response);
        corsResponse.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsResponse.headers.set("Access-Control-Allow-Credentials", "true");
        corsResponse.headers.set("Vary", "Origin");
        return corsResponse;
      }
    }

    // 3. Regular Domain Routing / API Gateway
    // All routes served from same domain, no split routing needed
    const API_PREFIXES = [
      "/api/",
      "/webhooks/",
      // MCP tool server public entrypoints (no JWT; mcp-connector enforces MCP key or JWT)
      "/tools",
      "/invoke",
      "/mcp",
      "/sessions",
      "/config",
      "/v1/mcp",
      "/v1/spine-network",
      "/admin/",
      "/stream/",
      "/health",
      "/metrics/",
      "/app",
      "/oauth/",
    ];
    // Legacy Gateway discovery points hosts to the one canonical MCP resource.
    if (request.method === "GET" && path === "/.well-known/oauth-protected-resource") {
      if (!mcpOAuth) return mcpOAuthUnavailable();
      return applyCorsHeaders(
        Response.json({
          resource: mcpOAuth.resource,
          authorization_servers: [mcpOAuth.issuer],
          scopes_supported: ["continuity:read", "continuity:observe", "continuity:think", "continuity:write", "continuity:approve"],
        }),
        request,
        allowedOrigins
      );
    }
    if (request.method === "GET" && path === "/connectors/chatgpt") {
      if (!mcpOAuth) return mcpOAuthUnavailable();
      return applyCorsHeaders(
        Response.json({
          host: "chatgpt",
          name: "Spine Network",
          connection: "custom",
          mcp_url: mcpOAuth.serverUrl,
          auth: "oauth2",
          authorization_server: mcpOAuth.issuer,
          marketplace: {
            channel: "chatgpt",
            status: "unpublished",
            direct_when: "active",
            direct_mcp_url: mcpOAuth.serverUrl,
          },
          custom_connector: {
            name: "Spine Network",
            server_url: mcpOAuth.serverUrl,
            authentication: "oauth",
          },
        }),
        request,
        allowedOrigins
      );
    }

    const isApiRoute = API_PREFIXES.some((prefix) => path.startsWith(prefix));
    if (!isApiRoute && path !== "/pricing" && path !== "/pricing/") {
      // Root path health check
      if (path === "/" || path === "") {
        return new Response(JSON.stringify({ status: "ok", service: "spineworkspace-gateway" }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      // Non-API routes return 404 in local dev (no origin to pass through to)
      return new Response("Not Found", { status: 404 });
    }

    // 🟢 PRICING → redirect to app
    if (path === "/pricing" || path === "/pricing/") {
      return Response.redirect("https://app.spineworkspace.com", 301);
    }

    // 🔵 API ROUTES - Continue with existing gateway logic
    allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    requestOrigin = request.headers.get("Origin") || "";
    // Keep API responses credential-safe: only explicitly allowlisted origins are reflected.
    corsOrigin = resolveCorsOrigin(request, allowedOrigins);

    // CORS preflight
    if (request.method === "OPTIONS") {
      const discoveryOptions = platformDiscoveryOptionsResponse(path);
      if (discoveryOptions) return discoveryOptions;

      // Route-scoped, credential-less preflight for the two PUBLIC form routes
      // (spineworkspace.com → contact/newsletter). Only fires for an exact
      // website origin on exactly those paths; otherwise falls through to the
      // normal credentialed app-origin preflight below, which grants a website
      // origin nothing.
      if (isPublicFormPath(path)) {
        const publicFormOrigins = parseAllowedOrigins(env.PUBLIC_FORM_ORIGINS);
        const formPreflight = publicFormPreflight(request, publicFormOrigins);
        if (formPreflight) return formPreflight;
      }

      return corsPreflight(request, allowedOrigins, { credentials: true });
    }

    // IP-based edge throttling for all ingress requests.
    try {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const ipRateKey = `ip:${ip}:${Math.floor(Date.now() / 60000)}`;
      const currentIpCount = parseInt((await env.RATE_LIMITS.get(ipRateKey)) || "0", 10);
      if (currentIpCount >= 100) {
        logGatewayEvent("rate_limited_ip", { ip });
        return new Response("Rate limited", {
          status: 429,
          headers: { "Content-Type": "text/plain", "Access-Control-Allow-Origin": corsOrigin },
        });
      }
      await env.RATE_LIMITS.put(ipRateKey, String(currentIpCount + 1), { expirationTtl: 120 });

      // Per-route rate limiting for AI endpoints (stricter than general IP limit)
      const AI_RATE_LIMITS: Record<string, number> = {
        "/api/v1/brainstorm": 20,
        "/api/v1/cognitive/context-to-truth": 10,
        "/api/v1/intelligence": 60,
      };
      for (const [routePrefix, maxPerMin] of Object.entries(AI_RATE_LIMITS)) {
        if (path.startsWith(routePrefix)) {
          const userId = request.headers.get("x-user-id") || `ip:${ip}`;
          const aiRateKey = `ai:${userId}:${routePrefix}:${Math.floor(Date.now() / 60000)}`;
          const aiCount = parseInt((await env.RATE_LIMITS.get(aiRateKey)) || "0", 10);
          if (aiCount >= maxPerMin) {
            return new Response(
              JSON.stringify({
                error: "Rate limit exceeded for AI endpoint",
                retry_after: 60 - (Math.floor(Date.now() / 1000) % 60),
              }),
              {
                status: 429,
                headers: {
                  "Content-Type": "application/json",
                  "Access-Control-Allow-Origin": corsOrigin,
                },
              }
            );
          }
          await env.RATE_LIMITS.put(aiRateKey, String(aiCount + 1), { expirationTtl: 120 });
          break;
        }
      }
    } catch (err) {
      // SECURITY FIX (H5): Fail-open on rate limit KV errors.
      // Rate limiting is defense-in-depth, not auth. A KV transient failure
      // should NOT 503 all traffic (self-DoS). Log and allow the request.
      console.error("IP rate limiting check failed (allowing — non-critical):", err);
    }

    // Machine credentials have their own bounded read lane. They never become
    // product sessions or inherit the human route dispatcher's permissions.
    if (path.startsWith("/api/v1/key-access/") || /^Bearer spk_/i.test(request.headers.get("authorization") ?? "")) {
      try {
        if (!env.TENANT_RATE_LIMITER) throw new Error("Machine traffic throttle unavailable");
        const admitted = await env.TENANT_RATE_LIMITER.limit({
          key: `api-key-ingress:${request.headers.get("cf-connecting-ip") || "unknown"}`,
        });
        if (!admitted.success) return withAllowlistedCors(Response.json({ error: "rate_limited" }, {
          status: 429, headers: { "cache-control": "private, no-store", "retry-after": "60" },
        }), request, allowedOrigins);
      } catch {
        return withAllowlistedCors(Response.json({ error: "api_keys_unavailable" }, {
          status: 503, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      return withAllowlistedCors(await handleApiKeyAccessGateway(request, { tenants: env.TENANTS }), request, allowedOrigins);
    }

    // Vercel `connect` runtime: a service identity (Vercel OIDC), never a human
    // session. It can only lease extraction work and deliver records for
    // installations an owner/admin bound; it cannot reach any other route.
    if (isConnectServicePath(path)) {
      const identity = await verifyVercelServiceToken(request.headers.get("authorization"), vercelOidcPolicy(env));
      if (!identity.ok) {
        return Response.json({ error: identity.code }, { status: identity.status, headers: { "cache-control": "private, no-store" } });
      }
      return routeConnectService(request, {
        db: env.DB, queue: env.PIPELINE_QUEUE, syncIntervalMs: syncIntervalMs(env),
      });
    }

    // Body size limits (10 MB general, 1 MB webhooks)
    const contentLength = parseInt(request.headers.get("Content-Length") || "0", 10);
    if (contentLength > 0) {
      const MAX_BODY_BYTES = path.startsWith("/webhooks") ? 1 * 1024 * 1024 : 10 * 1024 * 1024;
      if (contentLength > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: "Payload too large" }), {
          status: 413,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
    }

    // Node/Vercel Web uses these bounded HTTP counterparts of Worker bindings.
    // They resolve their own verified session authority before any private call.
    const workspaceHttpResponse = await routeWorkspaceHttp(request, env, ctx);
    if (workspaceHttpResponse) {
      return applyCorsHeaders(workspaceHttpResponse, request, allowedOrigins, { credentials: true });
    }

    // Health check
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ status: "ok", service: "gateway", ts: Date.now(), build: readBuildMarker(env as unknown as BuildMarkerEnv) }), {
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": corsOrigin },
      });
    }

    // Public Platform API discovery is intentionally read-only. It exposes
    // stable package, service, and endpoint contracts, never direct Worker
    // bindings or mutable operational state.
    if (isPlatformDiscoveryPath(path)) {
      const platformResponse = routePlatformDiscoveryRequest(request);
      if (platformResponse) return platformResponse;
    }

    // Readiness check — probes all downstream services
    if (url.pathname === "/health/ready") {
      const services: Array<{ name: string; binding: string; fetcher?: Fetcher }> = [
        { name: "connector", binding: "CONNECTOR", fetcher: env.CONNECTOR },
        { name: "pipeline", binding: "PIPELINE", fetcher: env.PIPELINE },
        { name: "intelligence", binding: "INTELLIGENCE", fetcher: env.INTELLIGENCE },
        { name: "knowledge", binding: "KNOWLEDGE", fetcher: env.KNOWLEDGE },
        { name: "bff", binding: "BFF", fetcher: env.BFF },
        { name: "webhook-ingress", binding: "WEBHOOK_INGRESS", fetcher: env.WEBHOOK_INGRESS },
        { name: "folder-watcher", binding: "FOLDER_WATCHER", fetcher: env.FOLDER_WATCHER },
      ];

      const results = await Promise.all(
        services.map(async (svc) => {
          if (!svc.fetcher)
            return { name: svc.name, healthy: false, error: "binding_not_configured" };
          const probe = await probeService(svc.name, svc.fetcher, 3000);
          return {
            name: svc.name,
            healthy: probe.healthy,
            latency_ms: probe.latencyMs,
            status: probe.status,
            error: probe.error,
          };
        })
      );

      const allHealthy = results.every((r) => r.healthy);
      return new Response(
        JSON.stringify({
          status: allHealthy ? "ready" : "degraded",
          service: "gateway",
          ts: Date.now(),
          services: results,
        }),
        {
          status: allHealthy ? 200 : 503,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    if (url.pathname === "/metrics/signals") {
      // Require authentication — this endpoint exposes operational data
      const metricsAuth = request.headers.get("Authorization");
      if (!metricsAuth?.startsWith("Bearer ")) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
            "Access-Control-Allow-Credentials": "true",
            Vary: "Origin",
          },
        });
      }

      if (!isSignalsEnabled(env)) {
        return new Response(
          JSON.stringify({
            recent_signals: [],
            hitl_pending: { pending: 0 },
            pipeline_latency: null,
            enabled: false,
          }),
          {
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          }
        );
      }

      const recentSignals = await readRecentSignals(env.SIGNAL_CACHE);
      const hitlPending = await readHitlPending(env.BFF);
      const lastPipeline = Number((await env.METRICS?.get("last_pipeline")) || "0");
      const pipelineLatency = lastPipeline > 0 ? Date.now() - lastPipeline : null;

      return new Response(
        JSON.stringify({
          recent_signals: recentSignals.slice(0, 50),
          hitl_pending: hitlPending,
          pipeline_latency: pipelineLatency,
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // ADK Capabilities API — exposes the capability resolver for introspection
    // and plan-tier gating. Authenticated endpoint.
    // ════════════════════════════════════════════════════════════════════════��══
    if (url.pathname === "/api/v1/capabilities" && request.method === "GET") {
      // Finding B remediation: authenticate and resolve tenant authority from
      // verified identity + active membership. Never trust x-tenant-id as an
      // authorization credential, and never treat a bearer token's mere
      // presence as authentication.
      const authority = await resolveRequestAuthority(request, env);
      if (!authority.ok) return authorityDenialResponse(authority, corsOrigin);
      const tenantId = authority.tenantId as string;
      const authHeader = request.headers.get("Authorization");
      const tenantRow = await env.DB.prepare(
        "SELECT subscription_tier FROM tenant_spine_config WHERE tenant_id = ?"
      )
        .bind(tenantId)
        .first<{ subscription_tier: string }>();
      const tier = tenantRow?.subscription_tier ?? "free";

      // Resolve capabilities from canonical metadata (Integration Management MCP)
      // instead of the static BUILTIN_CAPABILITIES list.
      const integrationManagement = env.INTEGRATION_MANAGEMENT_MCP;
      let available: Array<{
        name: string;
        description: string;
        min_tier: string;
        channel: string;
      }> = [];

      if (integrationManagement) {
        try {
          const response = await integrationManagement.fetch(
            "https://projection-authority.internal/api/v1/capability-registry/bindings",
            {
              method: "GET",
              headers: {
                "Content-Type": "application/json",
                "X-Tenant-Id": tenantId,
                Authorization: authHeader ?? "",
              },
            }
          );
          if (response.ok) {
            const body = (await response.json()) as {
              bindings: Array<{
                capability_id: string;
                display_name?: string;
                description?: string;
                channel?: string;
              }>;
            };
            available = (body.bindings ?? []).map((b) => ({
              name: b.capability_id,
              description: b.display_name ?? b.description ?? "",
              min_tier: "free",
              channel: b.channel ?? "integration",
            }));
          }
        } catch {
          // Fall through to empty list
        }
      }

      if (available.length === 0) {
        // Fallback to static ADK registry if Integration Management unreachable
        const { CapabilityRegistry, BUILTIN_CAPABILITIES } = await import("@spineworkspace/adk");
        const registry = new CapabilityRegistry(BUILTIN_CAPABILITIES);
        available = registry.list(tier).map((c: any) => ({
          name: c.name,
          description: c.description,
          min_tier: c.min_tier,
          channel: c.channel,
        }));
      }

      return new Response(
        JSON.stringify({
          contract: "capability-fabric.list",
          tier,
          capabilities: available.map((c: any) => ({
            name: c.name,
            description: c.description,
            min_tier: c.min_tier,
            channel: c.channel,
          })),
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    const platformClosureResponse = await handlePlatformClosureRoute({
      request,
      pathname: url.pathname,
      env,
      corsOrigin,
      resolveAuthority: async () => {
        const authority = await resolveRequestAuthority(request, env);
        if (!authority.ok) {
          return { ok: false, response: authorityDenialResponse(authority, corsOrigin) };
        }
        return {
          ok: true,
          authority: {
            tenantId: authority.tenantId as string,
            userId: authority.userId,
            // AuthorityOk carries no workspace, and `resolveWorkspaceScope`
            // is declared much later in this handler: calling it here would be
            // a temporal-dead-zone failure. Derive the tenant's primary
            // workspace instead, which is the same rule used below.
            workspaceId:
              authority.tenantId && env.DB
                ? ((await findTenantPrimaryWorkspaceId(env.DB, authority.tenantId)) ?? undefined)
                : undefined,
            role: authority.role,
          },
        };
      },
    });
    if (platformClosureResponse) return platformClosureResponse;

    // LEGACY INTROSPECTION — not a canonical capability path.
    //
    // This route calls the ADK tier/connector resolver (@spineworkspace/adk),
    // which is a different vocabulary from the canonical Capability Fabric
    // (packages/capability: semantic intent → authoritative binding →
    // Governance). It returns a route *descriptor* only: it never executes,
    // never issues a plan, and its output must never be consumed as
    // authorization evidence. Governed resolution lives at
    //   POST {govern}/v1/capability/prepare   (canonical, service-to-service)
    //   POST /api/v1/workbench/capabilities/resolve + /execute (workbench)
    //
    // Live callers (introspection only):
    //   apps/web/lib/spineworkspace/client.ts        — capability preview
    //   apps/web/lib/platform/api/client.ts         — platform explorer
    //   apps/web/lib/platform/gateway-client.ts     — platform explorer
    //
    // Retirement dependency: callers migrate to the canonical resolver surface
    // (govern /v1/capabilities or a governed public resolve route) once the
    // workbench manifest lanes fully subsume platform-explorer previews.
    if (url.pathname === "/api/v1/capabilities/resolve" && request.method === "POST") {
      // Finding B remediation: authenticate and resolve tenant + principal
      // authority from verified identity and active membership. Never trust
      // x-tenant-id / x-user-id / x-user-role as authorization credentials.
      const authority = await resolveRequestAuthority(request, env);
      if (!authority.ok) return authorityDenialResponse(authority, corsOrigin);
      const tenantId = authority.tenantId as string;
      const body = (await request.json().catch(() => null)) as any;
      if (!body?.capability) {
        return new Response(JSON.stringify({ error: "Missing 'capability' in body" }), {
          status: 400,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      const { createResolver } = await import("@spineworkspace/adk");
      const resolver = createResolver(env.SESSIONS);
      const tenantCtx = await resolver.getTenantContext(tenantId, env.DB);
      if (!tenantCtx) {
        return new Response(JSON.stringify({ error: "Tenant not found" }), {
          status: 404,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      const userId = authority.userId;
      const role = authority.role || "member";
      const routingCtx = resolver.buildContext(tenantCtx, userId, role);

      const result = await resolver.resolve({
        capability: body.capability,
        arguments: body.arguments || {},
        context: routingCtx,
      });
      const status = result.resolved
        ? 200
        : result.error === "PLAN_INSUFFICIENT"
          ? 403
          : result.error === "CAPABILITY_NOT_FOUND"
            ? 404
            : result.error === "CONNECTOR_SYNCING"
              ? 202
              : 403;
      return new Response(JSON.stringify({ ...result, resolution_class: "legacy_introspection" }), {
        status,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": corsOrigin },
      });
    }

    if (
      (url.pathname === "/api/v1/public/contact" || url.pathname === "/api/v1/public/newsletter") &&
      request.method === "POST"
    ) {
      const response = await routeSupportRequest(request, env);
      const corsResponse = new Response(response.body, response);
      // App origins (ALLOWED_ORIGINS): keep today's credentialed grant.
      const appOrigin = corsOrigin;
      if (appOrigin) {
        corsResponse.headers.set("Access-Control-Allow-Origin", appOrigin);
        corsResponse.headers.set("Access-Control-Allow-Credentials", "true");
        corsResponse.headers.set("Vary", "Origin");
      } else {
        // Website origins (PUBLIC_FORM_ORIGINS): route-scoped, NO credentials.
        // Disjoint from ALLOWED_ORIGINS, so this only fires for a website origin
        // that the app-origin branch did not match.
        const publicFormOrigins = parseAllowedOrigins(env.PUBLIC_FORM_ORIGINS);
        applyPublicFormCors(corsResponse, request, publicFormOrigins);
      }
      return corsResponse;
    }

    // Raw /invoke is an internal migration seam. Public callers use the
    // semantic Bridge or the MCP resource host; never turn a browser Bearer
    // token into permission to invoke raw storage tools.
    if (url.pathname === "/invoke" || url.pathname.startsWith("/invoke/")) {
      return new Response(
        JSON.stringify({
          error: "deprecated_surface",
          message: "Use the semantic IW-Spine-Network MCP interface.",
        }),
        {
          status: 410,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    // Main-domain Bridge requests are product traffic. Verify the app JWT
    // before deriving identity headers or adding the private Gateway
    // assertion. Merely presenting `Bearer anything` is never enough.
    if (
      url.pathname === "/tools" ||
      url.pathname.startsWith("/tools/") ||
      url.pathname === "/mcp" ||
      url.pathname.startsWith("/mcp/") ||
      url.pathname === "/sessions" ||
      url.pathname.startsWith("/sessions/") ||
      url.pathname === "/config/mcp-server" ||
      url.pathname.startsWith("/config/") ||
      url.pathname.startsWith("/v1/mcp/") ||
      url.pathname.startsWith("/v1/spine-network/") ||
      // App/npm tool calls need verified membership and workspace resolution
      // below. The transport routes keep their OAuth resource-server gate.
      (url.pathname.startsWith("/api/v1/spine-network/")
        && !(request.method === "POST" && url.pathname.startsWith("/api/v1/spine-network/tools/")))
      || isWorkbenchMcpTransport(url.pathname)
    ) {
      if (!mcpOAuth) return mcpOAuthUnavailable();
      const mcpAuthHeader = request.headers.get("Authorization");
      if (!mcpAuthHeader || !mcpAuthHeader.startsWith("Bearer ")) {
        return new Response(
          JSON.stringify({
            error: "unauthorized",
            message: "Bearer token required for MCP routes",
          }),
          {
            status: 401,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
              "WWW-Authenticate":
                `Bearer resource_metadata="${mcpOAuth.resource}/.well-known/oauth-protected-resource"`,
            },
          }
        );
      }

      let result = await verifyMcpSurfaceJWT(mcpAuthHeader.slice(7), mcpOAuth, env);
      if (!result.valid && (url.pathname.startsWith("/api/v1/spine-network/") || isWorkbenchMcpTransport(url.pathname))) {
        // Workbench API transports accept the signed app session. The public
        // /mcp resource path keeps the MCP audience only.
        const applicationOAuth = applicationBridgeOAuthSurface(mcpOAuth, env);
        if (applicationOAuth) result = await verifyMcpSurfaceJWT(mcpAuthHeader.slice(7), applicationOAuth, env);
      }
      if (!result.valid || !result.payload?.tenant_id || !result.payload.sub) {
        return new Response(
          JSON.stringify({
            error: "invalid_token",
            message: result.error || "A tenant-bound application token is required for this route.",
          }),
          {
            status: 401,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          }
        );
      }

      // Never pass caller-controlled identity through to the trusted connector
      // assertion. The signed JWT is the only source for these fields.
      const enrichedHeaders = stripClientTrustHeaders(new Headers(request.headers));
      enrichedHeaders.set("x-tenant-id", result.payload.tenant_id);
      enrichedHeaders.set("x-user-id", result.payload.sub);
      enrichedHeaders.set("x-user-role", result.payload.role || "Member");
      enrichedHeaders.set("x-oauth-scope", result.payload.scope || "");
      const rawHostAdapter =
        (result.payload.host_adapter as string) || (result.payload as any).hostAdapter;
      const hostAdapter =
        typeof rawHostAdapter === "string" ? rawHostAdapter.trim() : "";
      if (hostAdapter) {
        enrichedHeaders.set("x-host-adapter", hostAdapter);
      }

      const verifiedRequest = createForwardRequest(request.url, request, enrichedHeaders);
      const response = await routeConnectorRequest(verifiedRequest, env);
      const corsResponse = new Response(response.body, response);
      corsResponse.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsResponse.headers.set("Access-Control-Allow-Credentials", "true");
      corsResponse.headers.set("Vary", "Origin");
      return corsResponse;
    }

    // Webhook routes bypass auth (they use signature verification)
    if (url.pathname.startsWith("/webhooks")) {
      // Billing webhooks are verified in billing service itself.
      if (
        url.pathname.startsWith("/webhooks/billing") ||
        url.pathname.startsWith("/webhooks/stripe") ||
        url.pathname.startsWith("/webhooks/razorpay")
      ) {
        return routeRequest(request, env, "INTERNAL_BILLING");
      }

      const provider = url.pathname.split("/webhooks/")[1]?.split("/")[0] || "unknown";
      const isValid = await verifyWebhook(provider, request.clone(), env);
      if (!isValid) {
        logGatewayEvent("webhook_rejected", { provider, path: url.pathname });
        return new Response("Unauthorized", {
          status: 401,
          headers: { "Content-Type": "text/plain", "Access-Control-Allow-Origin": corsOrigin },
        });
      }
      logGatewayEvent("webhook_verified", { provider, path: url.pathname });

      // Route verified webhooks to WEBHOOK_INGRESS (real-time + pipeline). Falls back to CONNECTOR if not deployed.
      return routeWebhookIngressRequest(request, env);
    }

    // ─── Nango OAuth callback (public, no JWT — user returning from provider) ──
    if (
      url.pathname === "/api/v1/integrations/callback" ||
      url.pathname === "/api/v1/integrations/callback/"
    ) {
      const cbResp = await handleNangoCallback(request, env);
      return cbResp;
    }

    // An invitee has no membership yet. This exact route verifies issuer identity
    // and verified email again at the invitation owner before any acceptance.
    if (path === "/api/v1/invitations/preview" || path === "/api/v1/invitations/accept") {
      return applyCorsHeaders(await handleInvitationEntry(request, env), request, allowedOrigins, { credentials: true });
    }

    // One-time membership recovery: the person has no membership in the tenants being
    // recovered yet. Same exception shape as invitations; Tenants verifies the signed approval.
    if (path === "/api/v1/recovery/memberships") {
      return applyCorsHeaders(await handleMembershipRecoveryEntry(request, env), request, allowedOrigins, { credentials: true });
    }

    let email = "";
    let authHeader = request.headers.get("Authorization");
    // Support query parameter token fallback for EventSource/SSE/WebSockets which cannot send headers
    if (
      !authHeader &&
      (path.startsWith("/stream") ||
        path.startsWith("/ws") ||
        path.startsWith("/sse") ||
        path.startsWith("/api/v1/stream"))
    ) {
      const tokenParam = url.searchParams.get("token");
      if (tokenParam) {
        authHeader = `Bearer ${tokenParam}`;
      }
    }
    const isRetiredLegacyAuthPath =
      path === "/api/auth/register" ||
      path === "/api/auth/login" ||
      path === "/api/auth/register/" ||
      path === "/api/auth/login/" ||
      path === "/api/auth/me";

    if (isRetiredLegacyAuthPath) {
      if (request.method === "OPTIONS") {
        return corsPreflight(request, allowedOrigins, { credentials: true });
      }
      return withAllowlistedCors(
        new Response(
          JSON.stringify({
            error: "legacy_auth_retired",
            message: "Legacy Hub Controller auth routes are retired. Use Neon Auth / One Auth at /api/v1/auth/*.",
          }),
          { status: 410, headers: { "Content-Type": "application/json" } }
        ),
        request,
        allowedOrigins
      );
    }

    const isAuthApiPath =
      path === "/api/v1/auth/signup" ||
      path === "/api/v1/auth/login" ||
      path === "/api/v1/auth/signup/" ||
      path === "/api/v1/auth/login/" ||
      path === "/api/v1/auth/me" ||
      path === "/api/v1/auth/update" ||
      // Social OAuth (Google/GitHub) start + callback — public browser navigations.
      /^\/api\/v1\/auth\/oauth\/(google|github)\/(start|callback)$/.test(path);
    const isPublicAuthRoute =
      isAuthApiPath &&
      (request.method === "POST" ||
        request.method === "GET" ||
        request.method === "PATCH" ||
        request.method === "OPTIONS");

    // CORS preflight for public auth routes — respond immediately. Only an
    // exact allowlisted origin (per lane, ALLOWED_ORIGINS) is reflected; a
    // foreign origin gets no ACAO and no credentials.
    if (isAuthApiPath && request.method === "OPTIONS") {
      return corsPreflight(request, allowedOrigins, { credentials: true });
    }

    if (isPublicAuthRoute) {
      // Route public auth request directly
      for (const [prefix, target] of ROUTES) {
        if (url.pathname.startsWith(prefix)) {
          const response = await routeRequest(request, env, target);
          return withAllowlistedCors(response, request, allowedOrigins);
        }
      }
    }

    // Non-/api/v1 API paths remain subject to Gateway auth/billing/RBAC.
    // hub-controller-api is not an unauthenticated bypass.

    let user = { id: "", email: "" };
    let profile: {
      tenant_id: string | null;
      requested_tenant_id?: string | null;
      org_id: string | null;
      team_id: string | null;
      role: string;
      needsTenantSelection?: boolean;
    } | null = { tenant_id: null, org_id: null, team_id: null, role: "member" };
    // Set inside the Descope branch when a host access key resolves — carries
    // the minted adapter identity for the trusted forwarding channel.
    let resolvedHostAdapter: string | undefined;
    // New personal provider-intent routes require the product's verified Neon
    // identity. Legacy CF Access/native identities are not interchangeable.
    let verifiedProductUserId: string | null = null;
    let verifiedToolScope: string | undefined;

    const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
    const headerTenantId = request.headers.get("x-tenant-id");

    if (assertion) {
      // 1. Cloudflare Zero Trust Authentication (Production Mode)
      const verified = await verifyZeroTrustToken(assertion, env);
      if (!verified) {
        return new Response(JSON.stringify({ error: "Invalid Cloudflare Access Token" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      email = verified.email;
      user = { id: `user-cf-${email.split("@")[0]}`, email };

      // Cloudflare Access authenticates the person. It does not grant a tenant.
      // Membership is loaded from the tenant store, never from email domain.
      profile = await fetchProfileByEmail(email, env);
    } else if (authHeader && authHeader.startsWith("Bearer ")) {
      const bearerToken = authHeader.replace("Bearer ", "");
      const applicationAuth = applicationAuthConfig(env);

      // The npm semantic facade accepts our consent-bound MCP credentials as
      // well as application sessions. Verify native signatures first and pin
      // issuer/audience exactly; unverified claims never choose authority.
      const semanticToolRequest = request.method === "POST" && url.pathname.startsWith("/api/v1/spine-network/tools/");
      let nativeVerification = semanticToolRequest && bearerToken.split(".").length === 3
        ? await verifyMcpSurfaceJWT(bearerToken,
            { issuer: applicationAuth.issuer, resource: applicationAuth.audience }, env)
        : null;
      if (semanticToolRequest && bearerToken.split(".").length === 3 && !nativeVerification?.valid && mcpOAuth) {
        nativeVerification = await verifyMcpSurfaceJWT(bearerToken, mcpOAuth, env);
      }
      const nativeClaims = nativeVerification?.valid ? nativeVerification.payload : undefined;
      const nativeAudiences = Array.isArray(nativeClaims?.aud) ? nativeClaims.aud : [nativeClaims?.aud];
      const nativeMcp = Boolean(mcpOAuth && nativeClaims?.iss === mcpOAuth.issuer
        && nativeAudiences.includes(mcpOAuth.resource));
      const nativeApp = nativeClaims?.iss === applicationAuth.issuer
        && nativeAudiences.includes(applicationAuth.audience);
      const nativeSemantic = nativeMcp || nativeApp;

      // Product sessions resolve through Neon Auth. A configured identity
      // issuer that does not verify fails closed. The resolver does not
      // accept Descope JWTs.
      const productIdentity = Boolean(
        neonAuthBaseUrlFromEnv(env) || env.AUTH_PROVIDER_PROJECT_ID || env.DESCOPE_PROJECT_ID,
      );
      if (productIdentity && !nativeSemantic) {
        const descopePrincipal = await resolveIdentityPrincipal(bearerToken, env);
        if (!descopePrincipal) {
          return new Response(JSON.stringify({ error: "Invalid identity session token" }), {
            status: 401,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          });
        }

        user = { id: descopePrincipal.userId, email: descopePrincipal.email || "" };
        verifiedProductUserId = descopePrincipal.userId;

        // Sign-in: authenticated principal → verified membership → that tenant.
        // No tenant-specific branch. A D1 LIMIT 1 row is not a default.
        const isHostPrincipal = !user.email && descopePrincipal.roles?.includes("host");
        if (isHostPrincipal) resolvedHostAdapter = descopePrincipal.hostAdapter;
        if (headerTenantId) {
          // Application-session tenant choice is a hint. Recheck active durable
          // membership on every request; delegated MCP tokens never enter this branch.
          const authority = await resolveRequestAuthority(request, env);
          if (!authority.ok) return authorityDenialResponse(authority, corsOrigin);
          profile = { tenant_id: authority.tenantId, org_id: null, team_id: null, role: isHostPrincipal ? "host" : authority.role };
        } else if (descopePrincipal.needsTenantSelection) {
          profile = {
            tenant_id: null,
            org_id: null,
            team_id: null,
            role: descopePrincipal.roles?.[0] || "member",
            needsTenantSelection: true,
          };
        } else if (descopePrincipal.tenantId) {
          const sync = await ensureVerifiedTenantMembership(env, {
            tenantId: descopePrincipal.tenantId,
            principalId: user.id,
            email: user.email,
            roles: descopePrincipal.roles,
          });
          if (!sync.ok) {
            const denied = sync.code === "MEMBERSHIP_INACTIVE" || sync.code === "MEMBERSHIP_PRINCIPAL_MISMATCH";
            return new Response(
              JSON.stringify({ error: sync.code, message: sync.message, retryable: !denied }),
              {
                status: denied ? 403 : 503,
                headers: {
                  "Content-Type": "application/json",
                  "Access-Control-Allow-Origin": corsOrigin,
                },
              }
            );
          }
          const principalMemberships = env.DB ? await listPrincipalMemberships(env.DB, user.id) : [];
          const selectedMembership = principalMemberships.find((membership) => membership.tenantId === descopePrincipal.tenantId);
          if (!selectedMembership) return Response.json({ error: "membership_required" }, { status: 403 });
          const storeProfile = { role: selectedMembership.role, team_id: null };
          const workspaceId = env.DB
            ? await findTenantPrimaryWorkspaceId(env.DB, descopePrincipal.tenantId).catch(
                () => null
              )
            : null;
          profile = {
            tenant_id: descopePrincipal.tenantId as any,
            org_id: (descopePrincipal.organizationId || null) as any,
            team_id: storeProfile?.team_id ?? workspaceId,
            role: isHostPrincipal
              ? "host"
              : storeProfile?.role || descopePrincipal.roles?.[0] || "member",
          };
        } else {
          profile = null;
          const needsSelection = Boolean(descopePrincipal.needsTenantSelection);
          if (needsSelection) {
            profile = { tenant_id: null, org_id: null, team_id: null, role: "member", needsTenantSelection: true };
          }
          if (!needsSelection && env.DB) {
            const memberships = await listPrincipalMemberships(env.DB, user.id);
            if (memberships.length > 1) {
              profile = {
                tenant_id: null,
                org_id: null,
                team_id: null,
                role: descopePrincipal.roles?.[0] || "member",
                needsTenantSelection: true,
              };
            } else if (memberships.length === 1) {
              profile = {
                tenant_id: memberships[0].tenantId as any,
                org_id: null,
                team_id: null,
                role: memberships[0].role,
              };
            }
          }
          if (!profile || !profile.tenant_id) {
            profile = {
              tenant_id: null,
              org_id: null,
              team_id: null,
              role: descopePrincipal.roles?.[0] || "member",
              needsTenantSelection: Boolean(profile?.needsTenantSelection || needsSelection),
            };
          }
        }
      }

      // 2. Verified native semantic token or legacy app session.
      else {
        // Native tool credentials must match an exact deployment surface.
        // Do not let the permissive legacy verifier admit a foreign resource.
        if (semanticToolRequest && !nativeSemantic) {
          return Response.json({ error: "invalid_token" }, { status: 401 });
        }
        const result = nativeSemantic ? nativeVerification! : await verifyJWT(
          bearerToken,
          applicationAuth.issuer,
          applicationAuth.audience,
          oauthVerifyKey(env),
          env.OAUTH_HS256_SECRET,
          { descopeProjectId: resolveIdentityProjectIdForRuntime(env) ?? env.DESCOPE_PROJECT_ID }
        );

        if (!result.valid || !result.payload) {
          return new Response(
            JSON.stringify({ error: `Invalid Authorization Token: ${result.error || "unknown"}` }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": corsOrigin,
              },
            }
          );
        }

        const payload = result.payload;
        // Native application sessions use "full" as a session marker, not an
        // OAuth capability grant. Delegated tokens retain their exact scopes.
        const nativeSession = payload.scope === "full"
          && payload.iss === applicationAuth.issuer
          && payload.aud === applicationAuth.audience;
        verifiedToolScope = nativeSession ? undefined : (typeof payload.scope === "string" ? payload.scope : "");
        user = { id: payload.sub || "", email: (payload as any).email || "" };

        // SECURITY (tenant isolation): a verified legacy-JWT signature proves the
        // caller's identity only. It does NOT establish active tenant membership.
        // The tenant and role are resolved ONLY from trusted `tenant_users`
        // membership rows (status='active'). The token's `tenant_id` / `role`
        // claims are never used to grant access — a forged or stale claim must not
        // reach another tenant. A missing, inactive, revoked, or unresolved
        // membership yields no tenant (protected routes then fail closed with
        // TENANT_REQUIRED). A failed membership lookup fails closed (503) rather
        // than falling back to the token. Never fabricate a tenant from the user
        // id, email domain, or the token. Multi-tenant users must select an
        // authorized tenant (payload.tenant_id is honored only when it is itself a
        // verified membership, via profileFromMembershipRows).
        const tenantsDb = env.DB || null;
        if (!tenantsDb) {
          // No membership store: membership cannot be verified. Fail closed —
          // never grant a tenant from the token alone.
          console.error("[gateway] legacy JWT auth: membership store unavailable (denying)");
          return new Response(
            JSON.stringify({ error: "membership_store_unavailable", code: "MEMBERSHIP_STORE_UNAVAILABLE", retryable: true }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": corsOrigin,
              },
            }
          );
        }
        try {
          const memberships = await tenantsDb
            .prepare(
              `SELECT COALESCE(principal_id, id) AS id, tenant_id, role FROM tenant_users
                WHERE ${SQL_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
            )
            .bind(user.id, user.id)
            .all<{ id: string; tenant_id: string; role: string }>();
          const rows = memberships.results ?? [];
          // A delegated MCP grant is pinned to its consenting tenant. Losing
          // that membership cannot rebind it to another remaining workspace.
          if (nativeMcp && (!payload.tenant_id || !rows.some(row => row.tenant_id === payload.tenant_id))) {
            return Response.json({ error: "delegated_membership_inactive" }, { status: 403 });
          }
          if (rows.length === 0) {
            // Authenticated but no active membership: do NOT fall back to the
            // token's tenant_id/role. No verified tenant is granted here. New
            // users proceed to onboarding (which provisions from userId/email);
            // protected routes fail closed downstream (TENANT_REQUIRED).
            profile = {
              tenant_id: null,
              requested_tenant_id: (typeof payload.tenant_id === "string" && payload.tenant_id) || null,
              org_id: null,
              team_id: null,
              role: "member",
            };
          } else {
            // Resolve the active tenant strictly from the verified membership set
            // (fail-closed, multi-tenant aware). No payload.tenant_id/role fallback
            // except as an authorized selection already present in the set.
            const storeProfile = profileFromMembershipRows(rows, payload.tenant_id);
            profile = {
              tenant_id: storeProfile.tenant_id,
              requested_tenant_id: (typeof payload.tenant_id === "string" && payload.tenant_id) || null,
              org_id: null,
              team_id: null,
              role: storeProfile.role || "member",
              needsTenantSelection: storeProfile.needsTenantSelection,
            };
          }
        } catch (err) {
          // Membership lookup failed (DB error / unavailable): fail closed. Never
          // continue as a successful session on an unresolved membership.
          console.error("[gateway] legacy JWT membership lookup failed (denying):", err);
          return new Response(
            JSON.stringify({ error: "membership_lookup_unavailable", code: "MEMBERSHIP_LOOKUP_UNAVAILABLE", retryable: true }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": corsOrigin,
              },
            }
          );
        }
      }
    } else {
      // 3. No token present
      return new Response(
        JSON.stringify({
          error:
            "Unauthorized: Missing JWT. All requests require Cf-Access-Jwt-Assertion or Authorization header.",
        }),
        {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    const profileTenantId = profile?.tenant_id || null;
    const profileOrgId = profile?.org_id || null;
    const profileTeamId = profile?.team_id || null;

    if (!user?.id) {
      return new Response(JSON.stringify({ error: "Unauthorized", code: "PRINCIPAL_REQUIRED" }), {
        status: 401,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": corsOrigin },
      });
    }

    const headerUserId = request.headers.get("x-user-id");
    if (headerUserId && headerUserId !== user.id) {
      return new Response(
        JSON.stringify({ error: "Principal mismatch", code: "PRINCIPAL_MISMATCH" }),
        {
          status: 403,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    // Validate tenant isolation
    if (headerTenantId && profileTenantId && headerTenantId !== profileTenantId) {
      return new Response(JSON.stringify({ error: "Tenant mismatch", code: "TENANT_MISMATCH" }), {
        status: 403,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": corsOrigin },
      });
    }

    if (url.pathname === "/api/v1/onboarding/schema") {
      const db = env.DB;
      return handleOnboardingSchema(
        request,
        { tenantId: profileTenantId, actorId: user.id },
        {
          schemaAi: env.SCHEMA_AI,
          internalToken: env.SCHEMA_AI_INTERNAL_TOKEN,
          resolveWorkspaceId: async (tenantId) => {
            if (!db) throw new Error("workspace_store_unavailable");
            return ensurePrimaryWorkspace(db, tenantId, new Date().toISOString());
          },
        },
        corsOrigin
      );
    }

    if (url.pathname === "/api/v1/onboarding/activation") {
      const db = env.DB;
      return handleOnboardingActivation(
        request,
        { tenantId: profileTenantId, actorId: user.id, membershipRole: profile?.role ?? null },
        {
          db,
          resolveWorkspaceId: async (tenantId) => {
            if (!db) throw new Error("workspace_store_unavailable");
            return ensurePrimaryWorkspace(db, tenantId, new Date().toISOString());
          },
          loadWorkRole: async (tenantId, actorId) => {
            if (!db) return null;
            const row = await db
              .prepare(
                `SELECT metadata FROM tenant_users
                  WHERE tenant_id = ? AND ${SQL_PRINCIPAL_MATCH} AND status = 'active'
                  LIMIT 1`
              )
              .bind(tenantId, actorId, actorId)
              .first<{ metadata: string | null }>();
            return workProfileFromMetadata(row?.metadata ?? null)?.role ?? null;
          },
        },
        corsOrigin
      );
    }

    if (
      url.pathname === ACTIVATION_SOURCES_PATH ||
      url.pathname === "/api/v1/activation/runs" ||
      url.pathname.startsWith("/api/v1/activation/runs/")
    ) {
      const db = env.DB;
      return handleActivationRunRequest(
        request,
        { tenantId: profileTenantId, actorId: user.id, membershipRole: profile?.role ?? null },
        {
          db,
          resolveWorkspaceId: async (tenantId) => {
            if (!db) throw new Error("workspace_store_unavailable");
            const workspaceId = profileTeamId || profileOrgId || await findTenantPrimaryWorkspaceId(db, tenantId);
            if (!workspaceId) throw new Error("workspace_unavailable");
            return workspaceId;
          },
          ...activationConnectionPorts(env.MARKETPLACE_INSTALLATION),
          loadWorkRole: async (tenantId, actorId) => {
            if (!db) return null;
            const row = await db
              .prepare(
                `SELECT metadata FROM tenant_users
                  WHERE tenant_id = ? AND ${SQL_PRINCIPAL_MATCH} AND status = 'active'
                  LIMIT 1`
              )
              .bind(tenantId, actorId, actorId)
              .first<{ metadata: string | null }>();
            return workProfileFromMetadata(row?.metadata ?? null)?.role ?? null;
          },
          // Discovery reads the connections this tenant already holds. It never
          // assumes host-private access and never invents a source.
          discoverSources: async (tenantId, actorId) => {
            const evidence = await resolveConnectedEcosystemEvidence(
              { DB: db, MCP_POOL: env.MCP_POOL },
              { tenantId, userId: actorId }
            );
            // Every integration here comes from the tenant's own registry, so
            // it is authorized for this tenant. Health is reported, not
            // assumed: `active` means a capability is activated, `connected`
            // means the provider is linked but none is activated yet.
            return evidence.integrations.map((integration) => ({
              id: integration.provider,
              name: integration.provider,
              kind: "provider",
              via: "connected_ecosystem",
              authorization: "authorized" as const,
              health: integration.health,
              capabilityIds: [...integration.activatedCapabilityIds],
            }));
          },
          readHydrationCoverage: async (input) => readActivationHydrationCoverage(
            env.PIPELINE, await resolveSecretString(env.SERVICE_SECRET), input,
          ),
          readPersistedActivation: async (tenantId, workspaceId) => {
            if (!db) return null;
            const row = await db
              .prepare(
                `SELECT version, content_hash FROM workspace_activations
                  WHERE tenant_id = ? AND workspace_id = ?
                  ORDER BY version DESC LIMIT 1`
              )
              .bind(tenantId, workspaceId)
              .first<{ version: number; content_hash: string }>();
            return row ? { version: row.version, contentHash: row.content_hash } : null;
          },
          invalidateProjections: async ({ tenantId, workspaceId, configSha }) => {
            const result = await hopContextInvalidation(
              env,
              {
                tenantId,
                principalId: user.id,
                sessionId: user.id,
                workspaceId,
                roles: profile?.role ? [profile.role] : [],
                permissions: ["context:read"],
              },
              { tenantId, cause: "config", workspaceId, configSha }
            );
            if ("skipped" in result) return { ok: false as const, reason: result.skipped };
            return { ok: true as const, keys: result.keys };
          },
        },
        corsOrigin
      );
    }

    if (url.pathname === "/api/v1/onboarding/workspace" && request.method === "POST") {
      if (!user?.id) {
        return new Response(JSON.stringify({ error: "authentication_required" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      if (profileTenantId) {
        if (!env.DB) {
          return Response.json({ error: "workspace_store_unavailable", retryable: true }, {
            status: 503,
            headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
          });
        }
        let existingWorkspaceId: string;
        try {
          existingWorkspaceId = await ensurePrimaryWorkspace(env.DB, profileTenantId, new Date().toISOString());
          await ensureBaseWorkbench(env.DB, profileTenantId, existingWorkspaceId);
        } catch {
          return Response.json({ error: "workspace_provisioning_failed", retryable: true }, {
            status: 503,
            headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
          });
        }
        // Backfill: tenants onboarded before canonical registration existed.
        const canonicalTenant = await scheduleCanonicalTenantRegistration(
          env.DB, env.HYPERDRIVE, profileTenantId, env.CANONICAL_REGISTRATION_TARGET,
          typeof ctx?.waitUntil === "function" ? (work) => ctx.waitUntil(work) : undefined
        );
        return new Response(
          JSON.stringify({
            tenant_id: profileTenantId,
            workspace_id: existingWorkspaceId,
            created: false,
            role: profile?.role ?? "member",
            canonical_tenant: canonicalTenant,
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          }
        );
      }
      if (!env.DB) {
        return new Response(JSON.stringify({ error: "workspace_store_unavailable" }), {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      let workspace: Awaited<ReturnType<typeof provisionExternalWorkspace>>;
      try {
        workspace = await provisionExternalWorkspace(env.DB, {
          userId: user.id,
          email: user.email || "",
        });
      } catch (err) {
        console.error("[onboarding] workspace provisioning failed:", err);
        return new Response(
          JSON.stringify({ error: "workspace_provisioning_failed", retryable: false }),
          {
            status: 409,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          }
        );
      }
      const baseWorkbench = await ensureBaseWorkbench(
        env.DB,
        workspace.tenantId,
        workspace.workspaceId
      );
      const canonicalTenant = await scheduleCanonicalTenantRegistration(
        env.DB, env.HYPERDRIVE, workspace.tenantId, env.CANONICAL_REGISTRATION_TARGET,
        typeof ctx?.waitUntil === "function" ? (work) => ctx.waitUntil(work) : undefined
      );
      return new Response(
        JSON.stringify({
          tenant_id: workspace.tenantId,
          workspace_id: workspace.workspaceId,
          created: workspace.created,
          role: workspace.role,
          canonical_tenant: canonicalTenant,
          base_workbench_provisioned: baseWorkbench.provisioned,
          workbench_state: workspace.created ? "new_workspace" : undefined,
        }),
        {
          status: workspace.created ? 201 : 200,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    const tenantId = profileTenantId;
    const needsTenantSelection = Boolean(
      (profile as { needsTenantSelection?: boolean } | null)?.needsTenantSelection
    );

    // Workspace scope: verified profile team/org, else the tenant's primary
    // workspaces row. Same rule for every tenant.
    let resolvedWorkspaceId: string | null | undefined;
    const resolveWorkspaceScope = async (): Promise<string | null> => {
      if (resolvedWorkspaceId !== undefined) return resolvedWorkspaceId;
      resolvedWorkspaceId = profileTeamId || profileOrgId || null;
      if (!resolvedWorkspaceId && tenantId && env.DB) {
        resolvedWorkspaceId = await findTenantPrimaryWorkspaceId(env.DB, tenantId);
      }
      return resolvedWorkspaceId;
    };
    const workspaceUnresolvedResponse = () =>
      new Response(
        JSON.stringify({
          error: "Workspace scope could not be resolved",
          code: "WORKSPACE_UNRESOLVED",
        }),
        {
          status: 409,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": corsOrigin,
            "Access-Control-Allow-Credentials": "true",
            Vary: "Origin",
          },
        }
      );

    // Universal entry decision (onboard | resume). Answered before the
    // no-tenant rejection: having no membership is a valid state.
    if (url.pathname === "/api/v1/entry" && request.method === "GET") {
      if (!user?.id) {
        return new Response(JSON.stringify({ error: "authentication_required" }), {
          status: 401,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      const entryTenantId = tenantId || (profile as { requested_tenant_id?: string | null })?.requested_tenant_id || null;
      const entryError = (error: string, status: number) => Response.json({ error }, {
        status,
        headers: {
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": corsOrigin,
          "Access-Control-Allow-Credentials": "true",
          Vary: "Origin",
        },
      });
      let entryMembership: { role: string; metadata?: string } | null = null;
      if (entryTenantId) {
        if (!env.DB) return entryError("workspace_store_unavailable", 503);
        try {
          entryMembership = await env.DB.prepare(`SELECT role, metadata FROM tenant_users WHERE ${SQL_VERIFIED_TENANT_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`)
            .bind(entryTenantId, user.id, user.id).first<{ role: string; metadata?: string }>();
        } catch { return entryError("workspace_store_unavailable", 503); }
        if (!entryMembership) return entryError("membership_required", 403);
      }
      if (entryTenantId && resolvedHostAdapter == null) {
        await scheduleCanonicalTenantRegistration(
          env.DB, env.HYPERDRIVE, entryTenantId, env.CANONICAL_REGISTRATION_TARGET,
          typeof ctx?.waitUntil === "function" ? (work) => ctx.waitUntil(work) : undefined
        );
      }
      const entry = await buildEntryDecision(
        env.DB,
        {
          principalId: user.id,
          email: user.email || "",
          identityKind: resolvedHostAdapter ? "host" : "human",
          hostAdapter: resolvedHostAdapter ?? null,
          activeTenantId: entryTenantId,
          activeWorkspaceId: entryTenantId ? await resolveWorkspaceScope() : null,
          role: entryMembership?.role ?? null,
          membershipMetadata: entryMembership?.metadata ?? null,
          // A subdomain/header/param only *requests* a projection (product topology).
          requestedDomain: requestedDomainFromRequest(request),
          internalCompany: isInternalCompanyTenant(env, entryTenantId),
        },
        async (activeTenant) => {
          const evidence = await getActivatedWorkbenchRuntimeEvidence(env.DB, activeTenant);
          return {
            activated: Boolean(evidence.manifest),
            manifest_version:
              (evidence.manifest as { manifestVersion?: string } | null)?.manifestVersion ?? null,
          };
        }
      );
      return new Response(JSON.stringify(entry), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": corsOrigin,
          "Access-Control-Allow-Credentials": "true",
          Vary: "Origin",
        },
      });
    }

    if (!tenantId) {
      if (!profile || (profile as any).role === undefined) {
        return new Response(
          JSON.stringify({ error: "Profile not yet provisioned", retryable: true }),
          {
            status: 503,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "2",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          }
        );
      }
      return new Response(
        JSON.stringify({
          error: needsTenantSelection ? "Tenant selection required" : "No tenant context",
          code: needsTenantSelection ? "TENANT_SELECTION_REQUIRED" : "TENANT_REQUIRED",
        }),
        {
          status: 403,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    // KV allows only one write per key per second. Concurrent Console reads
    // must use the native throttle, not a KV read/modify/write counter.
    try {
      if (!env.TENANT_RATE_LIMITER) throw new Error("Authenticated traffic throttle unavailable");
      const result = await env.TENANT_RATE_LIMITER.limit({
        key: JSON.stringify([tenantId, user.id]),
      });
      if (typeof result.success !== "boolean") throw new Error("Invalid throttle response");
      if (!result.success) {
        return new Response(JSON.stringify({ error: "Rate limited" }), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
            "Retry-After": "60",
          },
        });
      }
    } catch {
      console.error("Tenant rate limiting check failed (denying for safety)");
      return new Response(JSON.stringify({ error: "Service temporarily unavailable" }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": corsOrigin,
        },
      });
    }

    // Enrich request with auth context and forward. Conditional identity
    // headers are deleted first so a caller-supplied value can never pass
    // through when the verified profile lacks that claim — downstream
    // services treat these headers as trusted assertions.
    const enrichedHeaders = stripClientTrustHeaders(new Headers(request.headers));
    enrichedHeaders.set("x-tenant-id", tenantId);
    enrichedHeaders.set("x-user-id", user.id);
    enrichedHeaders.set("x-user-role", profile?.role || "member");
    // Navigation/operate authority derives only from the verified membership role.
    enrichedHeaders.set("x-actor-access", accessLevelForRole(profile?.role || "member"));
    if (profileOrgId) {
      enrichedHeaders.set("x-org-id", profileOrgId);
    }
    if (profileTeamId) {
      enrichedHeaders.set("x-team-id", profileTeamId);
    }
    if (user.email) {
      enrichedHeaders.set("x-user-email", user.email);
    }
    if (resolvedHostAdapter) {
      enrichedHeaders.set("x-host-adapter", resolvedHostAdapter);
    }
    // Workspace scope is server-resolved (same rule as /workbench/actor). A
    // caller-supplied x-workspace-id is only a signal that scope is needed.
    const knowledgeRoute = ROUTES.find(([prefix]) => url.pathname.startsWith(prefix))?.[1] === "KNOWLEDGE";
    // Discovery is per-workspace: its envelope must echo the same verified id
    // the Console session and /workbench/actor resolve, so the Console's
    // mismatch check passes for real workspaces instead of only for a
    // tenant-derived `wsp_<tenant>` value.
    const discoveryRoute = url.pathname === "/api/v1/workspace/discovery";
    if (request.headers.has("x-workspace-id") || profileTeamId || profileOrgId || knowledgeRoute || discoveryRoute) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const expectedWorkspace = request.headers.get("x-expected-workspace-id");
      if (knowledgeRoute && expectedWorkspace !== null && expectedWorkspace !== workspaceId) {
        return withAllowlistedCors(Response.json({ error: "workspace_changed" }, {
          status: 409,
          headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      enrichedHeaders.set("x-workspace-id", workspaceId);
    }

    // Only the retained Twin owner may serve product requests. Legacy runtime
    // aliases (including user-prefixed chat) cannot bypass domain evidence checks.
    let decodedTwinPath = path;
    try { decodedTwinPath = decodeURIComponent(path); } catch { /* malformed paths stay unmatched */ }
    if (/^\/api\/v1\/cognitive\/twin(?:\/|$)/.test(decodedTwinPath) &&
        !/^\/api\/v1\/cognitive\/twin\/(?:ask|assign|signals|chat|plans\/tpl_[a-f0-9]{64})$/.test(path)) {
      return withAllowlistedCors(Response.json({ error: "legacy_twin_retired" }, {
        status: 410, headers: { "cache-control": "private, no-store" },
      }), request, allowedOrigins);
    }

    if (isDomainAccessControlledPath(path)) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const denial = await enforceDomainAccess(request, env.DB, { tenantId, workspaceId, actorId: user.id });
      if (denial) return withAllowlistedCors(denial, request, allowedOrigins);
    }

    // Construct a forwarded body only for a route that consumes it. Building
    // limitStream eagerly locks the incoming body before local owner adapters
    // can validate their commands (keys, domain roles, grants and governance).
    let forwardedRequest: Request | undefined;
    const forwardRequest = (): Request =>
      forwardedRequest ??= createForwardRequest(request.url, request, enrichedHeaders);


    // Execution authority is resolved here from the validated session and live
    // profile. Browser-authored onboarding values never grant authority.
    if (url.pathname === "/api/v1/workbench/actor" && request.method === "GET") {
      if ((profile?.role || "").toLowerCase() === "host") {
        return new Response(JSON.stringify({ error: "human_session_required" }), {
          status: 403,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        });
      }
      const actorWorkspaceId = await resolveWorkspaceScope();
      if (!actorWorkspaceId) return workspaceUnresolvedResponse();
      return new Response(
        JSON.stringify({
          actor_id: user.id,
          actor_type: "human",
          tenant_id: tenantId,
          workspace_id: actorWorkspaceId,
          roles: [profile?.role || "member"],
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": corsOrigin,
          },
        }
      );
    }

    // Cross-application handoff: issue a reference for a destination, or redeem one.
    // The credential digest is derived from the credential this request carried;
    // nothing in the body can supply or override it.
    if (
      (url.pathname === "/api/v1/auth/handoff/issue" ||
        url.pathname === "/api/v1/auth/handoff/redeem") &&
      request.method === "POST"
    ) {
      const handoffHeaders = {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": corsOrigin,
      };
      const fail = (error: string, status: number) =>
        new Response(JSON.stringify({ error }), { status, headers: handoffHeaders });
      if (!env.DB) return fail("handoff_store_unavailable", 503);
      if (!tenantId) return fail("tenant_required", 409);
      if ((profile?.role || "").toLowerCase() === "host") return fail("human_session_required", 403);
      const handoffCredential = await deriveHandoffCredential(request);
      if (!handoffCredential) return fail("handoff_credential_required", 400);
      const handoffWorkspaceId = await resolveWorkspaceScope();
      if (!handoffWorkspaceId) return workspaceUnresolvedResponse();
      const handoffActor = {
        actorId: user.id,
        tenantId,
        workspaceId: handoffWorkspaceId,
        role: profile?.role || "member",
      };
      const handoffDeps = {
        store: d1HandoffStore(env.DB),
        allowedAudiences: handoffAudiences(env as { ENVIRONMENT?: string; HANDOFF_AUDIENCES?: string }),
        // The Gateway has already verified this request; redeem re-checks that the
        // actor still holds a usable membership rather than trusting the reference.
        verifyActor: async () => handoffActor,
      };
      // The handlers' own replies carry no CORS headers; an allowlisted frontend calling across origins must be able
      // to read them (issuance returns the reference, and redemption consumes it before the reply is read).
      const handoffResponse = url.pathname.endsWith("/issue")
        ? await handleHandoffIssue(request, handoffActor, handoffCredential, handoffDeps)
        : await handleHandoffRedeem(request, handoffCredential, handoffDeps);
      return withAllowlistedCors(handoffResponse, request, allowedOrigins);
    }

    if (path === "/api/v1/connectors/catalog" && request.method === "GET" && url.searchParams.get("view") === "marketplace") {
      const catalogResponse = await getConnectorCatalog(env as Env & { DB: D1Database }, undefined, {
        marketplace: true,
        managedProviders: { environment: env.MANAGED_CONNECTION_ENVIRONMENT, connector: env.CONNECTOR,
          secret: await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET).catch(() => "") },
      });
      return withAllowlistedCors(catalogResponse, request, allowedOrigins);
    }

    if (url.pathname === CONNECTION_REGISTRY_PATH) {
      if (!verifiedProductUserId || verifiedProductUserId !== user.id) {
        return withAllowlistedCors(Response.json({ error: "product_session_required" }, {
          status: 401, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      if ((profile?.role || "").toLowerCase() === "host") {
        return withAllowlistedCors(Response.json({ error: "human_session_required" }, { status: 403 }), request, allowedOrigins);
      }
      const registryWorkspaceId = await resolveWorkspaceScope();
      if (!registryWorkspaceId) return workspaceUnresolvedResponse();
      const expectedRegistryWorkspaceId = request.headers.get("x-expected-workspace-id");
      if (expectedRegistryWorkspaceId !== null && expectedRegistryWorkspaceId !== registryWorkspaceId) {
        return withAllowlistedCors(Response.json({ error: "integration_workspace_changed" }, {
          status: 409, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      return withAllowlistedCors(await routeConnectionRegistry(forwardRequest(), env.DB, {
        tenantId, workspaceId: registryWorkspaceId, actorId: user.id,
      }), request, allowedOrigins);
    }

    if (isOrganizationInstallationPath(url.pathname)) {
      if (!verifiedProductUserId || verifiedProductUserId !== user.id) {
        return withAllowlistedCors(Response.json({ error: "product_session_required" }, {
          status: 401, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      if ((profile?.role || "").toLowerCase() === "host") {
        return withAllowlistedCors(Response.json({ error: "human_session_required" }, { status: 403 }), request, allowedOrigins);
      }
      const installationWorkspaceId = await resolveWorkspaceScope();
      if (!installationWorkspaceId) return workspaceUnresolvedResponse();
      const expectedWorkspaceId = request.headers.get("x-expected-workspace-id");
      if (expectedWorkspaceId !== null && expectedWorkspaceId !== installationWorkspaceId) {
        return withAllowlistedCors(Response.json({ error: "integration_workspace_changed" }, {
          status: 409, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      return withAllowlistedCors(await routeOrganizationInstallations(forwardRequest(), env.DB, {
        actorType: "human", actorId: user.id, tenantId, workspaceId: installationWorkspaceId,
        role: profile?.role || "member",
      }, organizationInstallationConfig(env)), request, allowedOrigins);
    }

    if (isManagedConnectionIntentPath(url.pathname)) {
      if (!verifiedProductUserId || verifiedProductUserId !== user.id) {
        return withAllowlistedCors(Response.json({ error: "product_session_required" }, {
          status: 401, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      if ((profile?.role || "").toLowerCase() === "host") {
        return withAllowlistedCors(Response.json({ error: "human_session_required" }, { status: 403 }), request, allowedOrigins);
      }
      const managedWorkspaceId = await resolveWorkspaceScope();
      if (!managedWorkspaceId) return workspaceUnresolvedResponse();
      const expectedWorkspaceId = request.headers.get("x-expected-workspace-id");
      if (expectedWorkspaceId !== null && expectedWorkspaceId !== managedWorkspaceId) {
        return withAllowlistedCors(Response.json({ error: "integration_workspace_changed" }, {
          status: 409, headers: { "cache-control": "private, no-store" },
        }), request, allowedOrigins);
      }
      if (url.pathname === COMPOSIO_PROVIDER_PATH || url.pathname.startsWith(`${COMPOSIO_PROVIDER_PATH}/`)) {
        // Per-user Composio connections (ADR-2026-11-15-01): same intent table, authority and lease.
        return withAllowlistedCors(await routeManagedProviders(forwardRequest(), env.DB, {
          actorType: "human", actorId: user.id, tenantId, workspaceId: managedWorkspaceId,
        }, { environment: env.MANAGED_CONNECTION_ENVIRONMENT, connector: env.CONNECTOR,
          secret: await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET).catch(() => "") }, "composio"), request, allowedOrigins);
      }
      if (url.pathname === MANAGED_PROVIDER_PATH || url.pathname.startsWith(`${MANAGED_PROVIDER_PATH}/`)) {
        return withAllowlistedCors(await routeManagedProviders(forwardRequest(), env.DB, {
          actorType: "human", actorId: user.id, tenantId, workspaceId: managedWorkspaceId,
        }, { environment: env.MANAGED_CONNECTION_ENVIRONMENT, connector: env.CONNECTOR,
          secret: await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET).catch(() => "") }), request, allowedOrigins);
      }
      if (url.pathname === HUBSPOT_ADOPTION_PATH) {
        const serviceSecret = await resolveSecretString(env.SERVICE_SECRET).catch(() => "");
        return withAllowlistedCors(await routeHubSpotAdoption(forwardRequest(), env, {
          tenantId, workspaceId: managedWorkspaceId, actorId: user.id,
        }, profile?.role || "member", serviceSecret), request, allowedOrigins);
      }
      if (url.pathname === PERSONAL_HUBSPOT_GRANTS || url.pathname.startsWith(`${PERSONAL_HUBSPOT_GRANTS}/`)) {
        const serviceSecret = await resolveSecretString(env.SERVICE_SECRET).catch(() => "");
        return withAllowlistedCors(await routePersonalHubSpotCompany(forwardRequest(), env, {
          tenantId, workspaceId: managedWorkspaceId, actorId: user.id,
        }, profile?.role || "member", serviceSecret), request, allowedOrigins);
      }
      return withAllowlistedCors(await routeManagedConnectionIntents(forwardRequest(), env.DB, {
        actorType: "human",
        actorId: user.id,
        tenantId,
        workspaceId: managedWorkspaceId,
      }, {
        personalHubSpot: {
          environment: env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT,
          connector: env.CONNECTOR,
          gatewaySecret: env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT
            ? await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET).catch(() => "")
            : undefined,
        },
      }), request, allowedOrigins);
    }

    if (path === "/api/v1/access/domain-roles" || path.startsWith("/api/v1/access/domain-roles/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      return withAllowlistedCors(await handleDomainRolesGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { tenants: env.TENANTS, assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") }), request, allowedOrigins);
    }

    if (path === "/api/v1/keys" || path.startsWith("/api/v1/keys/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      return withAllowlistedCors(await handleApiKeysGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { tenants: env.TENANTS, assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") }), request, allowedOrigins);
    }

    if (path === "/api/v1/control-registries" || path.startsWith("/api/v1/control-registries/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      return withAllowlistedCors(await handleRegistryConsoleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, {
        tenants: env.TENANTS, integrationManagement: env.INTEGRATION_MANAGEMENT_MCP,
        assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => ""),
        serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => ""),
        boot: getEffectiveConfigBootState(),
      }), request, allowedOrigins);
    }

    if (path === "/api/v1/access/grants" || path.startsWith("/api/v1/access/grants/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleAccessGrantsGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { tenants: env.TENANTS, assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/pipeline-console" || path.startsWith("/api/v1/pipeline-console/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handlePipelineConsoleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { pipeline: env.PIPELINE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (
      path === "/api/v1/mcp-registry" ||
      path.startsWith("/api/v1/mcp-registry/") ||
      path === "/api/v1/mcp-pool" ||
      path.startsWith("/api/v1/mcp-pool/") ||
      path === "/api/v1/dev-mcp" ||
      path.startsWith("/api/v1/dev-mcp/")
    ) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleMcpRegistryManagement(
        request,
        {
          tenantId,
          workspaceId,
          actorId: user.id,
          membershipRole: profile?.role || "member",
          productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
          hostAdapter: resolvedHostAdapter ?? null,
        },
        env
      );
      if (result) return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (
      path === "/api/v1/registry/discover" ||
      /^\/api\/v1\/registry\/[^/]+\/invoke$/.test(path)
    ) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleUnifiedRegistryGateway(request, {
        tenantId,
        workspaceId,
        actorId: user.id,
        membershipRole: profile?.role || "member",
      });
      if (result) return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/mcp-inventory" || path.startsWith("/api/v1/mcp-inventory/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleMcpInventory(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { DB: env.DB, MCP_DISCOVERY_ALLOWED_ORIGINS: env.MCP_DISCOVERY_ALLOWED_ORIGINS,
        discovery: env.MCP_DISCOVERY, defer: task => ctx.waitUntil(task) });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/developers" || path.startsWith("/api/v1/developers/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleDeveloperConsole(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, {
        DB: env.DB,
        DEVELOPER_WEBHOOK_ENCRYPTION_KEY: await resolveSecretString(env.DEVELOPER_WEBHOOK_ENCRYPTION_KEY).catch(() => ""),
        DEVELOPER_WEBHOOK_ALLOWED_ORIGINS: env.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS,
        delivery: env.DEVELOPER_DELIVERY,
        dispatchRead: next => handler.fetch(next, env, ctx),
        defer: task => ctx.waitUntil(task),
      });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/personal-continuity" || path.startsWith("/api/v1/personal-continuity/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handlePersonalContinuityGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, {
        DB: env.DB, pipeline: env.PIPELINE, mcpConnector: env.MCP_CONNECTOR,
        serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => ""),
        gatewayConnectorSecret: await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET).catch(() => ""),
      });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (/^\/api\/v1\/cognitive\/twin\/(ask|assign|signals|plans(?:\/.*)?)$/.test(path)) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleWorkspaceTwinOperation(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { DB: env.DB, intelligence: env.INTELLIGENCE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/intelligence-console" || path.startsWith("/api/v1/intelligence-console/") || path === "/api/v1/cognitive/twin/chat") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const handler = path === "/api/v1/cognitive/twin/chat" ? handleWorkspaceTwinChat : handleIntelligenceConsoleGateway;
      const result = await handler(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { DB: env.DB, intelligence: env.INTELLIGENCE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/configuration-lifecycle" || path.startsWith("/api/v1/configuration-lifecycle/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleConfigurationLifecycleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { tenants: env.TENANTS, assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path.startsWith("/api/v1/control-console/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleControlConsoleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { tenants: env.TENANTS, assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/control-reconciliation") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleOperatorReconciliationGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { pipeline: env.PIPELINE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => ""),
        assertionSecret: await resolveSecretString(env.TENANTS_GATEWAY_ASSERTION_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/activation/personal/hubspot" || path.startsWith("/api/v1/activation/personal/hubspot/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handlePersonalActivation(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { DB: env.DB, CONNECTOR: env.CONNECTOR, PIPELINE: env.PIPELINE,
        SERVICE_SECRET: await resolveSecretString(env.SERVICE_SECRET).catch(() => ""),
        HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/continuity-console") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleContinuityConsoleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { pipeline: env.PIPELINE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/context-graph") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const serviceSecretForGraph = await resolveSecretString(env.SERVICE_SECRET).catch(() => "");
      const result = await withDomainEvidenceBoundary(env.DB, {
        tenantId, workspaceId, principalId: user.id,
      }, request, () => handleContextGraphGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { pipeline: env.PIPELINE, serviceSecret: serviceSecretForGraph }));
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/data-quality") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleDataQualityGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { pipeline: env.PIPELINE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/agent-registry") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleAgentRegistryGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { intelligence: env.INTELLIGENCE, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/runtime/status") {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleAgentRuntimeStatus(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { runtime: env.AGENT_RUNTIME });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path.startsWith("/api/v1/governance-console/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const result = await handleGovernanceConsoleGateway(request, {
        tenantId, workspaceId, actorId: user.id, membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, { govern: env.GOVERN, serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => "") });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path.startsWith("/api/v1/govern/approvals/")) {
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      const handler = /\/(workflow|decide|outcome|resume)$/.test(path) ? handleWorkspaceApprovalWorkflow : handleWorkspaceApprovalReview;
      const result = await handler(request, {
        tenantId, workspaceId, actorId: user.id,
        membershipRole: profile?.role || "member",
        productSessionVerified: Boolean(verifiedProductUserId && verifiedProductUserId === user.id),
      }, {
        govern: env.GOVERN, hermes: env.HERMES, db: env.DB, pipeline: env.PIPELINE,
        serviceSecret: await resolveSecretString(env.SERVICE_SECRET).catch(() => ""),
      });
      return withAllowlistedCors(result, request, allowedOrigins);
    }

    if (path === "/api/v1/govern/approvals") {
      const response = (body: unknown, status: number) =>
        withAllowlistedCors(Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } }),
          request, allowedOrigins);
      if (request.method !== "GET") return response({ error: "method_not_allowed" }, 405);
      if (url.search) return response({ error: "invalid_request" }, 400);
      if (!verifiedProductUserId || verifiedProductUserId !== user.id) {
        return response({ error: "product_session_required" }, 401);
      }
      const role = profile?.role?.toLowerCase();
      if (role !== "owner" && role !== "admin") return response({ error: "workspace_approval_read_forbidden" }, 403);
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      try {
        const serviceSecret = await resolveSecretString(env.SERVICE_SECRET);
        if (!env.GOVERN || !serviceSecret) return response({ error: "workspace_approval_queue_unavailable" }, 503);
        const upstream = await env.GOVERN.fetch(new Request("https://govern/v1/approvals/workspace-queue", {
          headers: {
            "x-service-secret": serviceSecret,
            "x-actor-id": user.id,
            "x-actor-type": "human",
            "x-actor-roles": role,
            "x-tenant-id": tenantId,
            "x-workspace-id": workspaceId,
          },
        }));
        if (!upstream.ok) {
          return upstream.status === 403
            ? response({ error: "workspace_approval_read_forbidden" }, 403)
            : response({ error: "workspace_approval_queue_unavailable" }, 503);
        }
        return response(await upstream.json(), 200);
      } catch {
        return response({ error: "workspace_approval_queue_unavailable" }, 503);
      }
    }

    // Continuity status (bare collection path; the continuity service only
    // serves sub-resources, so this was a forwarded 404).
    if (
      (url.pathname === "/api/v1/continuity" || url.pathname === "/api/v1/continuity/") &&
      request.method === "GET"
    ) {
      const continuityStatus = await handleContinuityStatus(env.DB, {
        tenantId,
        principalId: user.id,
      });
      const corsContinuity = new Response(continuityStatus.body, continuityStatus);
      corsContinuity.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsContinuity.headers.set("Access-Control-Allow-Credentials", "true");
      corsContinuity.headers.set("Vary", "Origin");
      return corsContinuity;
    }

    // Manual Work (no connector required): GET = My Work, POST = create.
    if (url.pathname === "/api/v1/work" || url.pathname === "/api/v1/work/") {
      const workResponse = await routeManualWorkRequest(
        forwardRequest(),
        env.DB,
        {
          tenantId,
          principalId: user.id,
          role: profile?.role || "member",
          workspaceId: await resolveWorkspaceScope(),
        },
        // Canonical write-through (Neon via Hyperdrive) after the D1 edge projection.
        (work) => persistManualWorkCanonical(env.HYPERDRIVE, work)
      );
      const corsWork = new Response(workResponse.body, workResponse);
      corsWork.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsWork.headers.set("Access-Control-Allow-Credentials", "true");
      corsWork.headers.set("Vary", "Origin");
      return corsWork;
    }

    if (url.pathname === "/api/v1/context:fetch") {
      const role = profile?.role || "member";
      const contextWorkspaceId = await resolveWorkspaceScope();
      const contextAssertionSecret =
        typeof env.CONTEXT_FETCH_ASSERTION_SECRET === "object"
          ? await env.CONTEXT_FETCH_ASSERTION_SECRET.get()
          : env.CONTEXT_FETCH_ASSERTION_SECRET;
      const contextResponse = await routeContextFetchRequest(
        forwardRequest(),
        env.CONTEXT_FETCH,
        {
          tenantId,
          principalId: user.id,
          sessionId: `one-access:${user.id}`,
          ...(contextWorkspaceId ? { workspaceId: contextWorkspaceId } : {}),
          roles: [role],
          permissions: deriveContextPermissions(role),
        },
        contextAssertionSecret,
        contextConfigPinFromEnv(env),
        env.DB
      );
      // No data is a valid state: "view not provisioned" / "nothing to assemble
      // for this selection" become 200 + explicit state. Denials stay 403.
      const contextResult = await contextEmptyStateResponse(
        contextResponse,
        async () => (await resolveWorkbenchState(env.DB, tenantId)).state
      );
      const corsResponse = new Response(contextResult.body, contextResult);
      corsResponse.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsResponse.headers.set("Access-Control-Allow-Credentials", "true");
      corsResponse.headers.set("Vary", "Origin");
      return corsResponse;
    }

    if (url.pathname === "/api/v1/context:traces") {
      const role = profile?.role || "member";
      const tracesWorkspaceId = await resolveWorkspaceScope();
      const tracesAssertionSecret =
        typeof env.CONTEXT_FETCH_ASSERTION_SECRET === "object"
          ? await env.CONTEXT_FETCH_ASSERTION_SECRET.get()
          : env.CONTEXT_FETCH_ASSERTION_SECRET;
      const tracesResponse = await routeContextTracesRequest(
        forwardRequest(),
        env.CONTEXT_FETCH,
        {
          tenantId,
          principalId: user.id,
          sessionId: `one-access:${user.id}`,
          ...(tracesWorkspaceId ? { workspaceId: tracesWorkspaceId } : {}),
          roles: [role],
          permissions: deriveContextPermissions(role),
        },
        tracesAssertionSecret
      );
      const corsTraces = new Response(tracesResponse.body, tracesResponse);
      corsTraces.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsTraces.headers.set("Access-Control-Allow-Credentials", "true");
      corsTraces.headers.set("Vary", "Origin");
      return corsTraces;
    }

    const inspectingSync = url.pathname === "/api/v1/integrations/sync-status";
    if (inspectingSync || url.pathname === "/api/v1/workspace/initial-data") {
      if (inspectingSync && (resolvedHostAdapter || !["owner", "admin"].includes(profile?.role ?? ""))) {
        return Response.json({ error: "workspace_admin_required" }, {
          status: 403,
          headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
        });
      }
      const workspaceId = await resolveWorkspaceScope();
      if (!workspaceId) return workspaceUnresolvedResponse();
      // Return visits resume a durable pending registration without delaying
      // authorized edge data on a PostgreSQL connection.
      if (!inspectingSync && !resolvedHostAdapter) await scheduleCanonicalTenantRegistration(
        env.DB, env.HYPERDRIVE, tenantId, env.CANONICAL_REGISTRATION_TARGET,
        typeof ctx?.waitUntil === "function" ? (work) => ctx.waitUntil(work) : undefined
      );
      const response = await routeInitialData(
        forwardRequest(),
        env,
        { tenantId, workspaceId, userId: user.id },
        inspectingSync ? "inspect" : "onboarding"
      );
      const corsResponse = new Response(response.body, response);
      corsResponse.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsResponse.headers.set("Access-Control-Allow-Credentials", "true");
      corsResponse.headers.set("Vary", "Origin");
      return corsResponse;
    }

    // ─── Integration routes (Nango-backed, D1-direct) ────────────────────
    if (url.pathname.startsWith("/api/v1/integrations")) {
      buildSessionContext({
        principal: null,
        hostAdapter: resolvedHostAdapter,
        effectiveConfig: getEffectiveConfigBootState() ?? {
          status: "unconfigured",
          authority: "legacy",
        },
      });
      const intResp = await routeIntegrationRequest(forwardRequest(), env, {
        userId: user.id,
        tenantId,
        role: profile?.role || "member",
        permissions: [],
        hostAdapter: resolvedHostAdapter,
      });
      const corsInt = new Response(intResp.body, intResp);
      corsInt.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsInt.headers.set("Access-Control-Allow-Credentials", "true");
      corsInt.headers.set("Vary", "Origin");
      return corsInt;
    }

    // ─── Intercept Nango Connect session token requests from onboarding connectors step ───
    if (
      url.pathname === "/api/v1/workspace/connectors/nango-session" &&
      request.method === "POST"
    ) {
      try {
        const expectedWorkspaceId = request.headers.get("x-expected-workspace-id");
        if (expectedWorkspaceId !== null) {
          const workspaceId = await resolveWorkspaceScope();
          if (!workspaceId) return workspaceUnresolvedResponse();
          if (expectedWorkspaceId !== workspaceId) {
            return withAllowlistedCors(Response.json({ error: "integration_workspace_changed" }, {
              status: 409, headers: { "cache-control": "private, no-store" },
            }), request, allowedOrigins);
          }
        }
        const body: unknown = await forwardRequest().clone().json();
        const record = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
        const connectorId = record.connector_id || record.integration_id;
        if (typeof connectorId !== "string" || !connectorId) {
          return new Response(JSON.stringify({ error: "Missing connector_id" }), {
            status: 400,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
            },
          });
        }

        const rewrittenUrl = new URL(request.url);
        rewrittenUrl.pathname = "/internal/nango/session";

        const internalHeaders = new Headers(enrichedHeaders);
        internalHeaders.set("Content-Type", "application/json");
        {
          const gwAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
          if (gwAuth) {
            internalHeaders.set("cf-worker", "spineworkspace-gateway");
            internalHeaders.set("x-iw-gateway-auth", gwAuth);
          }
        }

        const rewrittenRequest = new Request(rewrittenUrl.toString(), {
          method: "POST",
          headers: internalHeaders,
          body: JSON.stringify({ integration_id: connectorId }),
          ...({ duplex: "half" } as object),
        });

        const response = await env.CONNECTOR.fetch(rewrittenRequest);
        const corsResp = new Response(response.body, response);
        corsResp.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsResp.headers.set("Access-Control-Allow-Credentials", "true");
        corsResp.headers.set("Vary", "Origin");
        return corsResp;
      } catch (err: any) {
        return internalErrorResponse("gateway.connectors.nango-session", err, request, {
          headers: { "Access-Control-Allow-Origin": corsOrigin },
        });
      }
    }

    // ─── Intercept Nango Connect disconnect requests from onboarding / dashboard ───
    const workspaceDisconnectMatch = url.pathname.match(
      /^\/api\/v1\/workspace\/connectors\/([^/]+)\/disconnect$/
    );
    if (workspaceDisconnectMatch && request.method === "POST") {
      try {
        const connectorId = workspaceDisconnectMatch[1];

        const rewrittenUrl = new URL(request.url);
        rewrittenUrl.pathname = "/internal/nango/disconnect";

        const internalHeaders = new Headers(enrichedHeaders);
        internalHeaders.set("Content-Type", "application/json");
        {
          const gwAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
          if (gwAuth) {
            internalHeaders.set("cf-worker", "spineworkspace-gateway");
            internalHeaders.set("x-iw-gateway-auth", gwAuth);
          }
        }

        const rewrittenRequest = new Request(rewrittenUrl.toString(), {
          method: "POST",
          headers: internalHeaders,
          body: JSON.stringify({ integration_id: connectorId }),
          ...({ duplex: "half" } as object),
        });

        const response = await env.CONNECTOR.fetch(rewrittenRequest);
        const corsResp = new Response(response.body, response);
        corsResp.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsResp.headers.set("Access-Control-Allow-Credentials", "true");
        corsResp.headers.set("Vary", "Origin");
        return corsResp;
      } catch (err: any) {
        return internalErrorResponse("gateway.connectors.disconnect", err, request, {
          headers: { "Access-Control-Allow-Origin": corsOrigin },
        });
      }
    }

    // ─── Workbench Capability Fabric ─────────────────────────────────────
    // Product actions are resolved from a server-owned manifest using the
    // verified tenant/user above. The browser never supplies a provider,
    // connection id, remote endpoint, or execution action.
    if (
      url.pathname.startsWith("/api/v1/workbench/capabilities") ||
      url.pathname.startsWith("/api/v1/workbench/capability-plans") ||
      url.pathname.startsWith("/api/v1/workbench/action-audit") ||
      url.pathname === "/api/v1/workbench/diagnostics/governed-live-proof"
    ) {
      const capabilityWorkspaceId = await resolveWorkspaceScope();
      if (!capabilityWorkspaceId) return workspaceUnresolvedResponse();
      const capabilityResponse = await routeWorkbenchCapabilityRequest(forwardRequest(), env, {
        tenantId,
        userId: user.id,
        role: profile?.role || "member",
        workspaceId: capabilityWorkspaceId,
      });
      if (capabilityResponse) {
        const corsCapability = new Response(capabilityResponse.body, capabilityResponse);
        corsCapability.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsCapability.headers.set("Access-Control-Allow-Credentials", "true");
        corsCapability.headers.set("Vary", "Origin");
        return corsCapability;
      }
    }

    if (url.pathname.startsWith("/api/v1/workbench/template-instances")) {
      const templateWorkspaceId = await resolveWorkspaceScope();
      if (!templateWorkspaceId) return workspaceUnresolvedResponse();
      const templateResponse = await routeTemplateInstanceRequest(forwardRequest(), env, {
        tenantId,
        workspaceId: templateWorkspaceId,
        userId: user.id,
        role: profile?.role || "member",
        policySnapshotId: "membership-v1",
      });
      if (templateResponse) {
        const corsTemplate = new Response(templateResponse.body, templateResponse);
        corsTemplate.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsTemplate.headers.set("Access-Control-Allow-Credentials", "true");
        corsTemplate.headers.set("Vary", "Origin");
        return corsTemplate;
      }
    }

    // ─── Connected Ecosystem evidence ───────────��────────────────────────
    // This is a read-only projection of the tenant's activated runtime routes.
    // It intentionally cannot discover providers or expose connection details.
    if (url.pathname === "/api/v1/workbench/connected-ecosystem") {
      const ecosystemResponse = await routeConnectedEcosystemRequest(forwardRequest(), env, {
        tenantId,
        userId: user.id,
      });
      if (ecosystemResponse) {
        const corsEcosystem = new Response(ecosystemResponse.body, ecosystemResponse);
        corsEcosystem.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsEcosystem.headers.set("Access-Control-Allow-Credentials", "true");
        corsEcosystem.headers.set("Vary", "Origin");
        return corsEcosystem;
      }
    }

    if (url.pathname === "/api/v1/workbench/mcp-pool") {
      const mcpPoolResponse = await routeWorkbenchMcpPoolRequest(forwardRequest(), env, {
        tenantId,
        organizationId: profileOrgId ?? tenantId,
        clientId: "spinenetworkMCP",
      });
      if (mcpPoolResponse) {
        const corsMcp = new Response(mcpPoolResponse.body, mcpPoolResponse);
        corsMcp.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsMcp.headers.set("Access-Control-Allow-Credentials", "true");
        corsMcp.headers.set("Vary", "Origin");
        return corsMcp;
      }
    }

    // Access boundary for Workbench events. This stream does not read Spine
    // tables and does not author projection.updated. The Projection Engine
    // names affected projections after a canonical promotion; only that
    // notice may ask a view to re-read the Projection Service.
    if (url.pathname === "/api/v1/workbench/events/stream" && request.method === "GET") {
      const encoder = new TextEncoder();
      let closed = false;
      let interval: ReturnType<typeof setInterval> | undefined;
      const stop = () => {
        if (closed) return;
        closed = true;
        if (interval !== undefined) clearInterval(interval);
      };
      const stream = new ReadableStream({
        start(controller) {
          const connectedAt = new Date().toISOString();
          const enqueue = (frame: string) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(frame));
            } catch {
              stop();
            }
          };
          enqueue(workbenchProjectionInitFrame(tenantId, connectedAt));

          interval = setInterval(() => {
            enqueue(`event: ping\ndata: {"ts":${Date.now()}}\n\n`);
          }, 15000);

          request.signal?.addEventListener("abort", () => {
            stop();
            try {
              controller.close();
            } catch {}
          });
        },
        cancel() {
          stop();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "Access-Control-Allow-Origin": corsOrigin,
          "Access-Control-Allow-Credentials": "true",
          "Vary": "Origin",
        },
      });
    }

    // ─── Host Execution — governed action dispatch to a host plane ────────
    // Managed connections are connectivity evidence; execution resolves a
    // Host Execution Route (managed connection + authorized host executor +
    // host-supported capability + policy) into a handoff package the host
    // pulls, claims, executes, and reports outcomes against.
    //
    // Host tool-call facade: hosts (access-key principals, role "host") call
    // governed connector tools through this ingress. The enriched request
    // already carries the resolved host identity; the connector trusts it
    // only via the private Gateway assertion. Public MCP stays OAuth-only.
    const isSpineNetworkTool = url.pathname.startsWith("/api/v1/spine-network/tools/") && request.method === "POST";
    const isHandoffToolCall = url.pathname === "/api/v1/handoff/tools/call" && request.method === "POST";
    if (isHandoffToolCall || isSpineNetworkTool) {
      const toolBody = (await forwardRequest()
        .clone()
        .json()
        .catch(() => null)) as { name?: string; arguments?: Record<string, unknown> } | null;
      const toolName = isSpineNetworkTool
        ? decodeURIComponent(url.pathname.slice("/api/v1/spine-network/tools/".length))
        : toolBody?.name;
      if (!toolName || typeof toolName !== "string") {
        return new Response(JSON.stringify({ error: "tools/call requires {name, arguments} or /tools/:toolName" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (!env.MCP_CONNECTOR) {
        return new Response(JSON.stringify({ error: "MCP connector service unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      // Forward to the MCP connector's root JSON-RPC endpoint over the
      // trusted service-binding channel. Headers are rebuilt explicitly —
      // never inherited from the incoming request stream.
      const toolWorkspaceId = await resolveWorkspaceScope();
      if (!toolWorkspaceId) return workspaceUnresolvedResponse();
      const toolRole = (profile?.role || "member").toLowerCase();
      // Session membership grants observation submission, never action execution.
      // A scoped credential retains its exact scope; caller headers grant nothing.
      const sessionToolScope = toolRole === "host" && resolvedHostAdapter
        ? "continuity:read continuity:write internal"
        : ["owner", "admin", "member", "manager"].includes(toolRole)
          ? "continuity:read continuity:write" : "continuity:read";
      const toolHeaders = new Headers();
      toolHeaders.set("x-workspace-id", toolWorkspaceId);
      toolHeaders.set("x-oauth-scope", verifiedToolScope ?? sessionToolScope);
      toolHeaders.set("content-type", "application/json");
      toolHeaders.set("accept", "application/json");
      toolHeaders.set("x-tenant-id", tenantId);
      toolHeaders.set("x-user-id", user.id);
      toolHeaders.set("x-user-role", profile?.role || "member");
      // Immutable adapter identity from the exchanged key claim — the
      // connector trusts this only inside the private-assertion channel.
      if (resolvedHostAdapter) {
        toolHeaders.set("x-host-adapter", resolvedHostAdapter);
      }
      {
        const gwAuth = await resolveSecretString(env.GATEWAY_CONNECTOR_AUTH_SECRET);
        if (!gwAuth) return Response.json({ error: "connector_auth_unavailable" }, { status: 503 });
        toolHeaders.set("cf-worker", "spineworkspace-gateway");
        toolHeaders.set("x-iw-gateway-auth", gwAuth);
      }
      // The npm semantic facade expects a tool result/HTTP error, while the
      // internal host endpoint speaks JSON-RPC. Preserve each transport shape.
      const toolUrl = isSpineNetworkTool
        ? `https://mcp.internal/v1/continuity-bridge/tools/${encodeURIComponent(toolName)}`
        : "https://mcp.internal/";
      const toolResponse = await env.MCP_CONNECTOR.fetch(toolUrl, {
        method: "POST",
        headers: toolHeaders,
        body: JSON.stringify(isSpineNetworkTool
          ? { arguments: toolBody?.arguments ?? {} }
          : { jsonrpc: "2.0", id: `host-tools-${crypto.randomUUID()}`, method: "tools/call",
              params: { name: toolName, arguments: toolBody?.arguments ?? {} } }),
      } as RequestInit);
      const corsTool = new Response(toolResponse.body, toolResponse);
      corsTool.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsTool.headers.set("Access-Control-Allow-Credentials", "true");
      corsTool.headers.set("Vary", "Origin");
      return corsTool;
    }
    if (url.pathname.startsWith("/api/v1/handoff")) {
      const hostExecutionResponse = await routeHostExecutionRequest(forwardRequest(), env, {
        tenantId,
        userId: user.id,
        role: profile?.role || "member",
        hostAdapter: resolvedHostAdapter,
      });
      if (hostExecutionResponse) {
        const corsHostExecution = new Response(hostExecutionResponse.body, hostExecutionResponse);
        corsHostExecution.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsHostExecution.headers.set("Access-Control-Allow-Credentials", "true");
        corsHostExecution.headers.set("Vary", "Origin");
        return corsHostExecution;
      }
      return new Response(JSON.stringify({ error: "Unknown handoff endpoint" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ─── Twin Proposal — contextual proposer over Work + connected estate ──
    // Returns a bounded proposal whose prepare_body feeds the governed
    // /api/v1/handoff/prepare seam. Twin proposes; the human confirms.
    if (url.pathname === "/api/v1/twin/propose") {
      const twinRole = profile?.role || "member";
      const twinPermissions = deriveContextPermissions(twinRole);
      const twinWorkspaceId = await resolveWorkspaceScope();
      const twinAssertionSecret =
        typeof env.CONTEXT_FETCH_ASSERTION_SECRET === "object"
          ? await env.CONTEXT_FETCH_ASSERTION_SECRET.get()
          : env.CONTEXT_FETCH_ASSERTION_SECRET;
      const twinProposalResponse = await routeTwinProposalRequest(
        forwardRequest(),
        {
          DB: env.DB,
          // Twin orients on the Work's assembled context under the caller's
          // own One Access authority (same boundary as /api/v1/context:fetch).
          assembleWorkContext:
            env.CONTEXT_FETCH && twinAssertionSecret
              ? async (workId) => {
                  const scopes = ["entity", "relationships", "evidence", "capabilities"].filter(
                    (scope) =>
                      scope === "evidence"
                        ? twinPermissions.includes("evidence:read")
                        : scope === "capabilities"
                          ? twinPermissions.includes("capability:read")
                          : true
                  );
                  const assembled = await Promise.race([
                    routeContextFetchRequest(
                      new Request(new URL("/api/v1/context:fetch", request.url).toString(), {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                          requestedScopes: scopes,
                          selection: { entityId: workId, entityType: "work" },
                          workId,
                          purpose: "twin_proposal",
                          returnState: { route: "/api/v1/twin/propose", purpose: "twin_proposal" },
                        }),
                      }),
                      env.CONTEXT_FETCH,
                      {
                        tenantId,
                        principalId: user.id,
                        sessionId: `one-access:${user.id}`,
                        ...(twinWorkspaceId ? { workspaceId: twinWorkspaceId } : {}),
                        roles: [twinRole],
                        permissions: twinPermissions,
                      },
                      twinAssertionSecret,
                      contextConfigPinFromEnv(env),
                      env.DB
                    ),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
                  ]);
                  if (!assembled || !assembled.ok) return null;
                  return (await assembled.json().catch(() => null)) as unknown;
                }
              : undefined,
        },
        { tenantId, userId: user.id, role: twinRole }
      );
      if (twinProposalResponse) {
        const corsTwinProposal = new Response(twinProposalResponse.body, twinProposalResponse);
        corsTwinProposal.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsTwinProposal.headers.set("Access-Control-Allow-Credentials", "true");
        corsTwinProposal.headers.set("Vary", "Origin");
        return corsTwinProposal;
      }
      return new Response(JSON.stringify({ error: "Unknown twin endpoint" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ─── Twin Handoff (POST /v1/twin/handoff) ─────────────────────────────
    if (
      (url.pathname === "/v1/twin/handoff" || url.pathname === "/api/v1/twin/handoff") &&
      request.method === "POST"
    ) {
      const handoffResponse = await handleTwinHandoff(forwardRequest(), env);
      const corsHandoff = new Response(handoffResponse.body, handoffResponse);
      corsHandoff.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsHandoff.headers.set("Access-Control-Allow-Credentials", "true");
      corsHandoff.headers.set("Vary", "Origin");
      return corsHandoff;
    }

    if (url.pathname === "/api/v1/workspace/discovery") {
      const discoveryResponse = await handleWorkspaceDiscovery(forwardRequest(), env);
      const corsDiscovery = new Response(discoveryResponse.body, discoveryResponse);
      corsDiscovery.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsDiscovery.headers.set("Access-Control-Allow-Credentials", "true");
      corsDiscovery.headers.set("Vary", "Origin");
      return corsDiscovery;
    }

    if (url.pathname.startsWith("/api/v1/marketplace/apps")) {
      const suffix = url.pathname.slice("/api/v1/marketplace/apps".length);
      const appsResponse = await routeServiceAliasRequest(
        forwardRequest(),
        env,
        "SPINE",
        `/api/v1/spine/marketplace_apps${suffix}`
      );
      const corsApps = new Response(appsResponse.body, appsResponse);
      corsApps.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsApps.headers.set("Access-Control-Allow-Credentials", "true");
      corsApps.headers.set("Vary", "Origin");
      return corsApps;
    }

    // Connection facts are owned by MarketplaceInstallation. The console reads
    // them through this authenticated ingress; no browser-supplied tenant or
    // actor header is forwarded to the owner.
    if (
      request.method === "GET" &&
      (url.pathname === "/api/v1/marketplace/connections" ||
        url.pathname.startsWith("/api/v1/marketplace/connections/"))
    ) {
      if (!env.MARKETPLACE_INSTALLATION) {
        return new Response(JSON.stringify({ error: "marketplace connection service unavailable" }), {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": corsOrigin,
            Vary: "Origin",
          },
        });
      }
      const connectionsResponse = await routeServiceAliasRequest(
        forwardRequest(),
        env,
        "MARKETPLACE_INSTALLATION",
        url.pathname
      );
      const corsConnections = new Response(connectionsResponse.body, connectionsResponse);
      corsConnections.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsConnections.headers.set("Access-Control-Allow-Credentials", "true");
      corsConnections.headers.set("Vary", "Origin");
      return corsConnections;
    }

    // Installation state is owned by the MarketplaceInstallation state machine,
    // never by generic Spine table CRUD. Every entry channel — connected-tool
    // OAuth, MCP workbench, plugin host — enters the same governed sequence, so
    // `consent_required` cannot be skipped by writing rows directly.
    if (url.pathname.startsWith("/api/v1/marketplace/installations")) {
      if (!env.MARKETPLACE_INSTALLATION) {
        return new Response(
          JSON.stringify({
            error: "marketplace installation service unavailable",
            detail:
              "MARKETPLACE_INSTALLATION binding is not configured for this surface. " +
              "Installation state must not fall back to Spine table writes: " +
              "consent_required is a governance gate.",
          }),
          {
            status: 503,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": corsOrigin,
              Vary: "Origin",
            },
          }
        );
      }
      const installsResponse = await routeServiceAliasRequest(
        forwardRequest(),
        env,
        "MARKETPLACE_INSTALLATION",
        url.pathname
      );
      const corsInstalls = new Response(installsResponse.body, installsResponse);
      corsInstalls.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsInstalls.headers.set("Access-Control-Allow-Credentials", "true");
      corsInstalls.headers.set("Vary", "Origin");
      return corsInstalls;
    }

    // ─── Workspace Spine Schema (D1-direct, no Supabase/ETL) ──────────────
    // Hydrates the tenant's Spine projection schema in D1 and serves
    // connector/config reads directly. Bypasses the Supabase-dependent BFF.
    // The UI reads entity DATA via projections (read from the Spine), never here.
    if (url.pathname.startsWith("/api/v1/workspace/")) {
      const spineResp = await routeWorkspaceSpineRequest(
        forwardRequest(),
        env as Env & { DB: D1Database },
        tenantId
      );
      if (spineResp) {
        const corsResp = new Response(spineResp.body, spineResp);
        corsResp.headers.set("Access-Control-Allow-Origin", corsOrigin);
        corsResp.headers.set("Access-Control-Allow-Credentials", "true");
        corsResp.headers.set("Vary", "Origin");
        return corsResp;
      }
    }

    // ─── Dashboard creamy entities (D1-direct Spine read, "first victory") ─
    // Returns ≤5 high-signal Spine entities so the dashboard is never empty.
    if (url.pathname === "/api/v1/pipeline/entities" && request.method === "GET") {
      const limit = Number(url.searchParams.get("limit") || "5");
      const entityType = url.searchParams.get("type") || undefined;
      const workspace = url.searchParams.get("workspace") || undefined;
      const entResp = await withDomainEvidenceBoundary(env.DB, {
        tenantId, workspaceId: await resolveWorkspaceScope() ?? undefined, principalId: user.id,
      }, request, () => getSpineEntities(env as Env & { DB: D1Database }, tenantId, {
        limit,
        entityType,
        workspace,
      }));
      // Read the body exactly once (Workers: a teed/clone-read body is
      // "disturbed" for the original) and rebuild the response.
      let entBody: string = await entResp.text();
      if (entResp.status === 200) {
        // No data is a valid state: an empty dashboard says which state it is in.
        let parsed: { entities?: unknown[] } | null = null;
        try {
          parsed = JSON.parse(entBody) as { entities?: unknown[] };
        } catch {
          parsed = null;
        }
        if (parsed && Array.isArray(parsed.entities) && parsed.entities.length === 0) {
          const { state } = await resolveWorkbenchState(env.DB, tenantId);
          entBody = JSON.stringify({
            ...parsed,
            workbench_state: state,
            next_actions: nextActionsFor(state),
          });
        }
      }
      const corsResp = new Response(entBody, entResp);
      corsResp.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsResp.headers.set("Access-Control-Allow-Credentials", "true");
      corsResp.headers.set("Vary", "Origin");
      return corsResp;
    }

    if (url.pathname === "/api/v1/spine/continuity-runs" && request.method === "GET") {
      const runResp = await withDomainEvidenceBoundary(env.DB, {
        tenantId, workspaceId: await resolveWorkspaceScope() ?? undefined, principalId: user.id,
      }, request, () => proxyContinuityRunRead(forwardRequest(), env, tenantId));
      const corsResp = new Response(runResp.body, runResp);
      corsResp.headers.set("Access-Control-Allow-Origin", corsOrigin);
      corsResp.headers.set("Access-Control-Allow-Credentials", "true");
      corsResp.headers.set("Vary", "Origin");
      return corsResp;
    }

    // Route to downstream service (consolidated or internal)
    for (const [prefix, target] of ROUTES) {
      if (url.pathname.startsWith(prefix)) {
        let projectionContext: AuthenticatedProjectionContext | undefined;
        if (target === "INTERNAL_PROJECTIONS") {
          const projectionWorkspaceId = await resolveWorkspaceScope();
          if (!projectionWorkspaceId) return workspaceUnresolvedResponse();
          const resolution = await resolveAuthenticatedProjectionContext(
            {
              tenantId,
              workspaceId: projectionWorkspaceId,
              principalId: user.id,
            },
            requestOrigin,
            projectionAuthorityPorts(env, request.headers.get("Origin") ?? undefined, ctx)
          );
          if (resolution.status !== "ok") {
            const status = resolution.status === "forbidden" ? 403 : 503;
            console.error(
              JSON.stringify({
                event:
                  resolution.status === "forbidden"
                    ? "projection_audience_mismatch"
                    : "projection_authority_unavailable",
                has_env_authority: Boolean(env.PROJECTION_AUTHORITY),
                has_env_audience: Boolean(env.PROJECTION_AUDIENCE),
                has_loopback_authority: Boolean(loopbackResolverFetcher(ctx, "AuthorityResolver")),
                has_loopback_audience: Boolean(loopbackResolverFetcher(ctx, "AudienceResolver")),
              })
            );
            return new Response(
              JSON.stringify({
                error:
                  resolution.status === "forbidden"
                    ? "PROJECTION_AUDIENCE_MISMATCH"
                    : "PROJECTION_AUTHORITY_UNAVAILABLE",
              }),
              {
                status,
                headers: { "Content-Type": "application/json" },
              }
            );
          }
          projectionContext = resolution.context;
        }
        const response = isLegacyBusinessTarget(target)
          ? await withDomainEvidenceBoundary(env.DB, {
              tenantId, workspaceId: await resolveWorkspaceScope() ?? undefined, principalId: user.id,
            }, request, () => routeRequest(forwardRequest(), env, target, projectionContext), true)
          : await routeRequest(forwardRequest(), env, target, projectionContext);

        // Add CORS headers to response. ACAC must be present on the ACTUAL response
        // (not just preflight) because the web clients send credentials:"include";
        // ACAO must be the specific origin (never "*") when credentials are allowed.
        // Only an exact allowlisted origin is reflected (never the raw Origin).
        return withAllowlistedCors(response, request, allowedOrigins);
      }
    }

    return withAllowlistedCors(
      new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
      request,
      allowedOrigins
    );
  },
};

// ─── One Access Authority Resolver (compatibility shim) ─────────────────────
//
// ROOT CAUSE: ../../one-access/src/index export path is broken.
// This inline implementation is a TEMPORARY SHIM to unblock certification.
// It must be replaced by the canonical package export once one-access is
// properly packaged. Marked with TODO-ONE-ACCESS for tracking.
//
// Security posture: DENY BY DEFAULT.
//   - No implicit privileges for unknown tenants
//   - Bootstrap metadata only (empty grants)
//   - ProjectionAuthorityGrant requires real membership resolution
//   - Audience validation uses configured allowlist, not request hostname

interface AuthorityResolveRequest {
  tenantId: string;
  workspaceId: string;
  principalId: string;
}

/** Empty grant — no privileges until real membership is resolved. */
const DENY_GRANT = null;

interface TenantConnectionRow {
  provider_config_key?: string | null;
  nango_connection_id?: string | null;
  status?: string | null;
  metadata?: string | null;
  updated_at?: string | null;
}

/**
 * Load the tenant's connection registry rows. A missing/failed registry read
 * degrades to an empty list — unconfirmed connections are simply absent from
 * the boundary, never fabricated.
 */
async function loadTenantConnections(
  db: D1Database,
  tenantId: string
): Promise<TenantConnectionRow[]> {
  try {
    const result = await db
      .prepare(
        `SELECT provider_config_key, nango_connection_id, status, metadata, updated_at
           FROM tenant_integrations
          WHERE tenant_id = ?`
      )
      .bind(tenantId)
      .all<TenantConnectionRow>();
    return (result.results || []).filter(
      (row) => typeof row.provider_config_key === "string" && row.provider_config_key
    );
  } catch {
    return [];
  }
}

async function loadActiveWorkContext(
  db: D1Database,
  tenantId: string,
  principalId: string
): Promise<{ entityId: string | null; workId: string | null }> {
  try {
    const row = await db
      .prepare(
        `SELECT entity_id, work_id
           FROM active_work_context
          WHERE tenant_id = ? AND user_id = ? AND expires_at > ? LIMIT 1`
      )
      .bind(tenantId, principalId, new Date().toISOString())
      .first<{ entity_id?: string | null; work_id?: string | null }>();
    return { entityId: row?.entity_id ?? null, workId: row?.work_id ?? null };
  } catch {
    return { entityId: null, workId: null };
  }
}

/**
 * TODO-ONE-ACCESS: Replace with canonical package export once
 * ../../one-access/src/index is properly packaged.
 *
 * AuthorityResolver — resolves projection authority for a tenant.
 *
 * Security posture: DENY BY DEFAULT.
 * - Bootstrap tenant_spine_config with empty grants (metadata only)
 * - Does NOT assign roles, permissions, or capabilities
 * - Does NOT auto-provision membership — membership exists only through the
 *   Descope-verified sign-in sync path; an unknown pair is denied
 * - ProjectionAuthorityGrant requires real server-side membership resolution
 * - Unknown tenant → bootstrap metadata, NOT permissive default
 */
export { ProjectionCanvas } from "./projection-canvas";

export class AuthorityResolver extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const env = this.env;
    try {
      const body = (await request.json()) as AuthorityResolveRequest;
      const { tenantId, workspaceId, principalId } = body;

      // Validate required fields
      if (!tenantId || !principalId) {
        return new Response(JSON.stringify(DENY_GRANT), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      const db = (env as { DB: D1Database }).DB;

      // 1. Check if tenant exists
      const existing = await db
        .prepare("SELECT tenant_id, domains, industry FROM tenant_spine_config WHERE tenant_id = ?")
        .bind(tenantId)
        .first<{ tenant_id: string; domains: string; industry?: string | null }>();

      // 2. Bootstrap tenant metadata if missing (metadata only, NOT authority)
      if (!existing) {
        try {
          await db
            .prepare(
              `INSERT INTO tenant_spine_config (tenant_id, domains, industry, schema_version, subscription_tier, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
            )
            .bind(
              tenantId,
              JSON.stringify([]), // No domains until membership resolves
              "unknown", // Industry unknown until verified
              "1",
              "free"
            )
            .run();
        } catch {
          // Best-effort bootstrap — continue with deny
        }
      }

      // 3. Look up membership by principal in this tenant (many-to-many).
      let membership = await db
        .prepare(
          `SELECT role, metadata FROM tenant_users WHERE ${SQL_VERIFIED_TENANT_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT} LIMIT 1`
        )
        .bind(tenantId, principalId, principalId)
        .first<{ role: string; metadata?: string }>();

      if (!membership) {
        // Deny by default: no membership row is never auto-provisioned here.
        // Membership is created exclusively by the Descope-verified sign-in
        // sync path (ensureVerifiedTenantMembership); the authority resolver
        // only reads it. Creating a membership from the request's
        // (tenantId, principalId) pair would mint tenant authority from an
        // unverified pair.
        return new Response(JSON.stringify(DENY_GRANT), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (!membership) {
        return new Response(JSON.stringify(DENY_GRANT), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      // 4. Resolve real grants from membership
      const resolvedRole = membership.role ?? "member";

      // 5. Resolve the connected/capability facet of the boundary from
      // authoritative planes: the connection registry, the activated runtime
      // manifest, and the principal's live Work context.
      const [connections, activeContext, runtimeEvidence] = await Promise.all([
        loadTenantConnections(db, tenantId),
        loadActiveWorkContext(db, tenantId, principalId),
        getActivatedWorkbenchRuntimeEvidence(db, tenantId).catch(() => null),
      ]);

      const manifest = runtimeEvidence?.manifest ?? null;
      const activatedBindings = manifest?.bindings ?? [];
      // Shared boundary projection — identical semantics to the canonical
      // resolution boundary (canonical-resolution.ts). One math, two consumers:
      // the One Access facet and the governed capability fabric.
      const boundary = gatewayResolutionBoundary({
        rows: connections,
        manifestBindings: activatedBindings.map((binding) => ({
          providerConfigKey: binding.providerConfigKey,
          capabilityId: binding.capabilityId,
          adapter: binding.adapter,
        })),
      });
      const projections = boundary.connectorProjections;
      const confirmedConnections = boundary.confirmedConnections;
      const hostCapabilities = boundary.hostCapabilities;
      const managedCapabilities = boundary.managedCapabilities;

      // Role-based department and permission resolution (One Access grants;
      // shared with the entry response's allowed_domains).
      const roleGrant = roleGrantFor(resolvedRole, membership.metadata ?? null);
      const workProfile = workProfileFromMetadata(membership.metadata);

      const effectiveCapabilities = [...roleGrant.departments.map((id) => `${id}.*`), "twin.*"];
      const industryId =
        existing?.industry && existing.industry !== "unknown" ? existing.industry : null;

      const grant = {
        roleIds: [...new Set([resolvedRole, ...(workProfile ? [workProfile.role] : [])])],
        departmentIds: roleGrant.departments,
        industryId,
        policySnapshotId: "membership-v1",
        activeEntityId: activeContext.entityId,
        activeWorkId: activeContext.workId,
        permissions: roleGrant.permissions,
        entitlements: roleGrant.departments.flatMap((id) => [
          `${id}-workbench`,
          `${id}-governance`,
        ]),
        effectiveCapabilities,
        fieldPolicy: fieldPolicyForRole(resolvedRole),
        contextLimits: {
          maxEntities: 100,
          maxRelationships: 500,
          relationshipDepth: 3,
          maxFields: 50,
          maxContextBytes: 262144,
        },
        interaction: {
          materialSignal: false,
          pendingProposalId: null,
          canApprovePendingProposal: false,
        },
        // Only nango-adapter bindings are executable routes — managed-adapter
        // bindings are connectivity evidence and fail closed at execution.
        executableBindings: managedCapabilities,
        oneAccess: {
          confirmedConnections,
          connectorProjections: projections,
          hostCapabilities,
          managedCapabilities,
          spineCapabilities: effectiveCapabilities,
          activationState: {
            resolutionPlane: manifest ? "activated_manifest" : "unavailable",
            manifestVersion: manifest?.manifestVersion ?? null,
            source: manifest?.source ?? null,
            activatedAt: manifest?.activatedAt ?? null,
            activatedBindingCount: activatedBindings.length,
            confirmedConnectionCount: confirmedConnections.length,
          },
        },
      };

      return new Response(JSON.stringify(grant), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      return new Response(JSON.stringify(DENY_GRANT), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  }
}

/**
 * AudienceResolver — resolves the audience hostname for a tenant.
 *
 * Uses configured trusted audience allowlist, NOT request hostname.
 * This prevents host-header/proxy weakening of the trust boundary.
 *
 * TODO-ONE-ACCESS: Replace with canonical package export.
 */
export class AudienceResolver extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    try {
      await request.json();

      const audience = configuredProjectionAudience(request.headers.get("x-request-origin"), this.env);
      return new Response(JSON.stringify(audience), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      return new Response(JSON.stringify(null), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
  }
}

function isEffectiveConfigExemptPath(path: string): boolean {
  return (
    path === "/api/v1/descope/health" ||
    path === "/api/v1/platform/effective-config/health" ||
    path === "/health"
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const boot = await ensureEffectiveConfigBoot(env);
      if (effectiveConfigBootBlocksTraffic(boot) && !isEffectiveConfigExemptPath(url.pathname)) {
        console.error(
          JSON.stringify({
            event: "effective_config_boot_blocked",
            status: boot.status,
            mismatch: boot.mismatch,
          })
        );
        return new Response(
          JSON.stringify({
            error: "effective_config_unavailable",
            status: boot.status,
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      if (boot.status === "mismatch" && boot.authority === "legacy") {
        console.warn(
          JSON.stringify({
            event: "effective_config_shadow_mismatch",
            mismatch: boot.mismatch,
          })
        );
      }

      const response = await handler.fetch(request, env, ctx);

      // SECURITY FIX (L3): Inject standard security headers
      const secureResponse = new Response(response.body, response);
      secureResponse.headers.set(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains; preload"
      );
      secureResponse.headers.set("X-Content-Type-Options", "nosniff");
      secureResponse.headers.set("X-Frame-Options", "DENY");
      secureResponse.headers.set("X-XSS-Protection", "1; mode=block");

      // Credentialed browser calls: echo-allowlisted origins also carry
      // Access-Control-Allow-Credentials (never widens the origin policy).
      return ensureCredentialedCors(
        secureResponse,
        request,
        parseAllowedOrigins(env.ALLOWED_ORIGINS)
      );
    } catch (err: any) {
      // Never echo exception messages, stacks or file paths to clients.
      // The full error is logged server-side under the correlation id.
      const failure = internalErrorResponse("gateway.fatal", err, request, {
        error: "Gateway Internal Error",
        headers: { "Access-Control-Allow-Origin": "*" },
      });
      failure.headers.set("X-Content-Type-Options", "nosniff");
      return failure;
    }
  },
};

async function verifyWebhook(provider: string, request: Request, env: Env): Promise<boolean> {
  if (provider === "slack" || provider === "slack-workflow") {
    const signature = request.headers.get("x-slack-signature");
    const timestampHeader = request.headers.get("x-slack-request-timestamp");
    const secret = env.SLACK_SIGNING_SECRET;
    if (!signature || !timestampHeader || !secret) return false;
    if (!signature.startsWith("v0=")) return false;

    const requestTs = Number(timestampHeader);
    if (!Number.isFinite(requestTs)) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - requestTs) > 300) return false;

    const body = await request.text();
    const expectedHex = await hmacHex(secret, `v0:${timestampHeader}:${body}`);
    const expected = `v0=${expectedHex}`;
    return timingSafeEqual(expected, signature);
  }

  if (provider === "hubspot") {
    const signature = request.headers.get("x-hubspot-signature-v3");
    const timestampHeader = request.headers.get("x-hubspot-request-timestamp");
    if (!signature || !timestampHeader || !env.HUBSPOT_WEBHOOK_SECRET) return false;

    const requestTs = Number(timestampHeader);
    if (!Number.isFinite(requestTs)) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - requestTs) > 300) return false;

    const body = await request.text();
    const fullUrl = new URL(request.url).toString();
    const payload = `${request.method}${fullUrl}${body}${timestampHeader}`;
    const encodedSecret = new TextEncoder().encode(env.HUBSPOT_WEBHOOK_SECRET);
    const key = await crypto.subtle.importKey(
      "raw",
      encodedSecret,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
    const computedBase64 = base64FromBytes(new Uint8Array(digest));
    return timingSafeEqual(computedBase64, signature);
  }

  if (provider === "github") {
    const signatureHeader = request.headers.get("x-hub-signature-256");
    const secret = env.GITHUB_WEBHOOK_SECRET;
    if (!signatureHeader || !secret) return false;

    const body = await request.text();
    const digestHex = await hmacHex(secret, body);
    const expected = `sha256=${digestHex}`;
    return timingSafeEqual(expected, signatureHeader);
  }

  if (provider === "stripe") {
    const signatureHeader = request.headers.get("stripe-signature");
    const secret = await resolveSecretString(env.STRIPE_WEBHOOK_SECRET);
    if (!signatureHeader || !secret) return false;

    const body = await request.text();
    const parsed = parseStripeSignatureHeader(signatureHeader);
    if (!parsed.timestamp || !parsed.v1) return false;

    const signedPayload = `${parsed.timestamp}.${body}`;
    const expected = await hmacHex(secret, signedPayload);
    return timingSafeEqual(expected, parsed.v1);
  }

  if (provider === "salesforce") {
    const signatureHeader = request.headers.get("x-salesforce-signature");
    const secret = env.SALESFORCE_WEBHOOK_SECRET;
    if (!signatureHeader || !secret) return false;

    const body = await request.text();
    // Generic HMAC SHA256 validation for custom Salesforce webhook relays.
    const expectedHex = await hmacHex(secret, body);
    const expectedBase64 = base64FromHex(expectedHex);
    return (
      timingSafeEqual(expectedHex, signatureHeader.toLowerCase()) ||
      timingSafeEqual(expectedBase64, signatureHeader)
    );
  }

  if (provider === "razorpay") {
    const signatureHeader = request.headers.get("x-razorpay-signature");
    const secret = env.RAZORPAY_WEBHOOK_SECRET;
    if (!signatureHeader || !secret) return false;

    const body = await request.text();
    const expected = await hmacHex(secret, body);
    return timingSafeEqual(expected, signatureHeader.toLowerCase());
  }

  // Connector webhook providers delegated to Loader (CONNECTOR): verification done there when secret set
  if (CONNECTOR_WEBHOOK_PROVIDERS.has(provider.toLowerCase())) {
    return true; // Allow; Loader (CONNECTOR) performs per-tool signature verification
  }

  // Unknown providers are denied by default.
  return false;
}

function isSignalsEnabled(env: Env): boolean {
  return String(env.ENABLE_SIGNALS ?? "true").toLowerCase() === "true";
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64FromHex(hex: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.slice(i, i + 2), 16));
  }
  return base64FromBytes(new Uint8Array(bytes));
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseStripeSignatureHeader(header: string): { timestamp?: string; v1?: string } {
  const out: { timestamp?: string; v1?: string } = {};
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=");
    if (key === "t") out.timestamp = value;
    if (key === "v1") out.v1 = value;
  }
  return out;
}

async function readRecentSignals(signalCache?: KVNamespace): Promise<any[]> {
  if (!signalCache) return [];
  const keyList = await signalCache.list({ prefix: "signal:", limit: 50 });
  const values = await Promise.all(
    keyList.keys.map(async (k) => {
      try {
        const raw = await signalCache.get(k.name);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    })
  );
  return values.filter(Boolean).sort((a: any, b: any) => {
    const at = new Date(a.timestamp || 0).getTime();
    const bt = new Date(b.timestamp || 0).getTime();
    return bt - at;
  });
}

async function readHitlPending(bff: Fetcher): Promise<any> {
  try {
    const res = await bff.fetch(new Request("http://bff/hitl/count"));
    if (!res.ok) return { pending: 0 };
    return await res.json();
  } catch {
    return { pending: 0 };
  }
}

function logGatewayEvent(event: string, details: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: "gateway",
      event,
      ...details,
    })
  );
}

// ──�� CLOUDFLARE ZERO TRUST & GOOGLE WORKSPACE SSO HELPERS ────────────────────

interface ZeroTrustPayload {
  email: string;
  groups?: Array<{ id: string; name: string }>;
  exp: number;
}

/**
 * Verify Cloudflare Zero Trust JWT Access assertion using JWKS public certs
 */
async function verifyZeroTrustToken(token: string, env: Env): Promise<ZeroTrustPayload | null> {
  try {
    const teamDomain = env.CF_ACCESS_TEAM_DOMAIN
      ? env.CF_ACCESS_TEAM_DOMAIN.replace("https://", "").split(".")[0]
      : env.ALLOWED_ORIGINS?.split(",")[0]?.replace("https://", "")?.split(".")[0] ||
        "spineworkspace";
    const certsUrl = `https://${teamDomain}.cloudflareaccess.com/cdn-cgi/access/certs`;

    const certsRes = await fetch(certsUrl);
    if (!certsRes.ok) {
      console.error("[Gateway] Failed to retrieve Cloudflare JWKS certs");
      return null;
    }

    const { keys } = (await certsRes.json()) as { keys: any[] };
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, signatureB64] = parts;

    // Decode base64url header and payload safely
    const decodeB64Url = (str: string) => {
      const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(b64));
    };

    const header = decodeB64Url(headerB64);
    const payload = decodeB64Url(payloadB64) as ZeroTrustPayload;

    // Verify token expiration
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && nowSec > payload.exp) {
      console.error("[Gateway] Zero Trust token has expired");
      return null;
    }

    // Match Certificate Key ID (kid)
    const jwk = keys.find((key) => key.kid === header.kid);
    if (!jwk) {
      console.error(`[Gateway] JWK certificate key ID ${header.kid} not found`);
      return null;
    }

    // Import JWK key using native Web Crypto API
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );

    // Decode signature
    const signatureBytes = new Uint8Array(
      atob(signatureB64.replace(/-/g, "+").replace(/_/g, "/"))
        .split("")
        .map((c) => c.charCodeAt(0))
    );

    // Verify cryptographic signature
    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const isValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      signatureBytes,
      dataBytes
    );

    return isValid ? payload : null;
  } catch (err) {
    console.error("[Gateway] Zero Trust JWKS verification error:", err);
    return null;
  }
}

/**
 * Fetch profile metadata from D1 tenant_users using email.
 * Migrated off Supabase (DECISION 22) — users live in D1 `tenant_users`
 * (written by auth.ts signup). Mirrors the auth.ts login query.
 * Returns the legacy profile shape; org_id/team_id are not modeled in D1 (null).
 */
async function fetchProfileByEmail(
  email: string,
  env: Env,
  selectedTenantId?: string | null
): Promise<any> {
  const db = (env as any).DB as D1Database | undefined;
  if (!db || !email) return null;
  try {
    const result = await db
      .prepare(
        `SELECT COALESCE(principal_id, id) AS id, tenant_id, role FROM tenant_users WHERE email = ? AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
      )
      .bind(email)
      .all<{ id: string; tenant_id: string; role: string }>();
    const rows = result.results ?? [];
    if (rows.length === 0) return null;
    return profileFromMembershipRows(rows, selectedTenantId);
  } catch (err) {
    console.error("[Gateway] Failed to retrieve profile by email from D1:", err);
    return null;
  }
}

// ─── DESCOPE SESSION VALIDATION ────────────────────────────────────────────────
// resolveIdentityPrincipal delegates to ./descope-auth for descope adapter (shared with /api/v1/auth/me).
