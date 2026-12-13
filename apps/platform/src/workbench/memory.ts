import type { WorkbenchSource, TwinAssignment } from '../../../../contracts/ingestion'
import type { GovernedActionPlan } from '../../../../contracts/governed-execution'
import type { AddOrganizationConnectorInput, OrganizationMemoryProjection } from '../../../../contracts/organization-memory'
import { getSessionToken } from './auth'
import { workbenchPlatformUrl } from './api-origin'

const platformUrl = workbenchPlatformUrl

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

export async function fetchOrganizationMemory(signal?: AbortSignal): Promise<OrganizationMemoryProjection> {
  const response = await fetch(`${platformUrl}/api/organization-memory/projection`, { headers: await headers(), cache: 'no-store', signal })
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


export async function fetchWorkbenchSources(): Promise<WorkbenchSource[]> {
  const response = await fetch(`${platformUrl}/api/ingestion/sources`, {
    headers: await headers(), cache: 'no-store', redirect: 'error',
  })
  return (await parse<{ sources: WorkbenchSource[] }>(response)).sources
}

export async function syncHostRecord(bindingId: string, accountId?: string) {
  const response = await fetch(`${platformUrl}/api/ingestion/sync`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify({ bindingId, accountId }),
  })
  return parse<import('../../../../contracts/ingestion').IngestionResult>(response)
}

export async function storeContextInSpine(input: { title: string; body: string }) {
  const response = await fetch(`${platformUrl}/api/ingestion/store`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify(input),
  })
  return parse<{ state: 'pending_governed_review'; projection: OrganizationMemoryProjection }>(response)
}

export async function getTwinContext() {
  const response = await fetch(`${platformUrl}/api/ingestion/context`, { headers: await headers() })
  return parse<import('../../../../contracts/ingestion').TwinContextResult>(response)
}

export async function assignTwinObjective(input: TwinAssignment) {
  const response = await fetch(`${platformUrl}/api/ingestion/assign`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify(input),
  })
  return parse<{ state: 'approval_required'; plan: GovernedActionPlan; dispatched: false; readback: 'not_observed' }>(response)
}

export async function approveTwinPlan(planHash: string, auditReason: string) {
  const response = await fetch(`${platformUrl}/api/governed-execution/approvals/${encodeURIComponent(planHash)}`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify({ auditReason }),
  })
  return parse<{ state: string; receipt: { stage: string; independentReadback: unknown }; projection?: OrganizationMemoryProjection }>(response)
}

export async function rejectTwinPlan(planHash: string, auditReason: string) {
  const response = await fetch(`${platformUrl}/api/governed-execution/approvals/${encodeURIComponent(planHash)}/reject`, {
    method: 'POST',
    headers: await headers(),
    body: JSON.stringify({ auditReason, reviewedPlanHash: planHash }),
  })
  return parse<{ state: string; dispatched: boolean }>(response)
}
