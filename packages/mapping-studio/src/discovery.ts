import { customerZeroConnectorBlueprint, customerZeroSchemaVersion, universalBaseSchema } from '../../../contracts/customer-zero-blueprint'
import { providerBindings } from './category-registry'
import type { CanonicalObjectModel, ConnectorObjectModel, DiscoveredObjectField, DiscoveryCoverage } from '../../../contracts/mapping-studio'

function fieldType(fieldId: string) {
  if (/(^|\.)[^.]*Id$/.test(fieldId) || /(^|\.)id$/.test(fieldId)) return 'Identifier'
  if (/(At|Date|Time|Timestamp)$/.test(fieldId)) return 'Timestamp'
  if (/(amount|revenue|score|value|target|quantity|rate|mrr|arr|health|total|count)$/i.test(fieldId)) return 'Decimal'
  if (/(capabilities|sourceRefs|relationships|requiredFields|domains|entities)$/.test(fieldId)) return 'Object[]'
  if (/(status|state|stage|type|kind|provider|runtimeProfile|environment|classification)$/.test(fieldId)) return 'Enum'
  return 'String'
}

export function discoverCanonicalObjectModels(): CanonicalObjectModel[] {
  return universalBaseSchema.flatMap(family => family.entities.map(entity => ({
    id: entity.id,
    name: entity.name,
    family: family.id,
    owner: entity.owner,
    classification: entity.classification,
    schemaVersion: customerZeroSchemaVersion,
    fields: entity.requiredFields.map(id => ({ id, type: fieldType(id), required: true })),
    relationships: [...entity.relationships],
    evidence: 'universal_base_schema' as const,
  })))
}

export function discoverConnectorObjectModels(): ConnectorObjectModel[] {
  const boundObjects = providerBindings.map(binding => ({
    id: `${binding.providerId}:${binding.resourceType}`,
    providerId: binding.providerId,
    category: binding.category,
    resourceType: binding.resourceType,
    version: binding.version,
    fields: binding.fields.map(field => ({
      id: field.sourceField,
      type: field.type,
      required: ['account_id', 'canonical_id', 'name'].includes(field.canonicalProperty),
      bindingTarget: field.canonicalProperty,
      sample: field.sample,
      description: field.description,
    })),
    capabilities: customerZeroConnectorBlueprint.find(connector => connector.id === binding.providerId)?.capabilities ?? [],
    state: 'declared_binding' as const,
    evidence: 'repository_declared_metadata' as const,
    providerSchemaReadback: 'not_observed' as const,
  }))
  const boundKeys = new Set(boundObjects.map(object => `${object.providerId}:${object.resourceType}`))
  const declaredObjects = customerZeroConnectorBlueprint.flatMap(connector => connector.entities.filter(resourceType => !boundKeys.has(`${connector.id}:${resourceType}`)).map(resourceType => ({
    id: `${connector.id}:${resourceType}`,
    providerId: connector.id,
    resourceType,
    version: 'metadata-required',
    fields: [] as DiscoveredObjectField[],
    capabilities: [...connector.capabilities],
    state: 'metadata_required' as const,
    evidence: 'repository_declared_metadata' as const,
    providerSchemaReadback: 'not_observed' as const,
  })))
  const unboundObjects: ConnectorObjectModel[] = []
  for (const providerId of ['rovo', 'cursor-cloud-agents', 'cursor-origin']) {
    for (const resourceType of ['agent_session', 'proposal', 'outcome']) {
      unboundObjects.push({
        id: `${providerId}:${resourceType}`,
        providerId,
        resourceType,
        version: 'entitlement-unverified',
        fields: [],
        capabilities: [],
        state: 'metadata_required',
        evidence: 'repository_declared_metadata',
        providerSchemaReadback: 'not_observed',
      })
    }
  }
  return [...boundObjects, ...declaredObjects, ...unboundObjects]
}

export function discoveryCoverage(): DiscoveryCoverage {
  const objects = discoverConnectorObjectModels()
  const canonicalObjects = discoverCanonicalObjectModels()
  const providers = new Set([...objects.map(object => object.providerId), ...providerBindings.map(binding => binding.providerId)])
  return {
    providers: providers.size,
    connectorObjects: objects.length,
    connectorFields: objects.reduce((total, object) => total + object.fields.length, 0),
    canonicalObjects: canonicalObjects.length,
    canonicalFields: canonicalObjects.reduce((total, object) => total + object.fields.length, 0),
  }
}

export function connectorObjectFor(providerId: string, resourceType: string) {
  return discoverConnectorObjectModels().find(object => object.providerId === providerId && object.resourceType === resourceType) ?? null
}

export function validateProviderBindingFields(providerId: string, resourceType: string) {
  const object = connectorObjectFor(providerId, resourceType)
  const binding = providerBindings.find(item => item.providerId === providerId && item.resourceType === resourceType)
  if (!object || !binding) return ['provider_binding_not_found']
  const discoveredIds = new Set(object.fields.map(field => field.id))
  return binding.fields.filter(field => !discoveredIds.has(field.sourceField)).map(field => `field_not_discovered:${field.sourceField}`)
}
