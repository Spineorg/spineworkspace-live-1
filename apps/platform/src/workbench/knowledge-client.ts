export type KnowledgeReadTool = 'get_relevant_knowledge' | 'get_decisions' | 'get_permitted_memory' | 'get_my_continuity'
export type KnowledgeReadArguments = {
  get_relevant_knowledge: { query: string; limit?: number }
  get_decisions: Record<string, never>
  get_permitted_memory: { scope?: 'all' | 'org' | 'personal'; category?: string }
  get_my_continuity: Record<string, never>
}

export type KnowledgeReadRecord = {
  id: string
  sourceId: string
  revision: number
  category: string
  title: string
  text: string
  textTruncated?: boolean
  scope: 'org' | 'personal'
  provenance: { sourceUrl: string; sourceRevision: string; link: string }
  updatedAt: string
  approval: 'approved'
  role: 'context_item'
}

export type KnowledgeReadProjection = {
  version: 'spine-knowledge-read.v1'
  evidence: 'synthetic_fixture'
  tool: KnowledgeReadTool
  revision: string
  records: KnowledgeReadRecord[]
  count: number
  canonicalPromotion: 'not_permitted'
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
function isKnowledgeRecord(value: unknown): value is KnowledgeReadRecord {
  if (!isObject(value) || !isObject(value.provenance)) return false
  return ['id', 'sourceId', 'category', 'title', 'text', 'updatedAt'].every(key => typeof value[key] === 'string') &&
    Number.isSafeInteger(value.revision) && Number(value.revision) > 0 && ['org', 'personal'].includes(String(value.scope)) &&
    ['sourceUrl', 'sourceRevision', 'link'].every(key => typeof (value.provenance as Record<string, unknown>)[key] === 'string') &&
    (value.textTruncated === undefined || typeof value.textTruncated === 'boolean') && value.approval === 'approved' && value.role === 'context_item'
}

export class KnowledgeReadError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status: number) {
    super(code)
    this.name = 'KnowledgeReadError'
    this.code = code
    this.status = status
  }
}

export function createKnowledgeClient(options: {
  baseUrl?: string
  getSessionToken: () => Promise<string | null>
  fetch?: typeof globalThis.fetch
}) {
  const baseUrl = (options.baseUrl ?? '').replace(/\/$/, '')
  return {
    async read<T extends KnowledgeReadTool>(tool: T, args: KnowledgeReadArguments[T], signal?: AbortSignal): Promise<KnowledgeReadProjection> {
      const token = await options.getSessionToken()
      if (!token) throw new KnowledgeReadError('one_auth_required', 401)
      const response = await (options.fetch ?? globalThis.fetch)(`${baseUrl}/api/knowledge/read`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ tool, arguments: args }),
        cache: 'no-store',
        signal,
      })
      const raw: unknown = await response.json().catch(() => null)
      const payload = isObject(raw) ? raw : null
      if (!response.ok) throw new KnowledgeReadError(typeof payload?.error === 'string' ? payload.error : 'knowledge_read_unavailable', response.status)
      if (payload?.version !== 'spine-knowledge-read.v1' || payload.tool !== tool || payload.evidence !== 'synthetic_fixture' ||
        typeof payload.revision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(payload.revision) || !Array.isArray(payload.records) || !payload.records.every(isKnowledgeRecord) || payload.count !== payload.records.length ||
        payload.canonicalPromotion !== 'not_permitted') throw new KnowledgeReadError('knowledge_response_invalid', 502)
      return payload as unknown as KnowledgeReadProjection
    },
  }
}
