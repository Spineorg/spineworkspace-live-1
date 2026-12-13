import { getSessionToken } from '../providers/auth'
import { workbenchPlatformUrl } from '../workbench/api-origin'
import type { BillingWorkspaceView } from '../../contracts/billing'

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('accept', 'application/json')
  if (init.body) headers.set('content-type', 'application/json')
  const token = await getSessionToken()
  if (token) headers.set('authorization', `Bearer ${token}`)
  const response = await fetch(`${workbenchPlatformUrl}${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store' })
  const payload = await response.json() as T & { reason?: string }
  if (!response.ok) throw new Error(payload.reason || `billing_${response.status}`)
  return payload
}
function idempotencyKey() { return crypto.randomUUID().replaceAll('-', '') }

export function fetchBilling() { return request<BillingWorkspaceView>('/api/billing/status') }
export function checkoutBilling(planKey: string) {
  return request<{ url: string; state: string }>('/api/billing/checkout', { method: 'POST', headers: { 'idempotency-key': idempotencyKey() }, body: JSON.stringify({ planKey }) })
}
export function openBillingPortal() {
  return request<{ url: string; state: string }>('/api/billing/portal', { method: 'POST', headers: { 'idempotency-key': idempotencyKey() }, body: '{}' })
}
export function reconcileBilling() {
  return request<BillingWorkspaceView>('/api/billing/reconcile', { method: 'POST', headers: { 'idempotency-key': idempotencyKey() }, body: '{}' })
}
