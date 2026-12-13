import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { RefreshCw, Search } from 'lucide-react'
import { SignInButton } from '@clerk/react'
import { clerkEnabled } from './auth'
import { knowledgeClient } from './knowledge'
import { KnowledgeReadError, type KnowledgeReadProjection } from './knowledge-client'

function sourceLink(value: string) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}

export function KnowledgePanel({ client = knowledgeClient }: { client?: typeof knowledgeClient } = {}) {
  const [query, setQuery] = useState('')
  const [projection, setProjection] = useState<KnowledgeReadProjection | null>(null)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<KnowledgeReadError | null>(null)
  const currentRequest = useRef<AbortController | null>(null)

  const refresh = useCallback(async (search: string) => {
    currentRequest.current?.abort()
    const controller = new AbortController()
    currentRequest.current = controller
    setLoading(true)
    setFailure(null)
    setProjection(null)
    try {
      const result = search.trim()
        ? await client.read('get_relevant_knowledge', { query: search.trim(), limit: 20 }, controller.signal)
        : await client.read('get_permitted_memory', { scope: 'all' }, controller.signal)
      if (!controller.signal.aborted) setProjection(result)
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error instanceof KnowledgeReadError ? error : new KnowledgeReadError('knowledge_read_unavailable', 503))
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [client])

  useEffect(() => {
    void refresh('')
    return () => currentRequest.current?.abort()
  }, [refresh])

  const submit = (event: FormEvent) => { event.preventDefault(); void refresh(query) }
  const requiresSignIn = failure?.status === 401

  return <section className="wb-memory-panel wb-knowledge-panel" aria-label="Shared knowledge" aria-live="polite">
    <header><div><span>Shared knowledge</span><h2>Knowledge available to you</h2><p>Read the same permitted records and source revisions available through Spine MCP.</p></div><div className="wb-memory-actions"><button onClick={() => void refresh(query)} disabled={loading}><RefreshCw size={14} />Refresh knowledge</button></div></header>
    <form onSubmit={submit} className="wb-knowledge-search"><label htmlFor="wb-knowledge-query">Search knowledge</label><div><input id="wb-knowledge-query" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search approved context" maxLength={8000} /><button type="submit" disabled={loading}><Search size={14} />Search</button></div></form>
    {loading && <div className="wb-memory-state" role="status">Reading permitted knowledge…</div>}
    {failure && <div className="wb-memory-state wb-memory-error" role="alert"><strong>{requiresSignIn ? 'Sign in to read knowledge' : failure.status === 403 ? 'Knowledge access denied' : 'Knowledge unavailable'}</strong><span>{requiresSignIn ? 'Sign in, then refresh your knowledge.' : failure.status === 403 ? 'Your current access does not permit this read.' : 'The knowledge service could not complete this read. Refresh when it is available.'}</span>{requiresSignIn && clerkEnabled && <SignInButton mode="modal"><button className="wb-primary">Sign in securely</button></SignInButton>}</div>}
    {projection && <>
      <div className="wb-memory-meta"><strong>{projection.count} permitted record{projection.count === 1 ? '' : 's'}</strong><span>Synthetic fixture</span><span>Knowledge revision <code title={projection.revision}>{projection.revision.slice(0, 23)}…</code></span></div>
      {projection.count === 0 ? <div className="wb-memory-state">No permitted records match this read.</div> : <div className="wb-knowledge-records">{projection.records.map(record => {
        const link = sourceLink(record.provenance.link)
        return <article key={`${record.sourceId}:${record.id}`}><header><h3>{record.title}</h3><span>{record.scope === 'personal' ? 'Personal' : 'Organization'} · r{record.revision}</span></header><p>{record.text}</p>{record.textTruncated && <p>Excerpt; open source for full document.</p>}<footer><span>{record.category} · source revision {record.provenance.sourceRevision}</span>{link && <a href={link} target="_blank" rel="noopener noreferrer">View source</a>}</footer></article>
      })}</div>}
    </>}
  </section>
}
