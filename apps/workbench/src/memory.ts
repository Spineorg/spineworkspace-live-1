import type { AddOrganizationConnectorInput, OrganizationMemoryProjection } from '@contracts/organization-memory'
import { getSessionToken } from './auth'

const platformUrl = (import.meta.env.VITE_PLATFORM_API_URL || (import.meta.env.DEV ? 'http://localhost:3000' : 'https://platform.spineworkspace.com')).replace(/\/$/, '')

async function headers(): Promise<Headers> {
  const result = new Headers({ accept: 'application/json', 'content-type': 'application/json' })
  const token = await getSessionToken()
  if (token) result.set('authorization', `Bearer ${token}`)
  return result
}

async function parse<T>(response: Response): Promise<T> {
  const payload = await response.json() as T & { reason?: string }
  if (!response.ok) throw new Error(payload.reason || `platform_projection_${response.status}`)
  return payload
}

export async function fetchOrganizationMemory(): Promise<OrganizationMemoryProjection> {
  const response = await fetch(`${platformUrl}/api/organization-memory/projection`, { headers: await headers() })
  return parse<OrganizationMemoryProjection>(response)
}

export type ConnectorProposalResult = {
  state: 'approval_required'
  evidence: 'development_sample'
  projection: OrganizationMemoryProjection
  approval: { required: true; state: string; planHash: string }
  execution: { state: string; dispatched: false }
  readback: 'not_observed'
}

export async function proposeOrganizationConnector(input: AddOrganizationConnectorInput): Promise<ConnectorProposalResult> {
  const response = await fetch(`${platformUrl}/api/organization-memory/connectors`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify(input),
  })
  return parse<ConnectorProposalResult>(response)
}

export function platformModuleUrl(moduleId: string) {
  return `${platformUrl}/#/platform/${moduleId}`
}
