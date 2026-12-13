import type { GovernedActionPlan, GovernedExecutionResult, TenantConnectorBinding } from '../../../../contracts/governed-execution'
import { reviewableActionInput } from '../../../../packages/contracts/src/approval-workflow'

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const digest = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)
const stages = ['proposal', 'approved', 'rejected', 'executing', 'verifying_readback', 'reconciled', 'readback_failed', 'execution_failed']
const operations = ['connector.binding.suspend', 'connector.binding.activate', 'account.health.update', 'marketplace.connection.publish', 'cloudflare.worker.subdomain.set', 'cloudflare.pages.deployment.retry', 'cloudflare.pages.deployment.rollback']

export class GovernedRequestError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status: number) { super(code); this.name = 'GovernedRequestError'; this.code = code; this.status = status }
}

function plan(value: unknown): GovernedActionPlan {
  if (!object(value) || !digest(value.planHash) ||
    !['tenantId', 'workspaceId', 'bindingId', 'operation', 'capabilityId', 'correlationId', 'createdBy', 'createdAt', 'updatedAt'].every(key => typeof value[key] === 'string' && value[key]) ||
    !stages.includes(String(value.state)) || !operations.includes(String(value.operation)) || value.capabilityId !== value.operation ||
    !Number.isFinite(Date.parse(String(value.createdAt))) || !Number.isFinite(Date.parse(String(value.updatedAt))) ||
    !object(value.payload) || !object(value.expectedState) || reviewableActionInput(value.payload) === undefined || reviewableActionInput(value.expectedState) === undefined) {
    throw new GovernedRequestError('plan_not_reviewable', 502)
  }
  return value as unknown as GovernedActionPlan
}

export function createGovernedClient(options: { baseUrl?: string; getSessionToken: () => Promise<string | null>; fetch?: typeof globalThis.fetch }) {
  const base = (options.baseUrl ?? '').replace(/\/$/, '')
  async function request(path: string, body?: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const token = await options.getSessionToken()
    if (!token) throw new GovernedRequestError('one_auth_required', 401)
    const response = await (options.fetch ?? globalThis.fetch)(`${base}/api/governed-execution${path}`, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const value: unknown = await response.json().catch(() => null)
    if (!response.ok) throw new GovernedRequestError(object(value) && typeof value.reason === 'string' ? value.reason : 'governed_request_failed', response.status)
    if (!object(value)) throw new GovernedRequestError('governed_response_invalid', 502)
    return value
  }
  function execution(value: Record<string, unknown>, expectedHash: string): GovernedExecutionResult {
    if (value.planHash !== expectedHash || !object(value.receipt) || value.receipt.planHash !== expectedHash ||
      !stages.includes(String(value.state)) || value.receipt.stage !== value.state ||
      (value.state === 'reconciled' && (!object(value.receipt.providerReceipt) || !object(value.receipt.independentReadback) || typeof value.receipt.canonicalVersion !== 'string' || !value.receipt.canonicalVersion))) {
      throw new GovernedRequestError('execution_response_invalid', 502)
    }
    return value as unknown as GovernedExecutionResult
  }
  return {
    async bindings(signal?: AbortSignal): Promise<TenantConnectorBinding[]> {
      const value = await request('/bindings', undefined, signal)
      if (!Array.isArray(value.bindings) || value.bindings.some(binding => !object(binding) || typeof binding.id !== 'string' || typeof binding.providerId !== 'string')) {
        throw new GovernedRequestError('bindings_response_invalid', 502)
      }
      return value.bindings as TenantConnectorBinding[]
    },
    async prepare(input: { bindingId: string; accountId: string; objective: string }, signal?: AbortSignal) {
      const value = await request('/proposals', {
        bindingId: input.bindingId, operation: 'connector.binding.suspend',
        payload: { accountId: input.accountId, intent: input.objective }, expectedState: { state: 'suspended' }, intent: input.objective,
      }, signal)
      if (value.state !== 'approval_required' || value.dispatched !== false) throw new GovernedRequestError('proposal_response_invalid', 502)
      return plan(value.plan)
    },
    async review(planHash: string, signal?: AbortSignal) {
      if (!digest(planHash)) throw new GovernedRequestError('plan_not_reviewable', 400)
      const value = await request(`/plans/${encodeURIComponent(planHash)}`, undefined, signal)
      const saved = plan(value.plan)
      if (saved.planHash !== planHash) throw new GovernedRequestError('reviewed_plan_mismatch', 502)
      return saved
    },
    async approve(reviewedPlan: GovernedActionPlan, auditReason: string, signal?: AbortSignal) {
      plan(reviewedPlan)
      const value = await request(`/approvals/${encodeURIComponent(reviewedPlan.planHash)}`, {
        auditReason: auditReason.trim(), reviewedPlanHash: reviewedPlan.planHash,
      }, signal)
      return execution(value, reviewedPlan.planHash)
    },
    async reject(reviewedPlan: GovernedActionPlan, auditReason: string, signal?: AbortSignal) {
      plan(reviewedPlan)
      const value = await request(`/approvals/${encodeURIComponent(reviewedPlan.planHash)}/reject`, {
        auditReason: auditReason.trim(), reviewedPlanHash: reviewedPlan.planHash,
      }, signal)
      // A rejection never reaches the provider; anything else is not a rejection.
      if (value.state !== 'rejected' || value.dispatched !== false || value.planHash !== reviewedPlan.planHash) {
        throw new GovernedRequestError('rejection_response_invalid', 502)
      }
      return { state: 'rejected' as const, planHash: reviewedPlan.planHash, dispatched: false as const }
    },
    async readback(planHash: string, signal?: AbortSignal) {
      const value = await request(`/receipts/${encodeURIComponent(planHash)}/readback`, {}, signal)
      return execution(value, planHash)
    },
  }
}

export type GovernedClient = ReturnType<typeof createGovernedClient>
