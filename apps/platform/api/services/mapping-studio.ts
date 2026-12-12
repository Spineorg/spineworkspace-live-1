import { compileMappingPlan, evaluateKpi, getMappingStudioCatalog, previewMapping, providerBindings, suggestCategoryMappings, suggestMappings } from '@spineworkspace/mapping-studio'
import type { MappingDefinition } from '../../../../contracts/mapping-studio'

export function mappingCatalog() {
  return {
    ...getMappingStudioCatalog(),
    suggestions: [suggestMappings()],
    providerSuggestions: providerBindings.map(binding => suggestCategoryMappings(binding.providerId, binding.resourceType)),
    effectiveContract: compileMappingPlan({ tenantId: 'preview-tenant', workspaceId: 'preview-workspace', providerId: 'salesforce', category: 'crm', resourceType: 'account' }),
    canonicalWrite: 'not_performed',
    publication: 'governed_review_required',
    aiAssistance: 'not_invoked_deterministic_preview',
  }
}

export function mappingPreview(input: { mappings: MappingDefinition[]; kpiId: string; kpiValues: Record<string, number | null> }) {
  return previewMapping(input.mappings, input.kpiId, input.kpiValues)
}

export { evaluateKpi }
