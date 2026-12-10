import test from 'node:test'
import assert from 'node:assert/strict'
import { agentRegistry, runAgent } from '../dist/index.js'

test('agent registry exposes coordinator and scoped domain agents', () => {
  assert(agentRegistry.some(agent => agent.id === 'twin-coordinator'))
  assert(agentRegistry.some(agent => agent.id === 'connector-audit'))
  assert(agentRegistry.every(agent => agent.allowedTools.length > 0))
})

test('read-only runs complete without dispatching actions', () => {
  const result = runAgent({ agentId: 'renewal-context', workId: 'WRK-402', profile: 'external', tenantId: 'tenant-external', workspaceId: 'workspace-external', contextRevision: 14, prompt: 'Summarize renewal evidence' })
  assert.equal(result.state, 'completed_read_only')
  assert.equal(result.proposal, null)
  assert.equal(result.autonomy, 'read')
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
