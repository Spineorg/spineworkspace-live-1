import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agentRegistry, getAgentSkills, getAgentTools, publicToolNames, runAgent } from '../dist/index.js'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const baseRun = { workId: 'WRK-402', profile: 'customer_zero', tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero', contextRevision: 14, prompt: 'Review the authorized evidence' }

test('agent registry exposes scoped coordinator, domain, and platform agents', () => {
  assert(agentRegistry.some(agent => agent.id === 'twin-coordinator'))
  assert(agentRegistry.some(agent => agent.id === 'connector-audit'))
  assert(agentRegistry.some(agent => agent.id === 'marketplace-onboarding'))
  assert.equal(new Set(agentRegistry.map(agent => agent.id)).size, agentRegistry.length)
  const rank = { read: 0, propose: 1, 'governed-act': 2 }
  const operations = new Set(['connector.binding.suspend', 'connector.binding.activate', 'account.health.update', 'marketplace.connection.publish'])
  for (const agent of agentRegistry) {
    assert(agent.allowedTools.length > 0, `Missing tools: ${agent.id}`)
    assert(agent.skills.length > 0, `Missing skills: ${agent.id}`)
    assert(agent.routes.length > 0, `Missing routes: ${agent.id}`)
    assert(rank[agent.autonomy] <= rank[agent.maxAutonomy], `Invalid autonomy: ${agent.id}`)
    for (const operation of agent.operations) assert(operations.has(operation), `Unknown operation: ${operation}`)
  }
})

test('all seven domain agents, current skills, and marketplace ownership are bound', () => {
  for (const id of ['churnshield', 'vaultguard', 'datasentinel', 'architectiq', 'templateforge', 'successpilot', 'dealdesk']) {
    assert(agentRegistry.some(agent => agent.id === id), `Missing agent: ${id}`)
  }
  assert.deepEqual(getAgentSkills('dealdesk'), ['spine-context', 'spine-deal-desk', 'payment-analysis', 'billing-operations'])
  assert(getAgentSkills('twin-coordinator').includes('payment-analysis'))
  assert(getAgentSkills('marketplace-onboarding').includes('spine-workspace'))
  const marketplace = agentRegistry.find(agent => agent.id === 'marketplace-onboarding')
  assert.deepEqual(marketplace.operations, ['marketplace.connection.publish', 'connector.binding.activate'])
})

test('agent tools exactly follow the ratified public MCP boundary and exclude self-approval', () => {
  const contract = JSON.parse(readFileSync(`${root}services/mcp-connector/contracts/public-tools.json`, 'utf8'))
  assert.deepEqual([...publicToolNames].sort(), contract.map(tool => tool.name).sort())
  assert.equal(publicToolNames.length, 29)
  for (const agent of agentRegistry) {
    assert(!agent.allowedTools.includes('approve_action'), `Agent can self-approve: ${agent.id}`)
    for (const tool of agent.allowedTools) assert(publicToolNames.includes(tool), `Unknown tool ${tool} on ${agent.id}`)
  }
  const tools = getAgentTools('marketplace-onboarding')
  assert(tools.includes('prepare_action'))
  assert(!tools.includes('store_in_spine'))
})

test('repository skill index covers every local skill and agent binding', () => {
  const index = JSON.parse(readFileSync(`${root}.agents/skills/index.json`, 'utf8'))
  const directories = readdirSync(`${root}.agents/skills`, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  assert.equal(index.version, 'spine-skills.v1')
  assert.deepEqual(index.skills.map(skill => skill.id).sort(), directories)
  for (const skill of index.skills) {
    assert(skill.description.length > 20)
    assert.match(skill.checksum, /^sha256:/)
    assert(skill.agents.length > 0)
    for (const agentId of skill.agents) assert(getAgentSkills(agentId).includes(skill.id))
  }
  for (const agent of agentRegistry) {
    for (const skillId of agent.skills) assert(index.skills.find(skill => skill.id === skillId)?.agents.includes(agent.id), `Missing reverse binding: ${agent.id}/${skillId}`)
  }
})

test('read-only runs complete without dispatching actions', () => {
  const result = runAgent({ ...baseRun, agentId: 'renewal-context', profile: 'external', tenantId: 'tenant-external', workspaceId: 'workspace-external', prompt: 'Summarize renewal evidence' })
  assert.equal(result.state, 'completed_read_only')
  assert.equal(result.proposal, null)
  assert.equal(result.autonomy, 'read')
  assert(result.skills.includes('payment-analysis'))
  assert(result.trace.some(step => step.step === 'SkillBinding' && step.state === 'resolved'))
  assert.equal(result.simulated, true)
})

test('governed proposals remain frozen pending human approval and independent readback', () => {
  const result = runAgent({ ...baseRun, agentId: 'connector-audit', prompt: 'Suspend stale binding', autonomy: 'governed-act', requestedTools: ['get_entity_detail', 'prepare_action'] })
  assert.equal(result.state, 'awaiting_human_approval')
  assert.equal(result.operation, 'connector.binding.suspend')
  assert.equal(result.proposal.state, 'frozen')
  assert.equal(result.proposal.approvalRequired, true)
  assert.equal(result.proposal.execution, 'not_dispatched')
  assert.equal(result.proposal.readback, 'not_observed')
  assert.match(result.proposal.planHash, /^sha256:[0-9a-f]{64}$/)
  assert(result.trace.some(step => step.step === 'OneAccessEvaluation' && step.state === 'allowed_proposal_only'))
})

test('runner refuses autonomy, tool, and operation escalation', () => {
  assert.throws(() => runAgent({ ...baseRun, agentId: 'renewal-context', autonomy: 'governed-act' }), /autonomy_escalation_denied/)
  assert.throws(() => runAgent({ ...baseRun, agentId: 'twin-coordinator', requestedTools: ['not_a_tool'] }), /unknown_tool/)
  assert.throws(() => runAgent({ ...baseRun, agentId: 'renewal-context', requestedTools: ['prepare_action'] }), /tool_not_allowed/)
  assert.throws(() => runAgent({ ...baseRun, agentId: 'marketplace-onboarding', operation: 'connector.binding.suspend' }), /operation_not_allowed/)
  assert.throws(() => runAgent({ ...baseRun, agentId: 'marketplace-onboarding', autonomy: 'governed-act' }), /governed_operation_required/)
})

test('marketplace agent freezes the requested publication without dispatching', () => {
  const result = runAgent({ ...baseRun, agentId: 'marketplace-onboarding', prompt: 'Publish the reviewed connector manifest', autonomy: 'governed-act', operation: 'marketplace.connection.publish', requestedTools: ['get_evidence', 'prepare_action'] })
  assert.equal(result.state, 'awaiting_human_approval')
  assert.equal(result.operation, 'marketplace.connection.publish')
  assert.equal(result.proposal.execution, 'not_dispatched')
  assert.equal(result.scope.tenantId, baseRun.tenantId)
})

test('plan hashes bind tenant scope and requested tool scope', () => {
  const first = runAgent({ ...baseRun, agentId: 'twin-coordinator', requestedTools: ['get_kpis'] })
  const otherTenant = runAgent({ ...baseRun, agentId: 'twin-coordinator', tenantId: 'tenant-other', requestedTools: ['get_kpis'] })
  const otherTools = runAgent({ ...baseRun, agentId: 'twin-coordinator', requestedTools: ['get_kpis', 'get_work'] })
  assert.notEqual(first.proposal.planHash, otherTenant.proposal.planHash)
  assert.notEqual(first.proposal.planHash, otherTools.proposal.planHash)
  assert.notEqual(otherTenant.proposal.planHash, otherTools.proposal.planHash)
})
