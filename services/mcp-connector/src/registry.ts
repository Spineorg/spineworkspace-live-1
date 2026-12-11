import publicContract from '../contracts/public-tools.json'

export type McpToolKind = 'read' | 'propose'
export type JsonObjectSchema = {
  type: 'object'
  properties?: Record<string, unknown>
  required?: string[]
  additionalProperties?: boolean | Record<string, unknown>
  [key: string]: unknown
}

export type PublicMcpTool = {
  name: string
  description: string
  inputSchema: JsonObjectSchema
  annotations: {
    title: string
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint: boolean
    openWorldHint: boolean
  }
}

export type McpToolDefinition = {
  name: string
  description: string
  kind: McpToolKind
  domainId?: string
  evidence: 'sample' | 'not_observed'
  visibility: 'internal'
}

const readOnlyTools = new Set([
  'get_my_continuity',
  'get_active_context',
  'get_my_focus',
  'get_context',
  'get_changes',
  'get_related',
  'get_history',
  'get_commitments',
  'get_decisions',
  'get_permitted_memory',
  'get_relevant_knowledge',
  'get_prepared_work',
  'get_available_actions',
  'get_action_plan',
  'get_goals',
  'get_kpis',
  'get_signals',
  'get_work',
  'get_evidence',
  'get_business_context',
  'get_context_continuity',
  'get_entity_detail',
  'get_change_impact',
  'get_impact_summary',
])

const proposingTools = new Set(['assign_twin', 'prepare_action', 'approve_action', 'store_in_spine'])
const destructiveTools = new Set(['prepare_action', 'approve_action', 'store_in_spine'])

export const publicTools: PublicMcpTool[] = (publicContract as Omit<PublicMcpTool, 'annotations'>[]).map(tool => ({
  ...tool,
  annotations: {
    title: tool.name.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' '),
    readOnlyHint: readOnlyTools.has(tool.name),
    destructiveHint: destructiveTools.has(tool.name),
    idempotentHint: readOnlyTools.has(tool.name),
    openWorldHint: false,
  },
}))

if (publicTools.length !== 29 || new Set(publicTools.map(tool => tool.name)).size !== 29) {
  throw new Error('The ratified public MCP contract must contain exactly 29 unique tools')
}
if (publicTools.some(tool => /^(cap-|skill-|rag_)/.test(tool.name) || ['project_context', 'relay_state', 'handoff_agent'].includes(tool.name))) {
  throw new Error('An internal capability crossed the public MCP boundary')
}

export const publicToolNames = publicTools.map(tool => tool.name)
export const getPublicTool = (name: string) => publicTools.find(tool => tool.name === name) ?? null
export const publicToolKind = (name: string): McpToolKind => proposingTools.has(name) ? 'propose' : 'read'

const internal = (name: string, kind: McpToolKind, description: string): McpToolDefinition => ({
  name,
  kind,
  description,
  evidence: 'not_observed',
  visibility: 'internal',
})

export const internalCoreTools: McpToolDefinition[] = [
  ...publicTools.map(tool => internal(`cap-${tool.name}`, publicToolKind(tool.name), `Internal capability alias for ${tool.name}`)),
  internal('skill-continuity-handoff', 'read', 'Inspect an authorized cross-host handoff package'),
  internal('skill-discovery', 'read', 'Search authorized catalog and capability discovery'),
  internal('skill-governed-execution', 'propose', 'Prepare governed execution and verification'),
  internal('skill-schema-map', 'read', 'Inspect provider-to-Fabric schema mappings'),
  internal('skill-triage', 'read', 'Review memory observations before governed promotion'),
  internal('project_context', 'read', 'Internal Continuity Bridge context projection'),
  internal('relay_state', 'propose', 'Internal Continuity Bridge state relay proposal'),
  internal('handoff_agent', 'propose', 'Internal Continuity Bridge agent handoff proposal'),
]
