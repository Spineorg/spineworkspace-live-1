import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, memberProcedure, operatorProcedure, publicQuery } from "./middleware";
import { evaluateRuntimeBinding } from "../contracts/marketplace-bindings/runtime-binding.mjs";
import { getCompiledIndex, getCompiledListing, getCompiledProfile, observeGateway, observeOneAuthDiscovery } from "./services/marketplace";
import { oneAuthConfiguration, resolveOneAuthPrincipal } from "./services/one-auth";
import { freezeOnboardingPlan, getOnboardingReadiness, OnboardingPlanRefusal, provisionOnboarding } from "./services/onboarding";
import { getSchemaVersions, listSchemas } from "./services/schema-registry";
import { resolvePersistedBinding } from "./services/governed-execution";
import { mappingCatalog, mappingPreview, mappingPreviewSchema, resolveKpiMappingAuthority } from "./services/mapping-studio";
import { integrationManifest } from "./services/integration";
import { getServiceManagementInventory, probeServices } from "./services/service-management";
import { executeCloudflareAction, getCloudflareInventory, planCloudflareAction } from "./services/cloudflare";
import { delegateModelTask, getModelDelegation, getModelDelegationCatalog, listModelDelegations } from "./services/model-delegation";
import { getArchitectureDecisions, validateRegisterEvidence } from "./services/architecture-decisions";
import { getRequirements, validateRequirements } from "./services/requirements";
import { getEnvironmentConfiguration } from "./services/environment-configuration";
import { getProfileToolkitProjection } from "./services/profile-toolkit";

const profileSchema = z.enum(["development", "customer_zero", "external"]);
const onboardingSchema = z.object({
  organization: z.string().trim().min(2).max(120),
  businessModel: z.enum(["product", "service", "hybrid"]),
  industry: z.string().trim().min(2).max(80),
  role: z.string().trim().min(2).max(80),
  workspace: z.string().trim().min(2).max(80), environment: z.enum(["Development", "Staging", "Production"]),
  operatingProfile: z.string().trim().min(2).max(80), focus: z.string().trim().min(2).max(80), requestedProfile: profileSchema,
  objectives: z.array(z.object({ id: z.string(), label: z.string(), target: z.string() })).min(1).max(8),
  applications: z.array(z.string()).max(30),
  entryIntent: z.enum(["platform", "workspace", "ai-host", "invitation"]),
});

const cloudflareActionSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("cloudflare.worker.subdomain.set"), scriptName: z.string().trim().min(1).max(120), enabled: z.boolean() }),
  z.object({ operation: z.enum(["cloudflare.pages.deployment.retry", "cloudflare.pages.deployment.rollback"]), projectName: z.string().trim().min(1).max(120), deploymentId: z.string().trim().min(1).max(160) }),
]);

const onboardingErrors = { 400: "BAD_REQUEST", 401: "UNAUTHORIZED", 403: "FORBIDDEN", 409: "CONFLICT", 503: "SERVICE_UNAVAILABLE" } as const;

const modelDelegationSchema = z.object({
  agentId: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(8_000),
  contextRevision: z.number().int().min(1).max(1_000_000).optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
});

export const platformRouter = createRouter({
  bindings: createRouter({
    index: publicQuery.query(() => getCompiledIndex()),
    profile: publicQuery.input(z.object({ profile: profileSchema })).query(({ input }) => getCompiledProfile(input.profile)),
    preview: publicQuery.input(z.object({ profile: profileSchema, listingId: z.string().min(1).max(160) })).query(({ input }) => {
      const listing = getCompiledListing(input.profile, input.listingId);
      if (!listing) return { simulated: true, state: "not_discoverable", profile: input.profile, listingId: input.listingId };
      const evaluation = evaluateRuntimeBinding({ listing, principal: { authenticated: true, profileVerified: true, profile: input.profile, tenantId: "preview-tenant", workspaceId: "preview-workspace", subjectType: "organization", subjectId: "preview-tenant" } });
      return { simulated: true, state: "preview_only", authority: "Preview only. No tenant is bound, installed, or authorized.", profile: input.profile, listingId: input.listingId, evaluation };
    }),
    resolve: publicQuery.input(z.object({ listingId: z.string().min(1).max(160) })).query(async ({ ctx, input }) => {
      const { principal, reason } = await resolveOneAuthPrincipal(ctx.req);
      if (!principal) return { simulated: false, state: reason === "one_auth_not_configured" ? "unavailable" : "authentication_required", reason, installationEligible: false, bound: false, execution: { eligible: false, state: "not_permitted" } };
      if (!principal.tenantId || !principal.workspaceId || !principal.subjectId || !principal.subjectType) return { simulated: false, state: "runtime_scope_required", reason: "runtime_scope_required", installationEligible: false, bound: false, execution: { eligible: false, state: "not_permitted" } };
      const listing = getCompiledListing(principal.profile, input.listingId);
      if (!listing) return { simulated: false, state: "not_discoverable", reason: "listing_outside_profile", installationEligible: false, bound: false, execution: { eligible: false, state: "not_permitted" } };
      const { binding, approval } = await resolvePersistedBinding({ tenantId: principal.tenantId, workspaceId: principal.workspaceId, subjectType: principal.subjectType, subjectId: principal.subjectId }, input.listingId);
      return { simulated: false, state: "resolved", evaluation: evaluateRuntimeBinding({ listing, principal, binding, approval }) };
    }),
  }),
  marketplace: createRouter({ gateway: publicQuery.query(() => observeGateway()) }),
  schemaRegistry: createRouter({
    list: memberProcedure.input(z.object({ query: z.string().max(120).optional(), domain: z.string().max(80).optional() })).query(({ input }) => listSchemas(input)),
    versions: memberProcedure.input(z.object({ schemaId: z.string().min(1).max(160) })).query(({ input }) => getSchemaVersions(input.schemaId)),
  }),
  // Any active member may read the catalog and preview field mappings; KPI previews stay admin-only.
  mappingStudio: createRouter({
    catalog: memberProcedure.query(async ({ ctx }) => {
      ctx.resHeaders.set("Cache-Control", "private, no-store");
      const authority = await resolveKpiMappingAuthority(ctx.req, ctx.membership);
      return { ...mappingCatalog(), canMapKpis: authority.ok };
    }),
    preview: memberProcedure.input(mappingPreviewSchema).mutation(async ({ ctx, input }) => {
      if (input.kpiId !== undefined) {
        const authority = await resolveKpiMappingAuthority(ctx.req, ctx.membership);
        if (!authority.ok) {
          const code = { 401: "UNAUTHORIZED", 403: "FORBIDDEN", 503: "SERVICE_UNAVAILABLE" } as const;
          throw new TRPCError({ code: code[authority.status], message: authority.code });
        }
      }
      return mappingPreview(input);
    }),
  }),
  // Deliberately public: the decision and requirement registers are repository
  // declarations already published in this public repository. They carry no
  // tenant data and no observed runtime state, and validation only checks
  // declared evidence paths.
  architecture: createRouter({
    decisions: publicQuery.query(() => getArchitectureDecisions()),
    requirements: publicQuery.query(() => getRequirements()),
    validate: publicQuery.query(() => ({ decisions: validateRegisterEvidence(), requirements: validateRequirements() })),
  }),
  // Operator surfaces: estate inventory, live probes and environment bindings
  // require an active workspace owner or admin.
  environment: createRouter({
    configuration: operatorProcedure.input(z.enum(["development", "customer_zero", "external"]).optional()).query(({ input }) => getEnvironmentConfiguration(input)),
  }),
  serviceManagement: createRouter({
    inventory: operatorProcedure.query(() => getServiceManagementInventory()),
    probe: operatorProcedure.input(z.object({ serviceId: z.string().trim().min(1).max(80).optional() })).mutation(({ input }) => probeServices(input.serviceId)),
  }),
  cloudflare: createRouter({
    inventory: publicQuery.query(({ ctx }) => getCloudflareInventory(ctx.req)),
    plan: publicQuery.input(cloudflareActionSchema).mutation(async ({ ctx, input }) => {
      const { principal, reason } = await resolveOneAuthPrincipal(ctx.req)
      if (!principal?.tenantId || !principal.workspaceId) return { state: "authorization_required", reason, dispatched: false, readback: "not_observed" }
      return planCloudflareAction({ tenantId: principal.tenantId, workspaceId: principal.workspaceId }, principal, input)
    }),
    execute: publicQuery.input(z.object({ planHash: z.string().startsWith("sha256:"), auditReason: z.string().trim().min(3).max(500) })).mutation(async ({ ctx, input }) => {
      const { principal, reason } = await resolveOneAuthPrincipal(ctx.req)
      if (!principal?.tenantId || !principal.workspaceId) return { state: "authorization_required", reason, readback: "not_observed" }
      try {
        return await executeCloudflareAction({ tenantId: principal.tenantId, workspaceId: principal.workspaceId }, principal, input.planHash, input.auditReason)
      } catch (error) {
        if (error instanceof Error && ['legacy_governed_receipt_requires_review', 'receipt_scope_conflict'].includes(error.message)) throw new TRPCError({ code: 'CONFLICT', message: error.message, cause: error })
        throw error
      }
    }),
  }),
  modelDelegation: createRouter({
    catalog: publicQuery.input(z.object({ profile: profileSchema.optional() })).query(({ input }) => getModelDelegationCatalog(input.profile ?? "development")),
    delegate: publicQuery.input(modelDelegationSchema).mutation(({ ctx, input }) => delegateModelTask(ctx.req, input)),
    list: publicQuery.input(z.object({ limit: z.number().int().min(1).max(100).optional() })).query(({ ctx, input }) => listModelDelegations(ctx.req, input.limit)),
    get: publicQuery.input(z.object({ id: z.string().trim().min(1).max(120) })).query(({ ctx, input }) => getModelDelegation(ctx.req, input.id)),
  }),
  integration: createRouter({
    manifest: publicQuery.query(async ({ ctx }) => {
      const { principal } = await resolveOneAuthPrincipal(ctx.req)
      return integrationManifest({ tenantId: principal?.tenantId ?? 'preview-tenant', workspaceId: principal?.workspaceId ?? 'preview-workspace' })
    }),
  }),
  profileToolkit: createRouter({
    // Authority states travel in the result; scope always comes from current membership.
    projection: publicQuery.input(z.enum(["personal", "organization"])).query(({ ctx, input }) => {
      ctx.resHeaders.set("Cache-Control", "private, no-store");
      return getProfileToolkitProjection(ctx.req, input, ctx.membership);
    }),
  }),
  identity: createRouter({ configuration: publicQuery.query(() => oneAuthConfiguration()), discovery: publicQuery.query(() => observeOneAuthDiscovery()) }),
  onboarding: createRouter({
    // With the Platform database, a plan is frozen only under the verified
    // token's tenant and workspace; a refusal is an HTTP error.
    plan: publicQuery.input(onboardingSchema).mutation(async ({ ctx, input }) => {
      try {
        return await freezeOnboardingPlan(input, ctx.req);
      } catch (error) {
        if (error instanceof OnboardingPlanRefusal) throw new TRPCError({ code: onboardingErrors[error.status], message: error.reason, cause: error });
        throw error;
      }
    }),
    // Public and keyed by plan hash; provisioning details are shown only to the
    // workspace's own signed-in principal, so the answer is never cached.
    readiness: publicQuery.input(z.object({ planHash: z.string().startsWith("sha256:") })).query(async ({ ctx, input }) => {
      ctx.resHeaders.set("Cache-Control", "private, no-store");
      return getOnboardingReadiness(input.planHash, ctx.req, ctx.onboarding);
    }),
    // Pre-provisioning states (no identity, profile or scope match, no adapter)
    // stay results; a refusal from configured provisioning is an HTTP error.
    provision: publicQuery.input(z.object({ planHash: z.string().startsWith("sha256:") })).mutation(async ({ ctx, input }) => {
      const result = await provisionOnboarding(input.planHash, ctx.req, ctx.onboarding);
      if ("status" in result && result.status !== undefined) throw new TRPCError({ code: onboardingErrors[result.status], message: result.reason });
      return result;
    }),
  }),
});
