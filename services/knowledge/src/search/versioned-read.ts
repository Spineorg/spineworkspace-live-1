import { z } from 'zod'
import { SOURCE_REVIEW_ROLES, type KnowledgeAuthority } from '../knowledge-authority'
import type { KnowledgeRecord, VersionedKnowledgeStore } from '../sync/contracts'

export const knowledgeReadTools = ['get_relevant_knowledge', 'get_decisions', 'get_permitted_memory', 'get_my_continuity'] as const
export type KnowledgeReadTool = typeof knowledgeReadTools[number]
const empty = z.object({}).strict()
const argumentsByTool = {
  get_relevant_knowledge: z.object({ query: z.string(), limit: z.number().int().min(1).max(20).optional() }).strict(),
  get_decisions: empty,
  get_permitted_memory: z.object({ scope: z.enum(['org', 'personal', 'all']).optional(), category: z.string().max(120).optional() }).strict(),
  get_my_continuity: empty,
}
const compareId = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0
const readRoles = new Set<string>([...SOURCE_REVIEW_ROLES, 'viewer', 'reader', 'read-only'])

function permitted(record: KnowledgeRecord, authority: KnowledgeAuthority) {
  if (record.tenantId !== authority.tenantId || record.workspaceId !== authority.workspaceId || record.approval !== 'approved') return false
  if (record.access.ownerActorId === authority.userId) return true
  return record.access.scope === 'organization' && record.access.allowedActorIds.includes(authority.userId)
}

function project(record: KnowledgeRecord) {
  // ACLs, actor IDs, ingestion payloads and retry state are never read projections.
  return {
    id: record.id, sourceId: record.sourceId, revision: record.revision,
    category: record.category, title: record.title, text: record.text.slice(0, 4000),
    textTruncated: record.text.length > 4000,
    scope: record.access.scope === 'organization' ? 'org' as const : 'personal' as const,
    provenance: { ...record.provenance }, updatedAt: record.updatedAt,
    approval: 'approved' as const, role: 'context_item' as const,
  }
}

/**
 * A versioned source adapter for the existing Knowledge read service. Authority
 * must come from a current membership resolver, never request arguments. Index
 * candidates cannot grant access. A newer pending/revoked version hides history.
 * This first adapter is synthetic; no production source or storage is selected.
 */
export async function readVersionedKnowledge(
  tool: string,
  args: Record<string, unknown>,
  authority: KnowledgeAuthority,
  store: Pick<VersionedKnowledgeStore, 'listLatest'>,
) {
  if (!knowledgeReadTools.includes(tool as KnowledgeReadTool)) throw new Error('knowledge_tool_not_supported')
  if (!authority?.tenantId || !authority.workspaceId || !authority.userId || !readRoles.has(authority.role)) {
    throw new Error('knowledge_authority_required')
  }
  const parsed = argumentsByTool[tool as KnowledgeReadTool].safeParse(args)
  if (!parsed.success) throw new Error('knowledge_read_invalid_arguments')
  if (!store) throw new Error('knowledge_store_unconfigured')
  const input = parsed.data as { query?: string; limit?: number; scope?: string; category?: string }
  const candidates = await store.listLatest({ tenantId: authority.tenantId, workspaceId: authority.workspaceId, actorId: authority.userId })
  const latest = new Map<string, KnowledgeRecord>()
  for (const record of candidates) {
    if (record.tenantId !== authority.tenantId || record.workspaceId !== authority.workspaceId) continue
    const key = JSON.stringify([record.sourceId, record.id])
    const previous = latest.get(key)
    if (!previous || record.revision > previous.revision) latest.set(key, record)
    else if (record.revision === previous.revision && JSON.stringify(record) !== JSON.stringify(previous)) throw new Error('knowledge_revision_conflict')
  }
  const words = (input.query ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean)
  const records = [...latest.values()]
    .filter(record => permitted(record, authority))
    .filter(record => tool !== 'get_decisions' || record.category === 'decision')
    .filter(record => tool !== 'get_permitted_memory' || (
      (!input.scope || input.scope === 'all' || record.access.scope === (input.scope === 'org' ? 'organization' : 'personal')) &&
      (!input.category || record.category === input.category)
    ))
    .filter(record => tool !== 'get_relevant_knowledge' || words.every(word => `${record.title} ${record.text}`.toLowerCase().includes(word)))
    .sort((left, right) => compareId(left.sourceId, right.sourceId) || compareId(left.id, right.id))
    .slice(0, input.limit ?? 20)
    .map(project)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(records)))
  const revision = `sha256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`
  return { version: 'spine-knowledge-read.v1' as const, evidence: 'synthetic_fixture' as const, tool,
    revision, records, count: records.length, canonicalPromotion: 'not_permitted' as const }
}
