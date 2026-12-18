import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { syncConnectorsRegistry } from '../tools/sync-connectors-registry.mjs'
import { syncSkillsRegistry } from '../tools/sync-skills-registry.mjs'
import { syncAgentsRegistry } from '../tools/sync-agents-registry.mjs'
import {
  createDelegationStore,
  delegateFromTwin,
} from '../packages/agents/dist/index.js'

const root = new URL('..', import.meta.url).pathname

test('connectors registry and MCP tool-manifest have zero drift and enforce approve_action as sole destructive gate', () => {
  const result = syncConnectorsRegistry(root, { check: true })
  assert.equal(result.ok, true, `Connectors registry drift: ${JSON.stringify(result)}`)
  assert.deepEqual(result.drifted, [])
  assert.equal(result.summary.governedConnectors, 26)
  assert.equal(result.summary.rovoBound, false)
  assert.equal(result.summary.liveConnectionsObserved, 0)
  assert.equal(result.summary.toolManifestCount, 29)

  const manifest = JSON.parse(readFileSync(join(root, 'services/mcp-connector/tool-manifest.json'), 'utf8'))
  assert.equal(manifest.name, 'iw-spine-network')
  assert.equal(manifest.deprecated, false)
  assert.equal(manifest.tools.length, 29)
  const destructive = manifest.tools.filter(t => t.annotations.destructiveHint).map(t => t.name)
  assert.deepEqual(destructive, ['approve_action'])
})

test('unified skills registry and packages/skills validator pass with zero drift across all 25 skills', () => {
  const result = syncSkillsRegistry(root, { check: true })
  assert.equal(result.ok, true, `Skills registry drift: ${JSON.stringify(result)}`)
  assert.deepEqual(result.drifted, [])
  assert.equal(result.summary.governedAgentSkills, 13)
  assert.equal(result.summary.agentSkillBindings, 39)
  assert.equal(result.summary.runtimeSubstrateSkills, 12)
  assert.equal(result.summary.runtimeSkillPacks, 5)
  assert.equal(result.summary.totalSkillsAcrossPlanes, 25)

  const validate = spawnSync(process.execPath, ['packages/skills/scripts/validate-skills.mjs'], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(validate.status, 0, validate.stderr)
  const parsed = JSON.parse(validate.stdout)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.skills, 12)
})

test('canonical agents registry has zero drift and covers all 12 TS agents plus Python ADK spine-guide', () => {
  const result = syncAgentsRegistry(root, { check: true })
  assert.equal(result.ok, true, `Agents registry drift: ${JSON.stringify(result)}`)
  assert.deepEqual(result.drifted, [])
  assert.equal(result.summary.canonicalAgents, 12)
  assert.deepEqual(result.summary.families, { coordinator: 1, domain: 5, platform: 6 })
  assert.equal(result.summary.totalSkillBindings, 39)
  assert.equal(result.summary.externalRuntimeAgents, 1)
})

test('Twin delegates to a domain and a specialized agent with scoped retrieval, domain isolation, tenant isolation, and approval blocking', () => {
  const store = createDelegationStore()
  const record = delegateFromTwin(
    {
      workId: 'WRK-901',
      profile: 'customer_zero',
      tenantId: 'tenant-alpha',
      workspaceId: 'ws-alpha',
      contextRevision: 7,
      prompt: 'Coordinate renewal review and audit stale CRM connector binding',
      delegations: [
        {
          agentId: 'dealdesk',
          domain: 'sales',
          prompt: 'Evaluate deal pricing and renewal KPIs',
          autonomy: 'propose',
          requestedTools: ['get_kpis', 'get_business_context'],
        },
        {
          agentId: 'connector-audit',
          domain: 'integrations',
          prompt: 'Prepare suspension proposal for stale HubSpot binding',
          autonomy: 'governed-act',
          requestedTools: ['get_entity_detail', 'prepare_action'],
          operation: 'connector.binding.suspend',
        },
      ],
    },
    store,
  )

  assert.equal(record.coordinatorId, 'twin-coordinator')
  assert.equal(record.delegatedRuns.length, 2)
  assert.equal(record.delegatedRuns[0].family, 'domain')
  assert.equal(record.delegatedRuns[1].family, 'platform')

  // Governed act at maximum autonomy remains blocked pending explicit human approval
  const auditRun = record.delegatedRuns[1].run
  assert.equal(auditRun.state, 'awaiting_human_approval')
  assert.equal(auditRun.proposal.state, 'frozen')
  assert.equal(auditRun.proposal.approvalRequired, true)
  assert.equal(auditRun.proposal.execution, 'not_dispatched')
  assert.equal(record.approvalGate.anyApprovalRequired, true)
  assert.equal(record.approvalGate.allUnapprovedActsBlocked, true)
  assert.equal(record.approvalGate.selfApprovalBlocked, true)

  // Scoped retrieval succeeds for owning tenant/workspace and denies cross-tenant/cross-workspace reads
  const retrieved = store.getRun(record.delegationId, 'tenant-alpha', 'ws-alpha')
  assert.equal(retrieved.delegationId, record.delegationId)
  assert.throws(() => store.getRun(record.delegationId, 'tenant-beta', 'ws-alpha'), /cross_tenant_access_denied/)
  assert.throws(() => store.getRun(record.delegationId, 'tenant-alpha', 'ws-other'), /cross_workspace_access_denied/)

  // Domain isolation: domain agent cannot be widened outside its authorized domain
  assert.throws(
    () =>
      delegateFromTwin({
        workId: 'WRK-902',
        profile: 'customer_zero',
        tenantId: 'tenant-alpha',
        workspaceId: 'ws-alpha',
        contextRevision: 7,
        prompt: 'Attempt cross-domain widening',
        delegations: [
          {
            agentId: 'dealdesk',
            domain: 'support',
            prompt: 'Inspect support queue',
          },
        ],
      }),
    /domain_scope_denied:dealdesk:support/,
  )

  // Non-Twin coordinator and unregistered agents are rejected
  assert.throws(
    () =>
      delegateFromTwin({
        coordinatorId: 'dealdesk',
        workId: 'WRK-903',
        profile: 'customer_zero',
        tenantId: 'tenant-alpha',
        workspaceId: 'ws-alpha',
        contextRevision: 7,
        prompt: 'Unauthorized coordinator',
        delegations: [{ agentId: 'renewal-context', domain: 'cs', prompt: 'Check renewal' }],
      }),
    /only_twin_may_coordinate_delegation/,
  )
  assert.throws(
    () =>
      delegateFromTwin({
        workId: 'WRK-904',
        profile: 'customer_zero',
        tenantId: 'tenant-alpha',
        workspaceId: 'ws-alpha',
        contextRevision: 7,
        prompt: 'Unregistered agent',
        delegations: [{ agentId: 'rogue-agent', domain: 'sales', prompt: 'Bypass registry' }],
      }),
    /unknown_agent:rogue-agent/,
  )
})
