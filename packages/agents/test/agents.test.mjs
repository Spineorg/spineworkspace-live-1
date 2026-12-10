import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { agentRegistry, getAgentSkills, runAgent } from '../dist/index.js'

test('agent registry exposes coordinator and scoped domain agents', () => {
  assert(agentRegistry.some(agent => agent.id === 'twin-coordinator'))
  assert(agentRegistry.some(agent => agent.id === 'connector-audit'))
  assert(agentRegistry.every(agent => agent.allowedTools.length > 0))
  assert(agentRegistry.every(agent => agent.skills.length > 0))
  assert.equal(new Set(agentRegistry.map(agent => agent.id)).size, agentRegistry.length)
})

test('all seven domain agents and the payment skill are bound', () => {
  for (const id of ['churnshield', 'vaultguard', 'datasentinel', 'architectiq', 'templateforge', 'successpilot', 'dealdesk']) {
    assert(agentRegistry.some(agent => agent.id === id), `Missing agent: ${id}`)
  }
  assert.deepEqual(getAgentSkills('dealdesk'), ['spine-deal-desk', 'payment-analysis', 'billing-operations'])
  assert(getAgentSkills('twin-coordinator').includes('payment-analysis'))
})

test('repository skill index covers every local skill and agent binding', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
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
})

test('read-only runs complete without dispatching actions', () => {
  const result = runAgent({ agentId: 'renewal-context', workId: 'WRK-402', profile: 'external', tenantId: 'tenant-external', workspaceId: 'workspace-external', contextRevision: 14, prompt: 'Summarize renewal evidence' })
  assert.equal(result.state, 'completed_read_only')
  assert.equal(result.proposal, null)
  assert.equal(result.autonomy, 'read')
  assert(result.skills.includes('payment-analysis'))
  assert(result.trace.some(step => step.step === 'SkillBinding' && step.state === 'resolved'))
  assert.equal(result.simulated, true)
})

test('proposed actions remain frozen pending human approval', () => {
  const result = runAgent({ agentId: 'connector-audit', workId: 'WRK-402', profile: 'customer_zero', tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero', contextRevision: 14, prompt: 'Suspend stale binding', autonomy: 'governed-act' })
  assert.equal(result.state, 'awaiting_human_approval')
  assert.equal(result.proposal.state, 'frozen')
  assert.equal(result.proposal.approvalRequired, true)
  assert.equal(result.proposal.execution, 'not_dispatched')
  assert.match(result.proposal.planHash, /^sha256:/)
})
