import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { roleDomains } from '../../../../contracts/role-domains'
import { workbenchCors } from '../lib/workbench-cors'
import { scopeFor } from './governed-execution'
import type { ExecutionAuthorityOptions } from '../services/execution-authority'
import { getOrganizationMemoryProjection } from '../services/organization-memory'
import {
  approveGovernedAction,
  getExecutionReceipt,
  getGovernedPlan,
  listGovernedPlans,
  listTenantBindings,
  prepareGovernedAction,
  rejectGovernedAction,
} from '../services/governed-execution'
import { getTwinContext } from '../services/ingestion'
import { listPublishedListings } from '../services/marketplace-onboarding'
import { getCompiledIndex } from '../services/marketplace'

const askBodySchema = z.object({
  op: z.literal('ask'),
  prompt: z.string().trim().min(1).max(2000),
})

const governedOperations = [
  'connector.binding.suspend',
  'connector.binding.activate',
  'account.health.update',
  'marketplace.connection.publish',
  'cloudflare.worker.subdomain.set',
  'cloudflare.pages.deployment.retry',
  'cloudflare.pages.deployment.rollback',
] as const

const proposeBodySchema = z.object({
  op: z.literal('propose'),
  bindingId: z.string().trim().min(1).max(160),
  operation: z.enum(governedOperations),
  intent: z.string().trim().min(1).max(500).optional(),
  payload: z.record(z.string(), z.unknown()),
  expectedState: z.record(z.string(), z.unknown()),
})

const decideBodySchema = z.object({
  op: z.literal('decide'),
  planHash: z.string().trim().min(1).max(160),
  decision: z.enum(['approve', 'reject']),
  auditReason: z.string().trim().min(3).max(1000),
  reviewedPlanHash: z.string().trim().min(1).max(160).optional(),
})

const postBodySchema = z.discriminatedUnion('op', [askBodySchema, proposeBodySchema, decideBodySchema])

const leastPrivilegedRole = 'Team Member'

/** The member's stored business role selects Workbench domains. An absent or
 * unknown business role gets the least-privileged projection, never Founder. */
function workbenchRole(scope: { businessRole?: string | null }) {
  const businessRole = scope.businessRole
  return typeof businessRole === 'string' && Object.hasOwn(roleDomains, businessRole) ? businessRole : leastPrivilegedRole
}

function authFailure(c: Context, error: { error: string; status?: 401 | 403 | 503 }) {
  const status = error.status ?? (error.error === 'one_auth_not_configured' ? 503 : 401)
  const state = status === 503 ? 'configuration_required' : status === 403 ? 'forbidden' : 'authentication_required'
  return c.json({ state, reason: error.error }, status)
}

function handleError(c: Context, err: unknown) {
  const reason = err instanceof Error ? err.message : 'workbench_request_failed'
  const status = reason === 'plan_not_found' || reason === 'binding_not_found'
    ? 404
    : reason === 'plan_not_approvable' || reason === 'plan_hash_conflict' || reason === 'receipt_scope_conflict'
      ? 409
      : reason === 'binding_not_authorized' || reason === 'binding_operation_mismatch' || reason === 'sample_evidence_not_authorized' || reason === 'plan_review_mismatch'
        ? 403
        : reason.startsWith('readback_plan_invalid:')
          ? 400
          : 503
  return c.json({ state: 'failed', reason }, status)
}

export function createWorkbenchSessionRoutes(authorityOptions?: ExecutionAuthorityOptions) {
  const routes = new Hono()
  routes.use('*', workbenchCors)

  routes.get('/', async c => {
    const scope = await scopeFor(c.req.raw, authorityOptions)
    if ('error' in scope) {
      // An unconfigured or unavailable membership authority is not a signed-out user.
      if (scope.error === 'one_auth_not_configured' || scope.status === 503) {
        return c.json({ state: 'configuration_required', authenticated: false, reason: scope.error }, 503)
      }
      if (scope.status === 403) {
        return c.json({ state: 'forbidden', authenticated: false, reason: scope.error }, 403)
      }
      return c.json({ state: 'signed_out', authenticated: false })
    }
    const role = workbenchRole(scope)
    return c.json({
      state: 'authenticated',
      authenticated: true,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      actor: scope.actor,
      role,
      membershipRole: scope.role ?? null,
      permittedDomains: roleDomains[role],
    })
  })

  return routes
}

export function createWorkbenchBffRoutes(authorityOptions?: ExecutionAuthorityOptions) {
  const routes = new Hono()
  routes.use('*', workbenchCors)

  routes.get('/', async c => {
    const scope = await scopeFor(c.req.raw, authorityOptions)
    if ('error' in scope) return authFailure(c, scope)

    const op = (c.req.query('op') ?? 'bootstrap').trim().toLowerCase()
    try {
      if (op === 'bootstrap') {
        const [projection, bindings, plans] = await Promise.all([
          getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: scope.actor }),
          listTenantBindings(scope.tenantId, scope.workspaceId),
          listGovernedPlans(scope.tenantId, scope.workspaceId),
        ])
        const role = workbenchRole(scope)
        return c.json({
          op: 'bootstrap',
          state: 'observed',
          scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actor: scope.actor },
          role,
          membershipRole: scope.role ?? null,
          permittedDomains: roleDomains[role],
          organization: projection.profile,
          revision: projection.revision,
          lastEventHash: projection.recentEvents[0]?.planHash ?? null,
          counts: {
            bindings: bindings.length,
            pendingApprovals: plans.filter(p => p.state === 'proposal').length,
            discoverableCatalog: getCompiledIndex().profiles.find(p => p.profile === 'development')?.discoverable ?? 0,
          },
        })
      }

      if (op === 'canvas') {
        const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: scope.actor })
        return c.json({
          op: 'canvas',
          state: 'observed',
          scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actor: scope.actor },
          projection,
        })
      }

      if (op === 'connections') {
        const [bindings, listings] = await Promise.all([
          listTenantBindings(scope.tenantId, scope.workspaceId),
          listPublishedListings().catch(() => []),
        ])
        // Never expose vault credential references to browser callers.
        const sanitizedBindings = bindings.map(b => ({
          id: b.id,
          providerId: b.providerId,
          subjectType: b.subjectType,
          transport: b.transport,
          capabilityId: b.capabilityId,
          lifecycleStage: b.lifecycleStage,
          readbackState: b.readbackState,
        }))
        return c.json({
          op: 'connections',
          state: 'observed',
          scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actor: scope.actor },
          browserDirectAccess: false,
          integrations: sanitizedBindings,
          mcpPool: {
            listingCount: listings.length,
            boundCount: sanitizedBindings.filter(b => b.transport === 'mcp').length,
            compiledCatalog: getCompiledIndex(),
          },
          hosts: sanitizedBindings.filter(b => b.transport === 'mcp').map(b => ({
            bindingId: b.id,
            providerId: b.providerId,
            lifecycleStage: b.lifecycleStage,
          })),
        })
      }

      if (op === 'execution') {
        const planHash = (c.req.query('id') ?? '').trim()
        if (!planHash) return c.json({ state: 'invalid_params', reason: 'execution_id_required' }, 400)
        const [plan, receipt] = await Promise.all([
          getGovernedPlan(scope, planHash),
          getExecutionReceipt(scope, planHash),
        ])
        if (!plan) return c.json({ state: 'not_found', reason: 'plan_not_found' }, 404)
        return c.json({
          op: 'execution',
          state: 'observed',
          plan,
          receipt,
        })
      }

      return c.json({ state: 'invalid_params', reason: 'unsupported_workbench_op' }, 400)
    } catch (err) {
      return handleError(c, err)
    }
  })

  routes.post('/', bodyLimit({ maxSize: 64 * 1024, onError: c => c.body(null, 413) }), async c => {
    const scope = await scopeFor(c.req.raw, authorityOptions)
    if ('error' in scope) return authFailure(c, scope)

    const parsed = postBodySchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({
        state: 'invalid_params',
        issues: parsed.error.issues.map(issue => ({ path: issue.path, message: issue.message })),
      }, 400)
    }

    try {
      if (parsed.data.op === 'ask') {
        const context = await getTwinContext(scope)
        return c.json({
          op: 'ask',
          state: 'observed',
          readOnly: true,
          canonicalWrite: false,
          prompt: parsed.data.prompt,
          context,
        })
      }

      if (parsed.data.op === 'propose') {
        const prepared = await prepareGovernedAction({
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
          bindingId: parsed.data.bindingId,
          operation: parsed.data.operation,
          intent: parsed.data.intent ?? `Workbench proposal: ${parsed.data.operation}`,
          payload: parsed.data.payload,
          expectedState: parsed.data.expectedState,
          createdBy: scope.actor,
        }, c.req.raw, authorityOptions)
        return c.json({
          op: 'propose',
          state: 'proposal',
          plan: prepared.plan,
          readbackRequired: true,
        }, 201)
      }

      // op === 'decide'
      const existing = await getGovernedPlan(scope, parsed.data.planHash)
      if (!existing) return c.json({ state: 'not_found', reason: 'plan_not_found' }, 404)
      if (existing.state !== 'proposal') {
        return c.json({ state: 'conflict', reason: 'plan_not_approvable', currentState: existing.state }, 409)
      }

      if (parsed.data.decision === 'reject') {
        const rejected = await rejectGovernedAction(
          scope,
          parsed.data.planHash,
          parsed.data.auditReason,
          scope.actor,
          c.req.raw,
          authorityOptions,
          parsed.data.reviewedPlanHash,
        )
        return c.json({ op: 'decide', decision: 'reject', ...rejected })
      }

      const approved = await approveGovernedAction(
        scope,
        parsed.data.planHash,
        parsed.data.auditReason,
        scope.actor,
        c.req.raw,
        authorityOptions,
        parsed.data.reviewedPlanHash,
      )
      return c.json({ op: 'decide', decision: 'approve', ...approved })
    } catch (err) {
      return handleError(c, err)
    }
  })

  return routes
}
