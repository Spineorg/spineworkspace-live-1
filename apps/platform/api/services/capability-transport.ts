import { createHash } from 'node:crypto'
import type { GovernedOperation } from '../../../../contracts/governed-execution'
import { isGovernedExecutionPreview } from '../lib/governed-preview'

export type CapabilityPrepareContext = {
  tenantId: string
  workspaceId: string
  bindingId: string
  operation: GovernedOperation
  payload: Record<string, unknown>
}
type CapabilityPrepareInput = {
  capabilityId: string
  intent: string
  expectedState: Record<string, unknown>
  context?: CapabilityPrepareContext
}

export type CapabilityTransport = {
  prepare: (input: CapabilityPrepareInput) => Promise<{ planHash: string; correlationId?: string }>
  approve: (planHash: string, auditReason: string) => Promise<unknown>
  read: (entityId: string, bindingId?: string) => Promise<unknown>
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function preparedPlan(payload: unknown): { planHash: string; correlationId?: string } {
  if (!plainRecord(payload)) throw new Error('provider_prepare_invalid')
  const failureStates = ['failed', 'error', 'rejected', 'denied', 'configuration_required', 'authentication_required', 'invalid_params', 'not_found', 'unavailable']
  if (Object.hasOwn(payload, 'error') || Object.hasOwn(payload, 'errors') || payload.isError === true || payload.ok === false || payload.success === false ||
    (typeof payload.state === 'string' && failureStates.includes(payload.state)) || (typeof payload.status === 'string' && failureStates.includes(payload.status))) {
    throw new Error('provider_prepare_rejected')
  }
  const identifiers = ['planHash', 'execution_plan_ref'].filter(key => Object.hasOwn(payload, key))
  if (!identifiers.length) throw new Error('provider_plan_hash_missing')
  if (identifiers.some(key => typeof payload[key] !== 'string' || !(payload[key] as string).trim())) throw new Error('provider_prepare_invalid')
  const planHash = payload[identifiers[0]] as string
  // This governed adapter persists an approved plan digest, not an opaque MCP
  // reference. Reject incompatible providers before approval or dispatch.
  if (!/^sha256:[a-f0-9]{64}$/.test(planHash)) throw new Error('provider_plan_hash_invalid')
  if (identifiers.some(key => payload[key] !== planHash)) throw new Error('provider_prepare_invalid')
  if (Object.hasOwn(payload, 'correlationId') && (typeof payload.correlationId !== 'string' || !payload.correlationId.trim())) throw new Error('provider_prepare_invalid')
  return { planHash, ...(Object.hasOwn(payload, 'correlationId') ? { correlationId: payload.correlationId as string } : {}) }
}

class McpGatewayTransport implements CapabilityTransport {
  private readonly baseUrl: string
  private readonly bearer: string | null

  constructor(baseUrl: string, bearer: string | null) {
    this.baseUrl = baseUrl
    this.bearer = bearer
  }

  private async call(tool: string, args: Record<string, unknown>) {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
    if (this.bearer) headers.authorization = `Bearer ${this.bearer}`
    const response = await fetch(`${this.baseUrl}/api/v1/spine-network/tools/${encodeURIComponent(tool)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ arguments: args }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`provider_${response.status}`)
    return response.json()
  }

  async prepare(input: CapabilityPrepareInput) {
    const result = await this.call('prepare_action', {
      capability_id: input.capabilityId,
      intent: input.intent,
      input: { expectedState: input.expectedState, ...(input.context ? { context: input.context } : {}) },
    })
    return preparedPlan(result)
  }

  approve(planHash: string, auditReason: string) {
    return this.call('approve_action', { execution_plan_ref: planHash, review_notes: auditReason })
  }

  read(entityId: string) {
    return this.call('get_entity_detail', { entity_id: entityId })
  }
}

class PreviewTransport implements CapabilityTransport {
  // Preview changes are kept per binding so one connection's sample change never leaks into another's readback.
  // A read that names no binding sees the latest change, as before; a plan prepared without a binding context applies to every binding.
  private readonly changes = new Map<string, Record<string, unknown>>()
  private latest: Record<string, unknown> = {}
  private readonly plans = new Map<string, { bindingId?: string; intent: string; expectedState: Record<string, unknown> }>()

  async prepare(input: CapabilityPrepareInput) {
    const planHash = `sha256:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`
    this.plans.set(planHash, { bindingId: input.context?.bindingId, intent: input.intent, expectedState: structuredClone(input.expectedState) })
    return { planHash, correlationId: `preview_${planHash.slice(7, 15)}` }
  }

  async approve(planHash: string) {
    const plan = this.plans.get(planHash)
    if (!plan) throw new Error('plan_not_found')
    const key = plan.bindingId ?? ''
    this.changes.set(key, { ...this.changes.get(key), ...plan.expectedState })
    this.latest = { ...this.latest, ...plan.expectedState }
    return { state: 'executed_unverified', planHash, dispatched: true, evidence: 'development_sample' }
  }

  async read(entityId: string, bindingId?: string) {
    const change = bindingId === undefined ? this.latest : { ...this.changes.get(''), ...this.changes.get(bindingId) }
    return { state: 'observed', entity: { id: entityId, healthScore: 48, renewalRisk: 'high', state: 'active', ...change }, evidence: 'development_sample' }
  }
}

const previewTransport = new PreviewTransport()

export function createCapabilityTransport(request?: Request): CapabilityTransport {
  if (isGovernedExecutionPreview()) return previewTransport
  const baseUrl = process.env.SPINE_GATEWAY_URL?.replace(/\/$/, '')
  if (!baseUrl || (process.env.NODE_ENV === 'production' && !baseUrl.startsWith('https://'))) throw new Error('capability_transport_unavailable')
  const bearer = request?.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null
  return new McpGatewayTransport(baseUrl, bearer)
}

export function providerRecord(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {}
  const value = payload as Record<string, unknown>
  if (value.entity && typeof value.entity === 'object') return value.entity as Record<string, unknown>
  if (value.record && typeof value.record === 'object') return value.record as Record<string, unknown>
  if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) {
    const data = value.data as Record<string, unknown>
    if (data.entity && typeof data.entity === 'object') return data.entity as Record<string, unknown>
    if (data.record && typeof data.record === 'object') return data.record as Record<string, unknown>
    return data
  }
  return value
}
