import { compileMappingPlan, evaluateKpi, getMappingStudioCatalog, previewMapping, providerBindings, suggestCategoryMappings, suggestMappings } from '@spineworkspace/mapping-studio'
import type { MappingDefinition } from '../../../../contracts/mapping-studio'
import { z } from 'zod'
import { resolveCurrentAuthority, type CurrentMembershipResolver } from './current-authority'

export const mappingPreviewSchema = z.object({
  mappings: z.array(z.object({
    entityId: z.string().trim().min(1).max(80),
    category: z.string().trim().max(80).optional(),
    resourceType: z.string().trim().max(80).optional(),
    providerId: z.string().trim().max(80).optional(),
    bindingVersion: z.string().trim().max(80).optional(),
    mappings: z.array(z.object({
      sourceField: z.string().trim().min(1).max(240),
      targetField: z.string().trim().min(1).max(240),
      transform: z.enum(['identity', 'trim', 'lowercase', 'to_decimal', 'to_timestamp', 'coalesce']).optional(),
      reviewRequired: z.boolean().optional(),
      reason: z.string().max(500).optional(),
    })).max(200),
  })).max(20),
  kpiId: z.string().trim().min(1).max(80).optional(),
  kpiValues: z.record(z.string(), z.number().nullable()).optional(),
}).refine(input => (input.kpiId === undefined) === (input.kpiValues === undefined), {
  message: 'kpiId and kpiValues are required together for a KPI preview',
})

export async function resolveKpiMappingAuthority(request: Request, membership?: CurrentMembershipResolver) {
  const authority = await resolveCurrentAuthority(request, membership, undefined, true)
  if (!authority.ok) return authority
  if (!authority.context.roles.includes('admin')) {
    return { ok: false, status: 403, code: 'kpi_mapping_admin_required' } as const
  }
  return authority
}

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

export function mappingPreview(input: { mappings: MappingDefinition[]; kpiId?: string; kpiValues?: Record<string, number | null> }) {
  return previewMapping(input.mappings, input.kpiId ?? null, input.kpiValues)
}

export { evaluateKpi }
