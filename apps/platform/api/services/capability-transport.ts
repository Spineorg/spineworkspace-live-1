import { createHash } from 'node:crypto'

export type CapabilityTransport = {
  prepare: (input: { capabilityId: string; bindingId: string; intent: string; expectedState: Record<string, unknown> }) => Promise<{ planHash: string; correlationId?: string }>
  approve: (planHash: string, auditReason: string) => Promise<unknown>
  read: (entityId: string, bindingId?: string) => Promise<unknown>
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

  async prepare(input: { capabilityId: string; bindingId: string; intent: string; expectedState: Record<string, unknown> }) {
    const result = await this.call('prepare_action', { capability_id: input.capabilityId, intent: input.intent, input: { bindingId: input.bindingId, expectedState: input.expectedState } }) as { planHash?: string; execution_plan_ref?: string; correlationId?: string }
    const planHash = result.planHash || result.execution_plan_ref
    if (!planHash) throw new Error('provider_plan_hash_missing')
    return { planHash, correlationId: result.correlationId }
  }

  approve(planHash: string, auditReason: string) {
    return this.call('approve_action', { execution_plan_ref: planHash, review_notes: auditReason })
  }

  read(entityId: string) {
    return this.call('get_entity_detail', { entity_id: entityId })
  }
}

class PreviewTransport implements CapabilityTransport {
  private readonly changes = new Map<string, Record<string, unknown>>()
  private readonly plans = new Map<string, { bindingId: string; intent: string; expectedState: Record<string, unknown> }>()

  async prepare(input: { capabilityId: string; bindingId: string; intent: string; expectedState: Record<string, unknown> }) {
    const planHash = `sha256:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`
    this.plans.set(planHash, { bindingId: input.bindingId, intent: input.intent, expectedState: input.expectedState })
    return { planHash, correlationId: `preview_${planHash.slice(7, 15)}` }
  }

  async approve(planHash: string) {
    const plan = this.plans.get(planHash)
    if (!plan) throw new Error('plan_not_found')
    this.changes.set(plan.bindingId, { ...this.changes.get(plan.bindingId), ...plan.expectedState })
    return { state: 'executed_unverified', planHash, dispatched: true, evidence: 'development_sample' }
  }

  async read(entityId: string, bindingId = entityId) {
    return { state: 'observed', entity: { id: entityId, healthScore: 48, renewalRisk: 'high', state: 'active', ...this.changes.get(bindingId) }, evidence: 'development_sample' }
  }
}

const previewTransport = new PreviewTransport()

export function createCapabilityTransport(request?: Request): CapabilityTransport {
  if (process.env.GOVERNED_EXECUTION_PREVIEW === '1' && process.env.NODE_ENV !== 'production' && process.env.REPLIT_DEPLOYMENT !== '1') return previewTransport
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
