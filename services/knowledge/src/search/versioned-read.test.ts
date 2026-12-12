import { describe, expect, it } from 'vitest'
import { SearchService } from './service'
import type { KnowledgeAuthority } from '../knowledge-authority'
import type { KnowledgeRecord, VersionedKnowledgeStore } from '../sync/contracts'

const actor: KnowledgeAuthority = { tenantId: 'synthetic-tenant', workspaceId: 'synthetic-workspace', userId: 'alice', role: 'reader' }
const record = (overrides: Partial<KnowledgeRecord> = {}): KnowledgeRecord => ({
  schemaVersion: 1, tenantId: actor.tenantId, workspaceId: actor.workspaceId, sourceId: 'synthetic-github', id: 'guide', revision: 1,
  approval: 'approved', category: 'knowledge', title: 'Synthetic guide', text: 'Approved architecture context',
  access: { scope: 'organization', ownerActorId: 'reviewer', allowedActorIds: ['alice'] },
  provenance: { sourceUrl: 'https://example.invalid/repository', sourceRevision: 'fixture-sha-1', link: 'https://example.invalid/guide' },
  updatedAt: '2026-12-12T00:00:00.000Z', ...overrides,
})
// Deliberately returns unfiltered rows: the shared service must enforce its own boundary.
const store = (rows: KnowledgeRecord[]) => ({ listLatest: async () => structuredClone(rows) }) satisfies Pick<VersionedKnowledgeStore, 'listLatest'>
const service = new SearchService({}, null)
const read = (rows: KnowledgeRecord[], tool = 'get_my_continuity', args = {}, authority = actor) => service.readVersioned(tool, args, authority, store(rows))

describe('versioned Knowledge read boundary', () => {
  it('excludes another tenant, workspace, actor and every unapproved state', async () => {
    const rows = [record(), record({ id: 'tenant', tenantId: 'elsewhere' }), record({ id: 'workspace', workspaceId: 'elsewhere' }),
      record({ id: 'actor', access: { scope: 'organization', ownerActorId: 'bob', allowedActorIds: [] } }),
      ...(['pending', 'revoked', 'tombstone'] as const).map(approval => record({ id: approval, approval }))]
    expect((await read(rows)).records.map(value => value.id)).toEqual(['guide'])
  })

  it('selects the latest revision before approval, ACL or query filtering', async () => {
    expect((await read([record(), record({ revision: 2, approval: 'pending' })])).records).toEqual([])
    expect((await read([record({ revision: 3, approval: 'revoked' }), record()])).records).toEqual([])
    expect((await read([record(), record({ revision: 2, access: { scope: 'organization', ownerActorId: 'bob', allowedActorIds: [] } })])).records).toEqual([])
    expect((await read([record(), record({ revision: 2, text: 'Replacement' })], 'get_relevant_knowledge', { query: 'architecture' })).records).toEqual([])
  })

  it('never exposes another participant personal memory, even with a shared ACL', async () => {
    const rows = [record({ id: 'mine', category: 'memory', access: { scope: 'personal', ownerActorId: 'alice', allowedActorIds: [] } }),
      record({ id: 'theirs', category: 'memory', access: { scope: 'personal', ownerActorId: 'bob', allowedActorIds: ['alice'] } }), record()]
    expect((await read(rows, 'get_permitted_memory', { scope: 'personal' })).records.map(value => value.id)).toEqual(['mine'])
    expect((await read(rows, 'get_permitted_memory', { scope: 'org' })).records.map(value => value.id)).toEqual(['guide'])
  })

  it('preserves revision and provenance but omits authorization metadata', async () => {
    const result = await read([record(), record({ revision: 4, provenance: { sourceUrl: 'https://example.invalid/repository', sourceRevision: 'fixture-sha-4', link: 'https://example.invalid/guide/revisions/4' } })])
    expect(result.records[0].revision).toBe(4)
    expect(result.records[0].provenance.sourceRevision).toBe('fixture-sha-4')
    expect(JSON.stringify(result)).not.toMatch(/allowedActorIds|ownerActorId|synthetic-tenant|synthetic-workspace/)
    expect(result.canonicalPromotion).toBe('not_permitted')
  })

  it('keeps projection revision stable for replay and changes it for a visible update', async () => {
    const first = await read([record()])
    expect((await read([record(), record()])).revision).toBe(first.revision)
    expect((await read([record(), record({ id: 'secret', tenantId: 'elsewhere' })])).revision).toBe(first.revision)
    expect((await read([record({ revision: 2, text: 'Revised context' })])).revision).not.toBe(first.revision)
  })

  it('filters decisions and categories through the same source boundary', async () => {
    const rows = [record(), record({ id: 'decision', category: 'decision' }), record({ id: 'private-decision', category: 'decision', approval: 'pending' })]
    expect((await read(rows, 'get_decisions')).records.map(value => value.id)).toEqual(['decision'])
    expect((await read(rows, 'get_permitted_memory', { category: 'decision' })).records.map(value => value.id)).toEqual(['decision'])
  })

  it('bounds context excerpts for the existing MCP gateway response limit', async () => {
    const result = await read([record({ text: 'x'.repeat(5000) })])
    expect(result.records[0].text).toHaveLength(4000)
    expect(result.records[0].textTruncated).toBe(true)
    expect(result.records[0].provenance.link).toBe('https://example.invalid/guide')
  })

  it('rejects unresolved authority, forged scope arguments and unsupported tools', async () => {
    await expect(read([record()], 'get_my_continuity', {}, { ...actor, role: 'suspended' })).rejects.toThrow('knowledge_authority_required')
    await expect(read([record()], 'get_my_continuity', {}, { ...actor, userId: '' })).rejects.toThrow('knowledge_authority_required')
    await expect(read([record()], 'get_relevant_knowledge', { query: 'context', tenant_id: 'elsewhere' })).rejects.toThrow('knowledge_read_invalid_arguments')
    await expect(read([record()], 'new_public_tool')).rejects.toThrow('knowledge_tool_not_supported')
  })

  it('fails closed on conflicting source revisions or storage failure', async () => {
    await expect(read([record(), record({ text: 'Different content at same revision' })])).rejects.toThrow('knowledge_revision_conflict')
    await expect(service.readVersioned('get_decisions', {}, actor, { listLatest: async () => { throw new Error('storage offline') } } satisfies Pick<VersionedKnowledgeStore, 'listLatest'>)).rejects.toThrow('storage offline')
  })
})
