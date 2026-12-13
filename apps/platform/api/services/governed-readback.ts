import { createHash } from 'node:crypto'
import type { GovernedActionPlan } from '../../../../contracts/governed-execution'

export type GovernedReadbackPlan = Pick<GovernedActionPlan, 'operation' | 'bindingId' | 'payload' | 'expectedState'>
export type GovernedReadbackOptions = { allowDevelopmentSample?: boolean }
export type GovernedReadbackValidation = { valid: true } | { valid: false; reason: string }
export type GovernedReadbackMatch = { matched: boolean; reason: string }

const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)
const field = (value: object, key: string): unknown => Object.getOwnPropertyDescriptor(value, key)?.value
const text = (value: unknown, max = 1000): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max
const checksum = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const keys = (value: Record<string, unknown>, required: string[]) => Object.keys(value).length === required.length && required.every(key => own(value, key))

function jsonValue(value: unknown, ancestors = new Set<object>(), depth = 0): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if ((!record(value) && !Array.isArray(value)) || depth > 32 || ancestors.has(value)) return false
  if (Array.isArray(value) && Object.keys(value).length !== value.length) return false
  ancestors.add(value)
  const valid = Object.keys(value).every(key => jsonValue(field(value, key), ancestors, depth + 1))
  ancestors.delete(value)
  return valid
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => sameJson(item, right[index]))
  if (!record(left) || !record(right)) return false
  return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => own(right, key) && sameJson(field(left, key), field(right, key)))
}

export function validateGovernedReadbackPlan(plan: GovernedReadbackPlan): GovernedReadbackValidation {
  if (!record(plan) || !record(field(plan, 'payload')) || !record(field(plan, 'expectedState')) || !text(field(plan, 'bindingId'))) return { valid: false, reason: 'readback_plan_invalid' }
  const payload = plan.payload
  const expected = plan.expectedState
  switch (plan.operation) {
    case 'connector.binding.suspend':
      return keys(expected, ['state']) && field(expected, 'state') === 'suspended' && (!own(payload, 'accountId') || text(field(payload, 'accountId')))
        ? { valid: true } : { valid: false, reason: 'readback_assertions_invalid' }
    case 'connector.binding.activate':
      return keys(expected, ['state']) && field(expected, 'state') === 'enabled' && text(field(payload, 'listingId')) && !own(payload, 'accountId')
        ? { valid: true } : { valid: false, reason: 'readback_assertions_invalid' }
    case 'marketplace.connection.publish': {
      const manifest = field(payload, 'manifest')
      const valid = keys(expected, ['state', 'checksum']) && field(expected, 'state') === 'published' && checksum(field(expected, 'checksum')) &&
        ['id', 'providerId', 'version'].every(key => text(field(payload, key))) && field(payload, 'state') === 'published' &&
        field(payload, 'checksum') === expected.checksum && record(manifest) && jsonValue(manifest)
      if (!valid) return { valid: false, reason: 'readback_assertions_invalid' }
      return `sha256:${createHash('sha256').update(JSON.stringify(manifest)).digest('hex')}` === expected.checksum
        ? { valid: true } : { valid: false, reason: 'readback_checksum_invalid' }
    }
    case 'cloudflare.worker.subdomain.set':
      return text(field(payload, 'scriptName'), 120) && keys(expected, ['enabled']) && typeof field(expected, 'enabled') === 'boolean'
        ? { valid: true } : { valid: false, reason: 'readback_assertions_invalid' }
    case 'cloudflare.pages.deployment.retry':
    case 'cloudflare.pages.deployment.rollback':
      return text(field(payload, 'projectName'), 120) && text(field(payload, 'deploymentId'), 160) &&
        keys(expected, ['projectName', 'sourceDeploymentId', 'action']) && field(expected, 'projectName') === payload.projectName &&
        field(expected, 'sourceDeploymentId') === payload.deploymentId && field(expected, 'action') === (plan.operation === 'cloudflare.pages.deployment.retry' ? 'retry' : 'rollback')
        ? { valid: true } : { valid: false, reason: 'readback_assertions_invalid' }
    default:
      return { valid: false, reason: 'readback_operation_unsupported' }
  }
}

function rejectedEnvelope(value: Record<string, unknown>, options: GovernedReadbackOptions): string | null {
  if ((own(value, 'isError') && field(value, 'isError') !== false) || (own(value, 'success') && field(value, 'success') !== true) ||
    (own(value, 'ok') && field(value, 'ok') !== true) ||
    (own(value, 'error') && field(value, 'error') != null) ||
    (own(value, 'errors') && (!Array.isArray(field(value, 'errors')) || (field(value, 'errors') as unknown[]).length > 0)) ||
    ['state', 'status'].some(key => ['failed', 'failure', 'error', 'unavailable', 'configuration_required', 'authentication_required', 'not_found', 'readback_failed', 'execution_failed', 'denied', 'rejected', 'forbidden', 'pending', 'not_observed', 'approval_pending_human_verification'].includes(String(field(value, key))))) return 'readback_provider_error'
  if ((own(value, 'partial') && field(value, 'partial') !== false) || (own(value, 'complete') && field(value, 'complete') !== true) ||
    ['completeness', 'state', 'status'].some(key => ['partial', 'incomplete'].includes(String(field(value, key))))) return 'readback_incomplete'
  const sample = field(value, 'state') === 'sample' || field(value, 'sample') === true || field(value, 'simulated') === true ||
    ['evidence', 'verification'].some(key => typeof field(value, key) === 'string' && /sample|synthetic/i.test(field(value, key) as string))
  return sample && options.allowDevelopmentSample !== true ? 'readback_sample_not_allowed' : null
}

function observedRecord(value: unknown, options: GovernedReadbackOptions): { value: Record<string, unknown> } | { reason: string } {
  if (!record(value)) return { reason: 'readback_malformed' }
  const reason = rejectedEnvelope(value, options)
  return reason ? { reason } : { value }
}

function entityRecord(value: unknown, options: GovernedReadbackOptions) {
  let parsed = observedRecord(value, options)
  if ('reason' in parsed) return parsed
  if (own(parsed.value, 'data')) {
    if (own(parsed.value, 'entity') || own(parsed.value, 'record')) return { reason: 'readback_malformed' }
    parsed = observedRecord(field(parsed.value, 'data'), options)
    if ('reason' in parsed) return parsed
  }
  if (own(parsed.value, 'entity') || own(parsed.value, 'record')) {
    if (own(parsed.value, 'entity') && own(parsed.value, 'record')) return { reason: 'readback_malformed' }
    parsed = observedRecord(field(parsed.value, own(parsed.value, 'entity') ? 'entity' : 'record'), options)
  }
  return parsed
}

export function validateGovernedProviderEnvelope(payload: unknown, options: GovernedReadbackOptions = {}): GovernedReadbackValidation {
  const parsed = entityRecord(payload, options)
  return 'reason' in parsed ? { valid: false, reason: parsed.reason } : { valid: true }
}

function deploymentId(value: Record<string, unknown>): string | null {
  const id = field(value, 'id')
  const deployment = field(value, 'deployment_id')
  if ((own(value, 'id') && !text(id)) || (own(value, 'deployment_id') && !text(deployment))) return null
  if (text(id) && text(deployment) && id !== deployment) return null
  return text(id) ? id : text(deployment) ? deployment : null
}

export function matchGovernedReadback(plan: GovernedReadbackPlan, rawReadback: unknown, providerReceipt?: unknown, options: GovernedReadbackOptions = {}): GovernedReadbackMatch {
  const validation = validateGovernedReadbackPlan(plan)
  if (!validation.valid) return { matched: false, reason: validation.reason }
  if (providerReceipt !== undefined) {
    const receipt = plan.operation.startsWith('cloudflare.') ? observedRecord(providerReceipt, options) : entityRecord(providerReceipt, options)
    if ('reason' in receipt) return { matched: false, reason: receipt.reason }
  }
  const parsed = plan.operation.startsWith('cloudflare.') ? observedRecord(rawReadback, options) : entityRecord(rawReadback, options)
  if ('reason' in parsed) return { matched: false, reason: parsed.reason }
  const actual = parsed.value
  let matched = false
  switch (plan.operation) {
    case 'connector.binding.suspend':
    case 'connector.binding.activate': {
      const targetId = plan.operation === 'connector.binding.suspend' && own(plan.payload, 'accountId') ? plan.payload.accountId : plan.bindingId
      matched = text(field(actual, 'id')) && field(actual, 'id') === targetId && field(actual, 'state') === plan.expectedState.state
      break
    }
    case 'marketplace.connection.publish':
      matched = ['id', 'providerId', 'version', 'state', 'checksum'].every(key => field(actual, key) === field(plan.payload, key)) &&
        record(field(actual, 'manifest')) && jsonValue(field(actual, 'manifest')) && sameJson(field(actual, 'manifest'), plan.payload.manifest)
      break
    case 'cloudflare.worker.subdomain.set':
      matched = typeof field(actual, 'enabled') === 'boolean' && field(actual, 'enabled') === plan.expectedState.enabled
      break
    case 'cloudflare.pages.deployment.retry':
    case 'cloudflare.pages.deployment.rollback': {
      const receipt = observedRecord(providerReceipt, options)
      if ('reason' in receipt) return { matched: false, reason: receipt.reason }
      const writtenId = deploymentId(receipt.value)
      matched = writtenId !== null && deploymentId(actual) === writtenId
      break
    }
  }
  return { matched, reason: matched ? 'readback_matched' : 'readback_mismatch' }
}
