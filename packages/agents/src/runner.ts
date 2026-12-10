import { createHash } from 'node:crypto'
import { evaluateModelRoute } from '@spineworkspace/models.dev'
import { getAgentDefinition } from './registry'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export type AgentRunInput = {
  agentId: string
  workId: string
  profile: RuntimeProfile
  tenantId: string
  workspaceId: string
  contextRevision: number
  prompt: string
  autonomy?: 'read' | 'propose' | 'governed-act'
}

export function runAgent(input: AgentRunInput) {
  const agent = getAgentDefinition(input.agentId)
  const autonomy = input.autonomy || agent.autonomy
  if (autonomy === 'governed-act' && !input.prompt.trim()) throw new Error('Governed action requires an explicit prompt')
  if (!input.tenantId || !input.workspaceId || !input.contextRevision) throw new Error('Authorized tenant, workspace, and context revision are required')
  const evaluation = evaluateModelRoute(input.profile, input.prompt)
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify({ agent: agent.id, skills: agent.skills, work: input.workId, contextRevision: input.contextRevision, autonomy, prompt: input.prompt })).digest('hex').slice(0, 16)}`
  const trace = [
    { step: 'ContextAssembly', state: 'complete', revision: input.contextRevision },
    { step: 'SkillBinding', state: 'resolved', skills: agent.skills },
    { step: 'OneAccessEvaluation', state: 'allowed_read_only' },
    { step: 'ModelRouteEvaluation', state: evaluation.state },
    { step: 'ProposalStaged', state: autonomy === 'read' ? 'not_required' : 'frozen' },
  ]
  return {
    runId: `run_${createHash('sha1').update(`${agent.id}:${input.workId}:${Date.now()}`).digest('hex').slice(0, 12)}`,
    agentId: agent.id,
    skills: [...agent.skills],
    workId: input.workId,
    autonomy,
    state: autonomy === 'read' ? 'completed_read_only' : 'awaiting_human_approval',
    contextRevision: input.contextRevision,
    summary: evaluation.output,
    proposal: autonomy === 'read' ? null : { planHash, state: 'frozen', approvalRequired: true, execution: 'not_dispatched' },
    trace,
    simulated: true,
  }
}
