import type { CustomerZeroActivationProjection, AgenticOperationKind, AgenticRun } from '@contracts/customer-zero'
import { getSessionToken } from './auth'

const platformUrl = (import.meta.env.VITE_PLATFORM_API_URL || (import.meta.env.DEV ? 'http://localhost:3000' : '')).replace(/\/$/, '')

async function headers(): Promise<Headers> {
  const result = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
  const token = await getSessionToken()
  if (token) result.set('authorization', `Bearer ${token}`)
  return result
}

async function parse<T>(response: Response): Promise<T> {
  let payload: T & { reason?: string; state?: string }
  try { payload = await response.json() as T & { reason?: string; state?: string } }
  catch { throw new Error(`customer_zero_non_json_${response.status}`) }
  if (!response.ok) throw new Error(payload.reason || payload.state || `customer_zero_${response.status}`)
  return payload
}

export async function fetchCustomerZeroActivation(): Promise<CustomerZeroActivationProjection> {
  const response = await fetch(`${platformUrl}/api/customer-zero/activation`, { headers: await headers() })
  return parse<CustomerZeroActivationProjection>(response)
}

export async function fetchCustomerZeroRecords(accountId: string, entityType?: string) {
  const params = new URLSearchParams({ accountId })
  if (entityType) params.set('entityType', entityType)
  const response = await fetch(`${platformUrl}/api/customer-zero/records?${params.toString()}`, { headers: await headers() })
  return parse<{ evidence: string; providerContact: boolean; total: number; records: import('@contracts/customer-zero').CanonicalRecord[] }>(response)
}

export async function runCustomerZeroOperation(kind: AgenticOperationKind, operationId: string) {
  const response = await fetch(`${platformUrl}/api/customer-zero/runs`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify({ kind, operationId }),
  })
  return parse<{ state: string; evidence: string; providerDispatched: boolean; run: AgenticRun; projection: CustomerZeroActivationProjection }>(response)
}

export async function assignCustomerZeroObjective(objective: string) {
  const response = await fetch(`${platformUrl}/api/customer-zero/objective`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify({ objective }),
  })
  return parse<{ state: string; evidence: string; providerDispatched: boolean; run: AgenticRun; projection: CustomerZeroActivationProjection }>(response)
}

export function handoverCsvUrl() {
  return `${platformUrl}/api/customer-zero/handover.csv`
}
