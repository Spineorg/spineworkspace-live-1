import { createHash } from 'node:crypto'
import { evaluateModelRoute } from '@spineworkspace/models.dev'
import { getAgentDefinition, publicToolNames, type AgentAutonomy, type AgentGovernedOperation } from './registry'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export type AgentRunInput = {
  agentId: string
  workId: string
  profile: RuntimeProfile
  tenantId: string
  workspaceId: string
  contextRevision: number
  prompt: string
  autonomy?: AgentAutonomy
  requestedTools?: string[]
  operation?: AgentGovernedOperation | null
}

const autonomyRank: Record<AgentAutonomy, number> = { read: 0, propose: 1, 'governed-act': 2 }

export function runAgent(input: AgentRunInput) {
  const agent = getAgentDefinition(input.agentId)
  const autonomy = input.autonomy || agent.autonomy
  if (autonomyRank[autonomy] > autonomyRank[agent.maxAutonomy]) throw new Error('autonomy_escalation_denied')
  if (!input.prompt.trim() || !input.workId.trim()) throw new Error('Agent run requires explicit work and prompt')
  if (!input.tenantId.trim() || !input.workspaceId.trim() || !Number.isInteger(input.contextRevision) || input.contextRevision < 1) {
    throw new Error('Authorized tenant, workspace, and context revision are required')
  }

  const requestedTools = [...new Set(input.requestedTools ?? [])].sort()
  for (const tool of requestedTools) {
    if (!publicToolNames.includes(tool)) throw new Error(`unknown_tool:${tool}`)
    if (!agent.allowedTools.includes(tool)) throw new Error(`tool_not_allowed:${tool}`)
  }
  const operation = input.operation === null ? undefined : input.operation ?? (agent.operations.length === 1 ? agent.operations[0] : undefined)
  if (operation && !agent.operations.includes(operation)) throw new Error(`operation_not_allowed:${operation}`)
  if (autonomy === 'governed-act' && !operation) throw new Error('governed_operation_required')

  const evaluation = evaluateModelRoute(input.profile, input.prompt)
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify({
    version: 'spine-agent-run.v2',
    profile: input.profile,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    agent: agent.id,
    skills: agent.skills,
    allowedTools: agent.allowedTools,
    requestedTools,
    operation,
    work: input.workId,
    contextRevision: input.contextRevision,
    autonomy,
    prompt: input.prompt,
    model: evaluation.selectedModel,
  })).digest('hex')}`
  const trace = [
    { step: 'ContextAssembly', state: 'complete', revision: input.contextRevision },
    { step: 'SkillBinding', state: 'resolved', skills: agent.skills },
    { step: 'ToolScopeValidation', state: 'resolved', tools: requestedTools },
    { step: 'OneAccessEvaluation', state: autonomy === 'read' ? 'allowed_read_only' : 'allowed_proposal_only' },
    { step: 'ModelRouteEvaluation', state: evaluation.state },
    { step: 'ProposalStaged', state: autonomy === 'read' ? 'not_required' : 'frozen' },
  ]
  return {
    runId: `run_${createHash('sha1').update(`${agent.id}:${input.workId}:${Date.now()}`).digest('hex').slice(0, 12)}`,
    agentId: agent.id,
    skills: [...agent.skills],
    workId: input.workId,
    scope: { profile: input.profile, tenantId: input.tenantId, workspaceId: input.workspaceId },
    autonomy,
    operation: operation ?? null,
    requestedTools,
    state: autonomy === 'read' ? 'completed_read_only' : 'awaiting_human_approval',
    contextRevision: input.contextRevision,
    summary: evaluation.output,
    proposal: autonomy === 'read' ? null : { planHash, state: 'frozen', approvalRequired: true, execution: 'not_dispatched', readback: 'not_observed' },
    trace,
    simulated: true,
  }
}
