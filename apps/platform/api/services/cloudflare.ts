import { createHash, randomUUID } from 'node:crypto'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { resolveOneAuthPrincipal } from './one-auth'
import type { RuntimePrincipal } from '../../contracts/marketplace-bindings/runtime-binding.mjs'
import type { CloudflareActionExecutionResult, CloudflareActionInput, CloudflareActionPlanResult, CloudflareConnectionState, CloudflareInventory, CloudflareResource, CloudflareResourceGroup, CloudflareResourceKind } from '../../../../contracts/cloudflare'
import type { GovernedActionPlan, GovernedExecutionReceipt, GovernedOperation } from '../../../../contracts/governed-execution'

type FetchImplementation = typeof fetch
type ApiResult = { result: unknown; resultInfo?: Record<string, unknown> }

class CloudflareApiError extends Error {
  readonly category: 'authentication' | 'permission' | 'entitlement' | 'rate_limit' | 'schema' | 'network'
  readonly httpStatus: number | null
  readonly retryAfter: string | null

  constructor(category: 'authentication' | 'permission' | 'entitlement' | 'rate_limit' | 'schema' | 'network', httpStatus: number | null, retryAfter: string | null = null) {
    super(`cloudflare_${category}`)
    this.category = category
    this.httpStatus = httpStatus
    this.retryAfter = retryAfter
  }
}

const apiRoot = process.env.CLOUDFLARE_API_BASE_URL?.replace(/\/$/, '') || 'https://api.cloudflare.com/client/v4'

function cloudflareCredentials() {
  return {
    token: process.env.CLOUDFLARE_API_TOKEN?.trim() || null,
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || null,
  }
}

function errorForStatus(status: number, retryAfter: string | null) {
  if (status === 401) return new CloudflareApiError('authentication', status)
  if (status === 403) return new CloudflareApiError('permission', status)
  if (status === 429) return new CloudflareApiError('rate_limit', status, retryAfter)
  if (status === 402 || status === 409 || status === 422) return new CloudflareApiError('entitlement', status)
  return new CloudflareApiError('schema', status)
}

async function requestCloudflare(fetchImpl: FetchImplementation, path: string, init: RequestInit = {}): Promise<ApiResult> {
  const { token } = cloudflareCredentials()
  if (!token) throw new CloudflareApiError('authentication', null)
  const scopedPath = path.startsWith('/user/') || path.startsWith('/zones') ? path : `/accounts/${cloudflareCredentials().accountId ?? ''}${path}`
  const url = new URL(`${apiRoot}${scopedPath}`)
  let response: Response
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    throw new CloudflareApiError('network', null)
  }
  const retryAfter = response.headers.get('retry-after')
  const text = (await response.text()).slice(0, 2_000_000)
  let payload: { success?: boolean; result?: unknown; result_info?: Record<string, unknown>; errors?: unknown } = {}
  try { payload = JSON.parse(text) as typeof payload } catch { /* handled as a schema failure below */ }
  if (!response.ok || payload.success === false) throw errorForStatus(response.status, retryAfter)
  if (!Object.keys(payload).length) throw new CloudflareApiError('schema', response.status)
  return { result: payload.result, resultInfo: payload.result_info }
}

function connectionState(error: unknown): CloudflareConnectionState {
  if (error instanceof CloudflareApiError) {
    if (error.category === 'authentication') return 'authentication_failed'
    if (error.category === 'permission' || error.category === 'entitlement') return 'permission_denied'
    if (error.category === 'rate_limit') return 'rate_limited'
  }
  return 'unavailable'
}

export async function verifyCloudflareConnection(fetchImpl: FetchImplementation = fetch): Promise<{ state: CloudflareConnectionState; observedAt: string | null; retryAfter: string | null }> {
  const { token, accountId } = cloudflareCredentials()
  if (!token || !accountId) return { state: 'not_configured', observedAt: null, retryAfter: null }
  try {
    await requestCloudflare(fetchImpl, '/user/tokens/verify')
    return { state: 'verified', observedAt: new Date().toISOString(), retryAfter: null }
  } catch (error) {
    return { state: connectionState(error), observedAt: new Date().toISOString(), retryAfter: error instanceof CloudflareApiError ? error.retryAfter : null }
  }
}

function resourcesFromResult(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result.filter(item => item && typeof item === 'object') as Record<string, unknown>[]
  if (result && typeof result === 'object' && Array.isArray((result as { items?: unknown }).items)) return ((result as { items: unknown[] }).items).filter(item => item && typeof item === 'object') as Record<string, unknown>[]
  return []
}

function resource(kind: CloudflareResourceKind, value: Record<string, unknown>): CloudflareResource {
  const text = (value: unknown, fallback = 'not_declared') => typeof value === 'string' && value ? value : fallback
  if (kind === 'workers') return { id: text(value.id, text(value.name)), name: text(value.name, text(value.id)), state: 'listed', summary: `Worker script · ${text(value.usage_model, 'usage model not declared')}` }
  if (kind === 'pages') {
    const deployment = value.latest_deployment && typeof value.latest_deployment === 'object' ? value.latest_deployment as Record<string, unknown> : null
    const stage = deployment?.latest_stage && typeof deployment.latest_stage === 'object' ? deployment.latest_stage as Record<string, unknown> : null
    return { id: text(value.name, text(value.id)), name: text(value.name, text(value.id)), state: text(stage?.name, 'project'), summary: `Pages · production branch ${text(value.production_branch)}` }
  }
  if (kind === 'd1') return { id: text(value.id, text(value.name)), name: text(value.name, text(value.id)), state: 'listed', summary: `D1 database · ${text(value.version, 'version not declared')}` }
  if (kind === 'kv') return { id: text(value.id), name: text(value.title, text(value.id)), state: 'listed', summary: 'Workers KV namespace' }
  if (kind === 'r2') return { id: text(value.name), name: text(value.name), state: 'listed', summary: `R2 bucket · ${text(value.location, 'location not declared')}` }
  if (kind === 'queues') return { id: text(value.queue_id, text(value.id, text(value.name))), name: text(value.name, text(value.queue_name, text(value.id))), state: 'listed', summary: 'Cloudflare Queue' }
  if (kind === 'vectorize') return { id: text(value.name), name: text(value.name), state: 'listed', summary: `Vectorize · ${text(value.dimension, '?')} dimensions · ${text(value.metric, 'metric not declared')}` }
  const plan = value.plan && typeof value.plan === 'object' ? value.plan as Record<string, unknown> : null
  if (kind === 'zones') return { id: text(value.id, text(value.name)), name: text(value.name, text(value.id)), state: text(value.status, 'listed'), summary: `Zone · ${text(plan?.name, 'plan not declared')}` }
  const id = text(value.id ?? value.uid ?? value.name ?? value.bucket_name ?? value.queue_id)
  const name = text(value.name ?? value.title ?? value.filename ?? value.uid ?? value.bucket_name, id)
  const latestStage = value.latest_stage && typeof value.latest_stage === 'object' ? value.latest_stage as Record<string, unknown> : null
  const state = text(value.status ?? value.state ?? value.stage ?? latestStage?.name, 'listed')
  return { id, name, state, summary: `${groupDefinitions[kind].label}${kind === 'secrets-store' || kind === 'turn-server' ? ' · metadata only' : ''}` }
}

type CloudflareGroupDefinition = { label: string; path: string | null; reason?: string; zonePath?: (zoneId: string) => string }

const groupDefinitions: Record<CloudflareResourceKind, CloudflareGroupDefinition> = {
  workers: { label: 'Workers scripts', path: '/workers/scripts' },
  pages: { label: 'Pages projects', path: '/pages/projects' },
  observability: { label: 'Workers observability issues', path: '/workers/observability/issues' },
  'workers-for-platforms': { label: 'Workers for Platforms dispatch namespaces', path: '/workers/dispatch/namespaces' },
  containers: { label: 'Container applications', path: '/containers/applications' },
  'durable-objects': { label: 'Durable Object namespaces', path: '/workers/durable_objects/namespaces' },
  workflows: { label: 'Workflows', path: '/workflows' },
  'browser-rendering': { label: 'Browser Rendering sessions and crawls', path: null, reason: 'resource_id_required' },
  vpc: { label: 'VPC and private networking', path: null, reason: 'not_enumerated' },
  'email-service': { label: 'Email Routing rules', path: null, reason: 'zone_required', zonePath: zoneId => `/zones/${encodeURIComponent(zoneId)}/email/routing/rules` },
  'workers-plans': { label: 'Workers plans and subscriptions', path: null, reason: 'zone_required', zonePath: zoneId => `/zones/${encodeURIComponent(zoneId)}/available_plans` },
  flagship: { label: 'Flagship solution packaging', path: null, reason: 'not_api_resource' },
  models: { label: 'Workers AI model catalog', path: '/ai/models/search' },
  'workers-ai': { label: 'Workers AI inference runtime', path: null, reason: 'not_enumerated' },
  'ai-gateway': { label: 'AI Gateways', path: '/ai-gateway/gateways' },
  'mcp-portals': { label: 'MCP portals', path: '/access/ai-controls/mcp/portals' },
  vectorize: { label: 'Vectorize indexes', path: '/vectorize/v2/indexes' },
  'ai-search': { label: 'AI Search instances', path: '/ai-search/instances' },
  agents: { label: 'Agent traces', path: '/workers/observability/agents/traces' },
  r2: { label: 'R2 buckets', path: '/r2/buckets' },
  hyperdrive: { label: 'Hyperdrive configurations', path: '/hyperdrive/configs' },
  kv: { label: 'KV namespaces', path: '/storage/kv/namespaces' },
  d1: { label: 'D1 databases', path: '/d1/database' },
  artifacts: { label: 'Artifacts namespaces', path: '/artifacts/namespaces' },
  'analytics-engine': { label: 'Workers Analytics Engine', path: null, reason: 'query_required' },
  'basin-catalog': { label: 'Basin catalogs', path: '/basin-catalog' },
  'basin-pipelines': { label: 'Basin pipelines and streams', path: '/pipelines/v1/streams' },
  'k2-streams': { label: 'K2 streams', path: '/k2/streams' },
  'secrets-store': { label: 'Secrets Store metadata', path: '/secrets_store/stores' },
  images: { label: 'Cloudflare Images', path: '/images/v1' },
  'stream-videos': { label: 'Stream videos', path: '/stream' },
  'stream-live-inputs': { label: 'Stream live inputs', path: '/stream/live_inputs' },
  'stream-analytics': { label: 'Stream usage analytics', path: null, reason: 'zone_required', zonePath: zoneId => `/zones/${encodeURIComponent(zoneId)}/stream/usage` },
  'stream-plans': { label: 'Stream plans', path: null, reason: 'zone_required', zonePath: zoneId => `/zones/${encodeURIComponent(zoneId)}/available_plans` },
  'realtime-kit': { label: 'RealtimeKit applications', path: '/realtime/kit/apps' },
  'turn-server': { label: 'TURN keys and metadata', path: '/calls/turn_keys' },
  'serverless-sfu': { label: 'Calls / serverless SFU applications', path: '/calls/apps' },
  'moq-relay': { label: 'MoQ relays', path: '/moq/relays' },
  queues: { label: 'Queues', path: '/queues' },
  zones: { label: 'Zones', path: '/zones' },
}

async function listResourceGroup(fetchImpl: FetchImplementation, kind: CloudflareResourceKind): Promise<CloudflareResourceGroup> {
  const definition = groupDefinitions[kind]
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim()
  const path = definition.path ?? (definition.zonePath && zoneId ? definition.zonePath(zoneId) : null)
  if (!path) return { kind, label: definition.label, state: 'declared', count: null, truncated: false, resources: [], reason: definition.reason }
  try {
    const resources: CloudflareResource[] = []
    let truncated = false
    for (let page = 1; page <= 10; page += 1) {
      const separator = path.includes('?') ? '&' : '?'
      const { result, resultInfo } = await requestCloudflare(fetchImpl, `${path}${separator}per_page=50&page=${page}`)
      const values = resourcesFromResult(result)
      resources.push(...values.map(value => resource(kind, value)))
      const totalPages = Number(resultInfo?.total_pages ?? page)
      if (values.length === 0 || page >= totalPages) {
        truncated = totalPages > 10
        break
      }
      if (page === 10) truncated = totalPages > 10
    }
    return { kind, label: definition.label, state: 'observed', count: resources.length, truncated, resources }
  } catch (error) {
    const state = connectionState(error)
    return { kind, label: definition.label, state: state === 'permission_denied' ? 'permission_denied' : state === 'rate_limited' ? 'rate_limited' : 'unavailable', count: null, truncated: false, resources: [], reason: state }
  }
}

export async function listCloudflareResources(fetchImpl: FetchImplementation = fetch) {
  return Promise.all((Object.keys(groupDefinitions) as CloudflareResourceKind[]).map(kind => listResourceGroup(fetchImpl, kind)))
}

export async function getCloudflareInventory(request: Request, fetchImpl: FetchImplementation = fetch): Promise<CloudflareInventory> {
  const verification = await verifyCloudflareConnection(fetchImpl)
  const controlEnabled = process.env.CLOUDFLARE_CONTROL_ENABLED === '1'
  const base = {
    connection: {
      tokenState: verification.state,
      accountConfigured: Boolean(cloudflareCredentials().accountId),
      controlEnabled,
      observedAt: verification.observedAt,
      retryAfter: verification.retryAfter,
    },
    groups: [] as CloudflareResourceGroup[],
    planCount: 0,
  }
  if (verification.state !== 'verified') return { ...base, state: verification.state, note: 'Cloudflare token verification did not succeed. No resource or control claim is available.' }
  const { principal, reason } = await resolveOneAuthPrincipal(request)
  if (!principal?.tenantId || !principal.workspaceId) return { ...base, state: 'authorization_required', note: `Cloudflare token is verified, but an authorized tenant/workspace principal is required before inventory is returned. ${reason ?? ''}`.trim() }
  const [groups, plans] = await Promise.all([listCloudflareResources(fetchImpl), createGovernedExecutionStore().listPlans(principal.tenantId, principal.workspaceId)])
  const degraded = groups.some(group => group.state !== 'observed')
  return {
    ...base,
    state: degraded ? 'unavailable' : 'verified',
    groups,
    planCount: plans.filter(plan => plan.bindingId.startsWith('conn_cloudflare_')).length,
    note: degraded ? 'Cloudflare inventory is partially available. Each resource group retains its own evidence state.' : 'Cloudflare inventory was read through the authenticated API. Read access does not imply mutation authority.',
  }
}

async function requireControl(fetchImpl: FetchImplementation) {
  const verification = await verifyCloudflareConnection(fetchImpl)
  if (verification.state !== 'verified') throw new Error(`cloudflare_${verification.state}`)
  if (process.env.CLOUDFLARE_CONTROL_ENABLED !== '1') throw new Error('cloudflare_control_disabled')
}

function bindingIdFor(operation: GovernedOperation) {
  if (operation === 'cloudflare.worker.subdomain.set') return 'conn_cloudflare_worker_subdomain'
  if (operation === 'cloudflare.pages.deployment.retry') return 'conn_cloudflare_pages_retry'
  return 'conn_cloudflare_pages_rollback'
}

async function ensureCloudflareBinding(scope: { tenantId: string; workspaceId: string }, principal: RuntimePrincipal, operation: GovernedOperation) {
  const store = createGovernedExecutionStore()
  const id = bindingIdFor(operation)
  const existing = await store.getBinding(scope.tenantId, scope.workspaceId, id)
  if (existing) return existing
  return store.putBinding({
    id,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    providerId: 'cloudflare',
    subjectType: principal.subjectType ?? 'organization',
    subjectId: principal.subjectId ?? scope.tenantId,
    transport: 'direct_adapter',
    capabilityId: operation,
    lifecycleStage: 'verified',
    oauthCustody: 'platform-secret-manager',
    credentialRef: 'secret-manager://cloudflare/api-token',
    readbackState: 'matched',
  })
}

function deploymentInput(input: CloudflareActionInput) {
  if (input.operation === 'cloudflare.worker.subdomain.set') return { scriptName: input.scriptName }
  return { projectName: input.projectName, deploymentId: input.deploymentId }
}

export async function planCloudflareAction(scope: { tenantId: string; workspaceId: string }, principal: RuntimePrincipal, input: CloudflareActionInput, fetchImpl: FetchImplementation = fetch): Promise<CloudflareActionPlanResult> {
  await requireControl(fetchImpl)
  const binding = await ensureCloudflareBinding(scope, principal, input.operation)
  const expectedState: Record<string, unknown> = input.operation === 'cloudflare.worker.subdomain.set'
    ? { enabled: input.enabled }
    : { projectName: input.projectName, sourceDeploymentId: input.deploymentId, action: input.operation === 'cloudflare.pages.deployment.retry' ? 'retry' : 'rollback' }

  if (input.operation === 'cloudflare.worker.subdomain.set') {
    const { result } = await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(input.scriptName)}/subdomain`)
    const current = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    if (current.enabled === input.enabled) return { state: 'no_change_required', dispatched: false, readback: 'not_observed' }
  } else {
    await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(input.projectName)}/deployments/${encodeURIComponent(input.deploymentId)}`)
  }

  const timestamp = new Date().toISOString()
  const payload = deploymentInput(input)
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify({ version: 'cloudflare-action.v1', scope, bindingId: binding.id, operation: input.operation, payload, expectedState, createdBy: principal.subjectId, createdAt: timestamp })).digest('hex')}`
  const plan: GovernedActionPlan = {
    planHash,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    bindingId: binding.id,
    capabilityId: input.operation,
    operation: input.operation,
    payload,
    expectedState,
    state: 'proposal',
    correlationId: `corr_${randomUUID()}`,
    createdBy: principal.subjectId ?? scope.tenantId,
    approvedBy: null,
    auditReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const store = createGovernedExecutionStore()
  await store.putPlan(plan)
  await store.appendSync({ originEventId: planHash, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: 'cloudflare', connectionId: binding.id, direction: 'outbound', state: 'proposal_created', planHash })
  return { state: 'approval_required', plan, dispatched: false, readback: 'not_observed' }
}

function deploymentVerificationId(result: unknown, fallback: string) {
  if (!result || typeof result !== 'object') return null
  const value = result as Record<string, unknown>
  return typeof value.id === 'string' ? value.id : typeof value.deployment_id === 'string' ? value.deployment_id : fallback
}

export async function executeCloudflareAction(scope: { tenantId: string; workspaceId: string }, principal: RuntimePrincipal, planHash: string, auditReason: string, fetchImpl: FetchImplementation = fetch): Promise<CloudflareActionExecutionResult> {
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  await requireControl(fetchImpl)
  const store = createGovernedExecutionStore()
  const plan = await store.getPlan(planHash)
  if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) throw new Error('plan_not_found')
  const existing = await store.getReceipt(planHash)
  if (existing?.stage === 'reconciled') return { state: 'reconciled', planHash, receipt: existing, readback: 'matched' }
  if (plan.state !== 'proposal' && plan.state !== 'approved') throw new Error('plan_not_approvable')
  await store.markApproved(planHash, principal.subjectId ?? scope.tenantId, auditReason.trim())
  const timestamp = new Date().toISOString()
  const executing: GovernedExecutionReceipt = {
    id: `exe_${randomUUID()}`, planHash, provider: 'cloudflare', idempotencyKey: planHash, stage: 'executing', evidence: 'observed', providerReceipt: null, independentReadback: null, canonicalVersion: null, createdAt: timestamp, updatedAt: timestamp,
  }
  await store.putReceipt(executing)

  try {
    let providerReceipt: unknown
    let independentReadback: unknown
    let matched = false
    if (plan.operation === 'cloudflare.worker.subdomain.set') {
      const scriptName = String(plan.payload.scriptName)
      providerReceipt = (await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`, { method: 'POST', body: JSON.stringify({ enabled: plan.expectedState.enabled }) })).result
      independentReadback = (await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`)).result
      matched = Boolean(independentReadback && typeof independentReadback === 'object' && (independentReadback as Record<string, unknown>).enabled === plan.expectedState.enabled)
    } else {
      const projectName = String(plan.payload.projectName)
      const sourceDeploymentId = String(plan.payload.deploymentId)
      const action = plan.operation === 'cloudflare.pages.deployment.retry' ? 'retry' : 'rollback'
      providerReceipt = (await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(sourceDeploymentId)}/${action}`, { method: 'POST' })).result
      const verificationId = deploymentVerificationId(providerReceipt, sourceDeploymentId)
      if (!verificationId) throw new Error('cloudflare_deployment_verification_missing')
      independentReadback = (await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(verificationId)}`)).result
      matched = Boolean(independentReadback && typeof independentReadback === 'object' && deploymentVerificationId(independentReadback, verificationId) === verificationId)
    }
    const receipt: GovernedExecutionReceipt = { ...executing, stage: matched ? 'reconciled' : 'readback_failed', providerReceipt, independentReadback, updatedAt: new Date().toISOString() }
    await store.putReceipt(receipt)
    await store.appendSync({ originEventId: `${planHash}:readback`, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: 'cloudflare', connectionId: plan.bindingId, direction: 'inbound', state: matched ? 'provider_readback_matched' : 'provider_readback_mismatch', planHash })
    return { state: matched ? 'reconciled' : 'readback_failed', planHash, receipt, readback: matched ? 'matched' : 'mismatch' }
  } catch (error) {
    const receipt: GovernedExecutionReceipt = { ...executing, stage: 'execution_failed', independentReadback: null, updatedAt: new Date().toISOString() }
    await store.putReceipt(receipt)
    await store.appendSync({ originEventId: `${planHash}:execution_failed`, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: 'cloudflare', connectionId: plan.bindingId, direction: 'inbound', state: 'execution_failed', planHash })
    return { state: 'execution_failed', planHash, receipt, readback: 'not_observed' }
  }
}
