import { createHash, randomUUID } from 'node:crypto'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { resolveCurrentAuthority, type ResolvedCurrentAuthority } from './current-authority'
import { requireFrozenApproval, assertApprovalClaims, assertAuthorityUnchanged, assertOrganizationExecutionBinding, ExecutionAuthorityError, type ExecutionAuthorityOptions } from './execution-authority'
import { matchGovernedReadback, validateGovernedProviderEnvelope, validateGovernedReadbackPlan } from './governed-readback'
import type { RuntimePrincipal } from '../../contracts/marketplace-bindings/runtime-binding.mjs'
import type { CloudflareActionExecutionResult, CloudflareActionInput, CloudflareActionPlanResult, CloudflareConnectionState, CloudflareInventory, CloudflareResource, CloudflareResourceGroup, CloudflareResourceKind } from '../../../../contracts/cloudflare'
import type { GovernedActionPlan, GovernedExecutionReceipt, GovernedOperation, TenantConnectorBinding } from '../../../../contracts/governed-execution'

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

export type CloudflareApiCredential = { token: string | null; accountId: string | null }

function errorForStatus(status: number, retryAfter: string | null) {
  if (status === 401) return new CloudflareApiError('authentication', status)
  if (status === 403) return new CloudflareApiError('permission', status)
  if (status === 429) return new CloudflareApiError('rate_limit', status, retryAfter)
  if (status === 402 || status === 409 || status === 422) return new CloudflareApiError('entitlement', status)
  return new CloudflareApiError('schema', status)
}

async function requestCloudflare(fetchImpl: FetchImplementation, path: string, init: RequestInit = {}, credentials?: CloudflareApiCredential): Promise<ApiResult> {
  const { token } = credentials ?? { token: null }
  if (!token) throw new CloudflareApiError('authentication', null)
  const scopedPath = path.startsWith('/user/') || path.startsWith('/zones') ? path : `/accounts/${encodeURIComponent(credentials?.accountId ?? '')}${path}`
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
  let payload: unknown
  try { payload = JSON.parse(text) } catch { /* handled as a schema failure below */ }
  if (!response.ok) throw errorForStatus(response.status, retryAfter)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new CloudflareApiError('schema', response.status)
  const envelope = payload as Record<string, unknown>
  if (envelope.success === false) throw errorForStatus(response.status, retryAfter)
  if (!Object.hasOwn(envelope, 'success') || envelope.success !== true || !Object.hasOwn(envelope, 'result') ||
    !validateGovernedProviderEnvelope(envelope, { allowDevelopmentSample: false }).valid) throw new CloudflareApiError('schema', response.status)
  return { result: envelope.result, resultInfo: envelope.result_info as Record<string, unknown> | undefined }
}

function connectionState(error: unknown): CloudflareConnectionState {
  if (error instanceof CloudflareApiError) {
    if (error.category === 'authentication') return 'authentication_failed'
    if (error.category === 'permission' || error.category === 'entitlement') return 'permission_denied'
    if (error.category === 'rate_limit') return 'rate_limited'
  }
  return 'unavailable'
}

export async function verifyCloudflareConnection(fetchImpl: FetchImplementation = fetch, credentials?: CloudflareApiCredential): Promise<{ state: CloudflareConnectionState; observedAt: string | null; retryAfter: string | null }> {
  const { token, accountId } = credentials ?? { token: null, accountId: null }
  if (!token || !accountId) return { state: 'not_configured', observedAt: null, retryAfter: null }
  try {
    await requestCloudflare(fetchImpl, '/user/tokens/verify', {}, credentials)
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

async function listResourceGroup(fetchImpl: FetchImplementation, kind: CloudflareResourceKind, credentials?: CloudflareApiCredential): Promise<CloudflareResourceGroup> {
  const definition = groupDefinitions[kind]
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim()
  const path = definition.path ?? (definition.zonePath && zoneId ? definition.zonePath(zoneId) : null)
  if (!path) return { kind, label: definition.label, state: 'declared', count: null, truncated: false, resources: [], reason: definition.reason }
  try {
    const resources: CloudflareResource[] = []
    let truncated = false
    for (let page = 1; page <= 10; page += 1) {
      const separator = path.includes('?') ? '&' : '?'
      const { result, resultInfo } = await requestCloudflare(fetchImpl, `${path}${separator}per_page=50&page=${page}`, {}, credentials)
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

export async function listCloudflareResources(fetchImpl: FetchImplementation = fetch, credentials?: CloudflareApiCredential) {
  return Promise.all((Object.keys(groupDefinitions) as CloudflareResourceKind[]).map(kind => listResourceGroup(fetchImpl, kind, credentials)))
}

export async function getCloudflareInventory(_request: Request, _fetchImpl: FetchImplementation = fetch): Promise<CloudflareInventory> {
  // No current tenant-owned inventory adapter is mounted. Global account
  // configuration is neither membership nor permission to reveal its resources.
  return { state: 'authorization_required', connection: { tokenState: 'not_configured', accountConfigured: false, controlEnabled: false, observedAt: null, retryAfter: null }, groups: [], planCount: 0,
    note: 'Cloudflare tenant inventory authority is not configured.' }
}

export type CloudflareTenantCredential = { tenantId: string; workspaceId: string; subjectType: 'organization'; subjectId: string; accountId: string; credentialRef: string; token: string }
export type CloudflareExecutionAuthorityOptions = {
  request: Request
  authority: ExecutionAuthorityOptions
  reviewedPlanHash?: string
  resolveTenantCredential: (input: { scope: { tenantId: string; workspaceId: string }; authority: ResolvedCurrentAuthority; operation: GovernedOperation; plan?: GovernedActionPlan; binding?: TenantConnectorBinding }) => Promise<CloudflareTenantCredential>
}
async function cloudflareExecutionAuthority(scope: { tenantId: string; workspaceId: string }, options: CloudflareExecutionAuthorityOptions | undefined, operation: GovernedOperation, permission: string, plan?: GovernedActionPlan, binding?: TenantConnectorBinding) {
  if (!options?.resolveTenantCredential) throw new ExecutionAuthorityError('cloudflare_tenant_credential_authority_unconfigured', 503)
  const authority = await resolveCurrentAuthority(options.request, options.authority.membership, permission, true)
  if (!authority.ok) throw new ExecutionAuthorityError(authority.code, authority.status)
  if (authority.context.tenantId !== scope.tenantId || authority.context.workspaceId !== scope.workspaceId) throw new ExecutionAuthorityError('execution_actor_scope_mismatch', 403)
  const credential = await options.resolveTenantCredential({ scope, authority, operation, plan, binding })
  if (!credential || credential.tenantId !== scope.tenantId || credential.workspaceId !== scope.workspaceId || credential.subjectType !== 'organization' || credential.subjectId !== scope.tenantId ||
      typeof credential.accountId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(credential.accountId) || typeof credential.token !== 'string' || !credential.token.trim() || typeof credential.credentialRef !== 'string' || !credential.credentialRef.trim() ||
      (plan && plan.payload.accountId !== credential.accountId) || (binding && binding.credentialRef !== credential.credentialRef)) throw new ExecutionAuthorityError('cloudflare_tenant_credential_mismatch', 403)
  if (process.env.CLOUDFLARE_CONTROL_ENABLED !== '1') throw new Error('cloudflare_control_disabled')
  return { authority, credential }
}
function bindingIdFor(operation: GovernedOperation, scope?: { tenantId: string; workspaceId: string }) {
  const base = operation === 'cloudflare.worker.subdomain.set' ? 'conn_cloudflare_worker_subdomain' : operation === 'cloudflare.pages.deployment.retry' ? 'conn_cloudflare_pages_retry' : 'conn_cloudflare_pages_rollback'
  return scope ? `${base}_${createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 16)}` : base
}
async function ensureCloudflareBinding(scope: { tenantId: string; workspaceId: string }, credential: CloudflareTenantCredential, operation: GovernedOperation) {
  const store = createGovernedExecutionStore()
  const id = bindingIdFor(operation, scope)
  const existing = await store.getBinding(scope.tenantId, scope.workspaceId, id)
  if (existing) { assertOrganizationExecutionBinding(existing, scope); if (existing.credentialRef !== credential.credentialRef) throw new ExecutionAuthorityError('cloudflare_tenant_credential_mismatch', 403); return existing }
  return store.putBinding({ id, ...scope, providerId: 'cloudflare', subjectType: 'organization', subjectId: scope.tenantId, transport: 'direct_adapter', capabilityId: operation,
    lifecycleStage: 'verified', oauthCustody: 'platform-secret-manager', credentialRef: credential.credentialRef, readbackState: 'not_observed' })
}

function deploymentInput(input: CloudflareActionInput) {
  if (input.operation === 'cloudflare.worker.subdomain.set') return { scriptName: input.scriptName }
  return { projectName: input.projectName, deploymentId: input.deploymentId }
}

export async function planCloudflareAction(scope: { tenantId: string; workspaceId: string }, _principal: RuntimePrincipal, input: CloudflareActionInput, fetchImpl: FetchImplementation = fetch, authorization?: CloudflareExecutionAuthorityOptions): Promise<CloudflareActionPlanResult> {
  const { authority, credential } = await cloudflareExecutionAuthority(scope, authorization, input.operation, 'work:write')
  const expectedState: Record<string, unknown> = input.operation === 'cloudflare.worker.subdomain.set'
    ? { enabled: input.enabled }
    : { projectName: input.projectName, sourceDeploymentId: input.deploymentId, action: input.operation === 'cloudflare.pages.deployment.retry' ? 'retry' : 'rollback' }
  const payload = { ...deploymentInput(input), accountId: credential.accountId }
  const validation = validateGovernedReadbackPlan({ operation: input.operation, bindingId: bindingIdFor(input.operation, scope), payload, expectedState })
  if (!validation.valid) throw new Error(validation.reason)
  await requestCloudflare(fetchImpl, '/user/tokens/verify', {}, credential)
  const binding = await ensureCloudflareBinding(scope, credential, input.operation)

  if (input.operation === 'cloudflare.worker.subdomain.set') {
    const { result } = await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(input.scriptName)}/subdomain`, {}, credential)
    const current = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    if (current.enabled === input.enabled) return { state: 'no_change_required', dispatched: false, readback: 'not_observed' }
  } else {
    await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(input.projectName)}/deployments/${encodeURIComponent(input.deploymentId)}`, {}, credential)
  }

  const timestamp = new Date().toISOString()
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify({ version: 'cloudflare-action.v1', scope, bindingId: binding.id, operation: input.operation, payload, expectedState, createdBy: authority.identity.principalId, createdAt: timestamp })).digest('hex')}`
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
    createdBy: authority.identity.principalId,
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

function deploymentVerificationId(result: unknown) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  const value = result as Record<string, unknown>
  const id = Object.hasOwn(value, 'id') ? value.id : undefined
  const deploymentId = Object.hasOwn(value, 'deployment_id') ? value.deployment_id : undefined
  const validId = (candidate: unknown): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0
  if ((Object.hasOwn(value, 'id') && !validId(id)) || (Object.hasOwn(value, 'deployment_id') && !validId(deploymentId))) return null
  if (validId(id) && validId(deploymentId) && id !== deploymentId) return null
  return validId(id) ? id : validId(deploymentId) ? deploymentId : null
}

export async function executeCloudflareAction(scope: { tenantId: string; workspaceId: string }, _principal: RuntimePrincipal, planHash: string, auditReason: string, fetchImpl: FetchImplementation = fetch, authorization?: CloudflareExecutionAuthorityOptions): Promise<CloudflareActionExecutionResult> {
  if (!auditReason.trim()) throw new Error('audit_reason_required')
  if (!authorization?.resolveTenantCredential) throw new ExecutionAuthorityError('cloudflare_tenant_credential_authority_unconfigured', 503)
  const store = createGovernedExecutionStore()
  const plan = await store.getPlan(planHash)
  if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) throw new Error('plan_not_found')
  const validation = validateGovernedReadbackPlan(plan)
  if (!validation.valid) throw new Error(validation.reason)
  if (!plan.operation.startsWith('cloudflare.')) throw new Error('readback_operation_unsupported')
  const binding = await store.getBinding(scope.tenantId, scope.workspaceId, plan.bindingId)
  if (!binding || binding.providerId !== 'cloudflare' || binding.transport !== 'direct_adapter' || binding.capabilityId !== plan.operation || binding.lifecycleStage !== 'verified') throw new Error('binding_not_authorized')
  assertOrganizationExecutionBinding(binding, scope)
  const { authority } = await cloudflareExecutionAuthority(scope, authorization, plan.operation, 'proposal:approve', plan, binding)
  if (authorization.reviewedPlanHash !== planHash) throw new ExecutionAuthorityError('reviewed_plan_hash_mismatch', 409)
  const finish = async (receipt: GovernedExecutionReceipt): Promise<CloudflareActionExecutionResult> => {
    if (receipt.planHash !== planHash || receipt.idempotencyKey !== planHash || receipt.provider !== 'cloudflare' || receipt.evidence !== 'observed') throw new Error('execution_recovery_required')
    if (receipt.stage === 'reconciled') {
      if (!matchGovernedReadback(plan, receipt.independentReadback, receipt.providerReceipt, { allowDevelopmentSample: false }).matched) throw new Error('execution_recovery_required')
      await store.appendSync({ originEventId: `${planHash}:readback`, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: 'cloudflare', connectionId: plan.bindingId, direction: 'inbound', state: 'provider_readback_matched', planHash })
      return { state: 'reconciled', planHash, receipt, readback: 'matched' }
    }
    if (receipt.stage !== 'readback_failed' && receipt.stage !== 'execution_failed') throw new Error('execution_recovery_required')
    await store.appendSync({ originEventId: `${planHash}:${receipt.stage === 'execution_failed' ? 'execution_failed' : 'readback'}`, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: 'cloudflare', connectionId: plan.bindingId, direction: 'inbound', state: receipt.stage === 'execution_failed' ? 'execution_failed' : 'provider_readback_mismatch', planHash })
    return { state: receipt.stage, planHash, receipt, readback: receipt.stage === 'execution_failed' ? 'not_observed' : 'mismatch' }
  }
  const existing = await store.getReceipt(scope, planHash)
  if (existing) {
    if (existing.stage === 'reconciled') return finish(existing)
    throw new Error('execution_recovery_required')
  }
  if (plan.state === 'executing') throw new Error('execution_recovery_required')
  if (plan.state !== 'proposal' && plan.state !== 'approved') throw new Error('plan_not_approvable')
  const approval = await requireFrozenApproval(authorization.request, authorization.authority, authority, plan, binding, auditReason.trim(), authorization.reviewedPlanHash)
  const reviewedBinding = await store.getBinding(scope.tenantId, scope.workspaceId, binding.id)
  if (!reviewedBinding || reviewedBinding.lifecycleStage !== 'verified' || JSON.stringify(reviewedBinding) !== JSON.stringify(binding)) throw new ExecutionAuthorityError('approved_binding_changed', 403)
  const reviewedAuthority = await cloudflareExecutionAuthority(scope, authorization, plan.operation, 'proposal:approve', plan, reviewedBinding)
  assertAuthorityUnchanged(authority, reviewedAuthority.authority)
  if (!approval) throw new ExecutionAuthorityError('execution_approval_authority_unconfigured', 503)
  assertApprovalClaims(approval, reviewedAuthority.authority, plan, reviewedBinding)
  if (plan.state === 'approved' && (plan.approvedBy !== authority.identity.principalId || plan.auditReason !== auditReason.trim())) throw new ExecutionAuthorityError('approval_record_mismatch', 403)
  await store.markApproved(planHash, authority.identity.principalId, auditReason.trim())
  if (!await store.claimExecution(scope, planHash)) throw new Error('execution_claim_pending')
  const claimedPlan = await store.getPlan(planHash)
  if (claimedPlan?.approvedBy !== authority.identity.principalId || claimedPlan.auditReason !== auditReason.trim()) throw new ExecutionAuthorityError('approval_record_mismatch', 403)
  const timestamp = new Date().toISOString()
  const executing: GovernedExecutionReceipt = {
    id: `exe_${randomUUID()}`, planHash, provider: 'cloudflare', idempotencyKey: planHash, stage: 'executing', evidence: 'observed', providerReceipt: null, independentReadback: null, canonicalVersion: null, createdAt: timestamp, updatedAt: timestamp,
  }
  const claimedReceipt = await store.putReceipt(scope, executing)
  if (claimedReceipt.stage !== 'executing') return finish(claimedReceipt)

  const current = await cloudflareExecutionAuthority(scope, authorization, plan.operation, 'proposal:approve', plan, binding)
  assertAuthorityUnchanged(authority, current.authority)
  if (!approval) throw new ExecutionAuthorityError('execution_approval_authority_unconfigured', 503)
  assertApprovalClaims(approval, current.authority, plan, binding)
  const currentBinding = await store.getBinding(scope.tenantId, scope.workspaceId, binding.id)
  if (!currentBinding || currentBinding.lifecycleStage !== 'verified' || JSON.stringify(currentBinding) !== JSON.stringify(binding)) throw new ExecutionAuthorityError('approved_binding_changed', 403)
  assertOrganizationExecutionBinding(currentBinding, scope)
  const credential = current.credential
  let providerReceipt: unknown = null
  let independentReadback: unknown = null
  let finalReceipt: GovernedExecutionReceipt
  try {
    if (plan.operation === 'cloudflare.worker.subdomain.set') {
      const scriptName = String(plan.payload.scriptName)
      providerReceipt = (await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`, { method: 'POST', body: JSON.stringify({ enabled: plan.expectedState.enabled }) }, credential)).result
      independentReadback = (await requestCloudflare(fetchImpl, `/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`, {}, credential)).result
    } else {
      const projectName = String(plan.payload.projectName)
      const sourceDeploymentId = String(plan.payload.deploymentId)
      const action = plan.operation === 'cloudflare.pages.deployment.retry' ? 'retry' : 'rollback'
      providerReceipt = (await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(sourceDeploymentId)}/${action}`, { method: 'POST' }, credential)).result
      const verificationId = deploymentVerificationId(providerReceipt)
      if (!verificationId) throw new Error('cloudflare_deployment_verification_missing')
      independentReadback = (await requestCloudflare(fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(verificationId)}`, {}, credential)).result
    }
    const { matched } = matchGovernedReadback(plan, independentReadback, providerReceipt, { allowDevelopmentSample: false })
    const receipt: GovernedExecutionReceipt = { ...executing, stage: matched ? 'reconciled' : 'readback_failed', providerReceipt, independentReadback, updatedAt: new Date().toISOString() }
    finalReceipt = await store.putReceipt(scope, receipt)
  } catch (error) {
    const receipt: GovernedExecutionReceipt = { ...executing, stage: 'execution_failed', providerReceipt, independentReadback, updatedAt: new Date().toISOString() }
    finalReceipt = await store.putReceipt(scope, receipt)
  }
  return finish(finalReceipt)
}
