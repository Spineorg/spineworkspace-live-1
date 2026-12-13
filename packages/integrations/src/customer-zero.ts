import { createCustomerZeroRecords } from '../../../contracts/customer-zero-fixtures'
import { customerZeroConnectorBlueprint, customerZeroTenantId } from '../../../contracts/customer-zero-blueprint'
import type { CanonicalRecord } from '../../../contracts/customer-zero'

const records = createCustomerZeroRecords()

export type CustomerZeroFixtureRead = {
  tenantId?: string
  workspaceId?: string
  accountId?: string
  entityTypes?: string[]
}

export function createCustomerZeroFixtureAdapter(providerId: string) {
  const connector = customerZeroConnectorBlueprint.find(item => item.id === providerId)
  if (!connector || connector.state !== 'fixture_registered') throw new Error(`fixture_connector_not_active:${providerId}`)
  const providerRecords = records.filter(record => record.source.providerId === providerId)
  return {
    providerId,
    entities: [...connector.entities],
    evidence: 'synthetic_fixture' as const,
    providerContact: false as const,
    async read(input: CustomerZeroFixtureRead = {}) {
      if (input.tenantId && input.tenantId !== customerZeroTenantId) throw new Error(`fixture_scope_mismatch:${input.tenantId}`)
      if (input.workspaceId && input.workspaceId !== 'workspace-customer-zero') throw new Error(`fixture_scope_mismatch:${input.workspaceId}`)
      const requested = input.entityTypes ?? []
      for (const entityType of requested) {
        if (!connector.entities.includes(entityType)) throw new Error(`entity_not_declared:${providerId}:${entityType}`)
      }
      const entities = input.entityTypes ? new Set(input.entityTypes) : null
      return providerRecords.filter(record => (!input.accountId || record.accountId === input.accountId) && (!entities || entities.has(record.entityType))).map(record => structuredClone(record))
    },
    async readback(externalRecordId: string) {
      const record = providerRecords.find(item => item.source.externalRecordId === externalRecordId)
      if (!record) return { state: 'not_found' as const, matched: false, evidence: 'synthetic_fixture' as const }
      return { state: 'matched_fixture' as const, matched: true, evidence: 'synthetic_fixture' as const, canonicalId: record.canonicalId, record: structuredClone(record) }
    },
    async prepareMutation(operation: string, payload: Record<string, unknown>) {
      return {
        state: 'approval_required' as const,
        providerId,
        operation,
        payload: structuredClone(payload),
        evidence: 'synthetic_fixture' as const,
        dispatched: false as const,
        readback: 'not_observed' as const,
      }
    },
  }
}

export function listCustomerZeroFixtureProviders() {
  return customerZeroConnectorBlueprint.filter(connector => connector.state === 'fixture_registered').map(connector => connector.id)
}

export function customerZeroFixtureRecords(): CanonicalRecord[] {
  return records.map(record => structuredClone(record))
}

export function customerZeroFixtureAccount360(accountId = 'acc-acme'): CanonicalRecord[] {
  return records.filter(record => record.accountId === accountId).map(record => structuredClone(record))
}
