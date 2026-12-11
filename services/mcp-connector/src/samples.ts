import { evaluateKpi, getMappingStudioCatalog } from '@spineworkspace/mapping-studio'
import type { McpPrincipal } from './auth'

const sample = (name: string, data: unknown) => ({
  state: 'sample',
  evidence: 'sample_data_not_live_observation',
  tool: name,
  data,
})

export function developmentSample(name: string, args: Record<string, unknown>, principal: McpPrincipal) {
  switch (name) {
    case 'ask_twin':
      return sample(name, { answer: 'Sample grounded response: review the unresolved renewal risk, verify the evidence, and prepare the executive sponsor review.', citations: ['Living Note v12', 'Book of Records #184', 'Call 14:22'], simulated: true })
    case 'get_kpis': {
      const catalog = getMappingStudioCatalog()
      const nrr = evaluateKpi('nrr', { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 })
      const winRate = evaluateKpi('win-rate', { won: 40, lost: 10 })
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(50, args.limit)) : 50
      return sample(name, catalog.kpis.slice(0, limit).map(kpi => ({
        id: kpi.id,
        domain: kpi.domain,
        label: kpi.label,
        target: kpi.target ?? null,
        dependencies: kpi.dependencies,
        mappingState: kpi.available ? 'mapped_sample' : 'mapping_required',
        result: kpi.id === 'nrr' ? nrr : kpi.id === 'win-rate' ? winRate : { state: 'unavailable', value: null },
      })))
    }
    case 'get_business_context': {
      const mappingStudio = getMappingStudioCatalog()
      return sample(name, { organization: 'Example Technologies', businessModel: 'product', industry: 'Technology & Software', role: 'Customer Success Manager', objectives: ['grr 95%', 'adoption 80%', 'renewal coverage 100%'], contextRevision: 14, mappingStudio: { version: mappingStudio.version, entities: mappingStudio.entities, objectModels: mappingStudio.objectModels, connectorObjects: mappingStudio.connectorObjects, discoveryCoverage: mappingStudio.discoveryCoverage, relationships: mappingStudio.relationships, categories: mappingStudio.categories, traits: mappingStudio.traits, providerBindings: mappingStudio.providerBindings, mappingLayers: mappingStudio.mappingLayers, mandatoryPolicies: mappingStudio.mandatoryPolicies, agentContract: mappingStudio.agentContract, sourceMetadata: mappingStudio.sourceMetadata, loopPolicies: mappingStudio.loopPolicies, canonicalWrite: 'not_performed', publication: 'governed_review_required' } })
    }
    case 'get_context':
      return sample(name, { bundle: args.context_id, contextType: args.context_type, contextRevision: 14, actorScope: `${principal.subjectType}:${principal.subjectId} · workspace:${principal.workspaceId}`, includedEntities: '4 accounts · 3 decisions · 7 living notes', redactedFields: ['secret_refs', 'private_notes', 'billing_pii'], parity: 'human_agent_parity_sample' })
    case 'get_active_context':
      return sample(name, { tenantId: principal.tenantId, workspaceId: principal.workspaceId, profile: principal.profile, subjectType: principal.subjectType, subjectId: principal.subjectId, contextRevision: 14 })
    case 'get_available_actions':
      return sample(name, { read: ['context.bundle.read', 'memory.search', 'evidence.bundle.read'], propose: ['connector.binding.suspend', 'memory.observation.promote', 'configuration.promote'], governedAct: [] })
    case 'get_action_plan':
      return sample(name, { planHash: args.execution_plan_ref, state: 'awaiting_approval', targetCapability: 'connector.binding.suspend', approval: 'Org Admin required', dispatched: false })
    case 'get_changes':
      return sample(name, [{ action: 'configuration.proposal.created', actor: 'Priya Nair', outcome: 'Approval required', correlationId: 'corr_a71c_183' }])
    case 'get_commitments':
      return sample(name, [{ title: 'Executive sponsor review', owner: 'Nirmal Prince', due: 'Thursday', state: 'open' }, { title: 'Adoption analysis', owner: 'Maya Thomas', due: 'Tomorrow', state: 'open' }])
    case 'get_context_continuity':
    case 'get_my_continuity':
      return sample(name, { work_id: 'WRK-402', contextRevision: 14, sourceHost: 'Web', targetHost: 'Claude Code', state: 'eligible', privateMemoryTransferred: false, executionGrants: [] })
    case 'get_decisions':
      return sample(name, [{ id: 'DEC-0312', title: 'Platform boundary', state: 'recorded', owner: 'Nirmal Prince', version: 'v3' }])
    case 'get_entity_detail': {
      const catalog = getMappingStudioCatalog()
      const schema = catalog.entities.find(entity => entity.id === args.entity_id || entity.name.toLowerCase() === String(args.entity_id ?? '').toLowerCase())
      const objectModel = catalog.objectModels.find(entity => entity.id === args.entity_id || entity.name.toLowerCase() === String(args.entity_id ?? '').toLowerCase())
      return sample(name, { id: args.entity_id, title: schema?.name ?? objectModel?.name ?? 'Northwind Systems', class: 'Business Entity', version: catalog.version, verification: 'sample_reconciled', sourceAuthority: 'Salesforce + Living KB', schema: schema ?? null, objectModel: objectModel ?? null, relationships: schema ? catalog.relationships.filter(relationship => relationship.from === schema.id || relationship.to === schema.id) : [] })
    }
    case 'get_evidence':
      return sample(name, { correlationId: 'corr_5bc0_179', chain: ['Identity', 'One Access', 'Proposal', 'Approval', 'Governed Dispatch', 'Provider Readback', 'Spine Version', 'Projection Refresh'] })
    case 'get_goals':
      return sample(name, [{ id: 'grr', target: '95%', label: 'Gross revenue retention' }, { id: 'adoption', target: '80%', label: 'Customer adoption' }, { id: 'renewals', target: '100%', label: 'Renewal forecast coverage' }])
    case 'get_history':
      return sample(name, [{ actor: 'Continuity teammate', action: 'Knowledge publication reconciled', outcome: 'Readback matched', correlationId: 'corr_5bc0_179' }])
    case 'get_change_impact':
      return sample(name, { entityId: args.entity_id ?? null, changeId: args.change_id ?? null, direction: 'negative', magnitude: 'high_sample', affected: ['renewal KPI', 'executive sponsor commitment'], evidence: ['sample_evidence_184'] })
    case 'get_impact_summary':
      return sample(name, { risk: 'High', affected: '1 production webhook binding', consequence: 'Dependent MCP and agent grants would be invalidated', rollback: 'Required proposal' })
    case 'get_my_focus':
      return sample(name, { priorities: ['Review Northwind renewal risk', 'Confirm Acme success plan milestones', 'Prepare Boxline executive briefing'] })
    case 'get_prepared_work':
      return sample(name, [{ artifact: 'HubSpot Binding Cleanup', version: 'v4', state: 'local_draft', sourceSession: 'WRK-402' }])
    case 'get_permitted_memory':
      return sample(name, { scope: args.scope ?? 'all', organizational: 'read_only', personal: 'private', agentic: 'bounded_session', privateSharedBoundary: 'explicit_promotion_only' })
    case 'get_related':
      return sample(name, { account: args.context_id, decision: 'DEC-0312', receipt: 'exe_0179', livingNote: 'note-184' })
    case 'get_relevant_knowledge':
      return sample(name, { query: args.query, title: 'Enterprise Renewal Playbook & Pricing Guardrails', version: 'v12', freshness: 'sample · 4m ago', citations: ['Salesforce', 'Call 14:22', 'PDF p.4'] })
    case 'get_signals':
      return sample(name, [{ account: 'Northwind Systems', signal: 'Renewal risk increased', evidence: ['Unresolved support escalation', 'Missed stakeholder check-in'], nextAction: 'Schedule executive sponsor review' }])
    case 'get_work':
      return sample(name, { work_id: 'WRK-402', title: 'HubSpot Sync Audit', contextRevision: 14, state: 'awaiting_approval', proposal: 'Suspend stale HubSpot webhook binding' })
    default:
      return sample(name, { message: 'Development sample only. No live provider observation or execution was performed.' })
  }
}
