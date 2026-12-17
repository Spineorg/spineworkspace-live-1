import { z } from 'zod'
import { createRouter, publicQuery } from './middleware'
import { getServiceManagementInventory, probeServices } from './services/service-management'
import { executeCloudflareAction, getCloudflareInventory, planCloudflareAction } from './services/cloudflare'
import { delegateModelTask, getModelDelegation, getModelDelegationCatalog, listModelDelegations } from './services/model-delegation'
import { resolveOneAuthPrincipal } from './services/one-auth'

const profileSchema = z.enum(['development', 'customer_zero', 'external'])
const cloudflareActionSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('cloudflare.worker.subdomain.set'), scriptName: z.string().trim().min(1).max(120), enabled: z.boolean() }),
  z.object({ operation: z.enum(['cloudflare.pages.deployment.retry', 'cloudflare.pages.deployment.rollback']), projectName: z.string().trim().min(1).max(120), deploymentId: z.string().trim().min(1).max(160) }),
])
const modelDelegationSchema = z.object({
  agentId: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(8_000),
  contextRevision: z.number().int().min(1).max(1_000_000).optional(),
  preferredModel: z.string().trim().min(1).max(120).optional(),
})

export const appRouter = createRouter({
  platform: createRouter({
    serviceManagement: createRouter({
      inventory: publicQuery.query(() => getServiceManagementInventory()),
      probe: publicQuery.input(z.object({ serviceId: z.string().trim().min(1).max(80).optional() })).mutation(({ input }) => probeServices(input.serviceId)),
    }),
    cloudflare: createRouter({
      inventory: publicQuery.query(({ ctx }) => getCloudflareInventory(ctx.req)),
      plan: publicQuery.input(cloudflareActionSchema).mutation(async ({ ctx, input }) => {
        const { principal, reason } = await resolveOneAuthPrincipal(ctx.req)
        if (!principal?.tenantId || !principal.workspaceId) return { state: 'authorization_required', reason, dispatched: false, readback: 'not_observed' }
        return planCloudflareAction({ tenantId: principal.tenantId, workspaceId: principal.workspaceId }, principal, input)
      }),
      execute: publicQuery.input(z.object({ planHash: z.string().startsWith('sha256:'), auditReason: z.string().trim().min(3).max(500) })).mutation(async ({ ctx, input }) => {
        const { principal, reason } = await resolveOneAuthPrincipal(ctx.req)
        if (!principal?.tenantId || !principal.workspaceId) return { state: 'authorization_required', reason, readback: 'not_observed' }
        return executeCloudflareAction({ tenantId: principal.tenantId, workspaceId: principal.workspaceId }, principal, input.planHash, input.auditReason)
      }),
    }),
    modelDelegation: createRouter({
      catalog: publicQuery.input(z.object({ profile: profileSchema.optional() })).query(({ input }) => getModelDelegationCatalog(input.profile ?? 'development')),
      delegate: publicQuery.input(modelDelegationSchema).mutation(({ ctx, input }) => delegateModelTask(ctx.req, input)),
      list: publicQuery.input(z.object({ limit: z.number().int().min(1).max(100).optional() })).query(({ ctx, input }) => listModelDelegations(ctx.req, input.limit)),
      get: publicQuery.input(z.object({ id: z.string().trim().min(1).max(120) })).query(({ ctx, input }) => getModelDelegation(ctx.req, input.id)),
    }),
  }),
})

export type AppRouter = typeof appRouter
