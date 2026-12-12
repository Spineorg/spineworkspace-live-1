import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { assignTwinObjective, approveTwinPlan, getTwinContext, storeContextInSpine, syncHostRecord } from './memory'
import type { OrganizationMemoryProjection } from '../../../../contracts/organization-memory'

export function TwinActions({ onProjection }: { onProjection: (projection: OrganizationMemoryProjection) => void }) {
  const [modal, setModal] = useState<'store' | 'assign' | null>(null)
  const [title, setTitle] = useState('Executive sponsor review')
  const [body, setBody] = useState('Review the unresolved renewal risk with account evidence and prepare the executive sponsor review.')
  const [objective, setObjective] = useState('Suspend the stale production binding and verify the result')
  const [planHash, setPlanHash] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!modal) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setModal(null) }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [modal])

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await action() } catch (caught) { setError(caught instanceof Error ? caught.message : 'Twin interaction failed') } finally { setBusy(false) }
  }

  const sync = () => run(async () => {
    const response = await syncHostRecord('conn_salesforce_revenue')
    onProjection(response.projection)
    setResult(`${response.state === 'ingested' ? 'Host record normalized and projected' : 'Duplicate ingestion prevented'} · r${response.projection.revision}`)
  })
  const ask = () => run(async () => {
    const response = await getTwinContext()
    setResult(`${response.recommendation.title} · ${response.recommendation.detail}`)
  })
  const store = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const response = await storeContextInSpine({ title, body })
      onProjection(response.projection)
      setModal(null)
      setResult(`Context stored for governed review · r${response.projection.revision}`)
    })
  }
  const assign = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const response = await assignTwinObjective(objective)
      setPlanHash(response.plan.planHash)
      setModal(null)
      setResult(`Twin objective frozen for human approval · ${response.plan.planHash.slice(0, 20)}…`)
    })
  }
  const approve = () => run(async () => {
    const response = await approveTwinPlan(planHash, 'Reviewed the objective, evidence, and rollback plan')
    if (response.projection) onProjection(response.projection)
    setResult(response.state === 'reconciled' ? 'Twin action reconciled after independent readback' : `Twin action unresolved · ${response.receipt.stage}`)
  })

  return <section className="wb-twin-actions"><div className="wb-twin-heading"><Sparkles size={16} /><div><strong>Twin interaction loop</strong><small>Store · Ask · Assign · Approve, with the same governed memory and execution contracts.</small></div></div><div className="wb-twin-buttons"><button onClick={sync} disabled={busy}><RefreshCw size={14} />Sync host data</button><button onClick={() => setModal('store')} disabled={busy}><Plus size={14} />Store in Spine</button><button onClick={ask} disabled={busy}><Sparkles size={14} />Ask your Twin</button><button onClick={() => setModal('assign')} disabled={busy}>Assign your Twin<ArrowRight size={14} /></button><button className="wb-primary" onClick={approve} disabled={busy || !planHash}><Check size={14} />Approve Twin's Action</button></div>{result && <p className="wb-twin-result" role="status">{result}</p>}{error && <p className="wb-form-error" role="alert">{error}</p>}
    {modal === 'store' && <div className="wb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setModal(null) }}><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="store-title"><header><div><span>Observe</span><h2 id="store-title">Store in Spine</h2><p>Capture user-authored context for governed review. No canonical write or AI inference is performed.</p></div><button onClick={() => setModal(null)} aria-label="Close store form"><X size={17} /></button></header><form onSubmit={store}><label>Context title<input value={title} onChange={event => setTitle(event.target.value)} minLength={3} required /></label><label>Evidence and working context<textarea value={body} onChange={event => setBody(event.target.value)} rows={5} minLength={3} required /></label><footer><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="wb-primary" type="submit" disabled={busy}>Store for review<ArrowRight size={14} /></button></footer></form></section></div>}
    {modal === 'assign' && <div className="wb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setModal(null) }}><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="assign-title"><header><div><span>Decide</span><h2 id="assign-title">Assign your Twin an objective</h2><p>Twin prepares a governed plan. It does not execute the objective.</p></div><button onClick={() => setModal(null)} aria-label="Close assignment form"><X size={17} /></button></header><form onSubmit={assign}><label>Objective<textarea value={objective} onChange={event => setObjective(event.target.value)} rows={4} minLength={3} required /></label><div className="wb-modal-note">Expected provider state: suspended. Approval and independent readback are required before reconciliation.</div><footer><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="wb-primary" type="submit" disabled={busy}>Freeze objective<ArrowRight size={14} /></button></footer></form></section></div>}
  </section>
}
