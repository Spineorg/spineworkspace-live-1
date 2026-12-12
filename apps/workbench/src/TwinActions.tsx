import { useEffect, useState, type FormEvent } from 'react'
import { Check, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { assignTwinObjective, approveTwinPlan, fetchWorkbenchSources, getTwinContext, rejectTwinPlan, storeContextInSpine, syncHostRecord } from './memory'
import type { OrganizationMemoryProjection } from '@contracts/organization-memory'
import type { WorkbenchSource } from '@contracts/ingestion'
import type { GovernedActionPlan } from '@contracts/governed-execution'

const labels = {
  sync: 'Sync host data',
  store: 'Store in Spine',
  assign: 'Assign your Twin',
  review: 'Review proposed suspension',
}
type Action = keyof typeof labels

export function TwinActions({ onProjection }: { onProjection: (projection: OrganizationMemoryProjection) => void }) {
  const [modal, setModal] = useState<Action | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [objective, setObjective] = useState('')
  const [sources, setSources] = useState<WorkbenchSource[] | null>(null)
  const [bindingId, setBindingId] = useState('')
  const [accountId, setAccountId] = useState('')
  const [operation, setOperation] = useState('')
  const [review, setReview] = useState<{ plan: GovernedActionPlan; source: WorkbenchSource } | null>(null)
  const [auditReason, setAuditReason] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const source = sources?.find(item => item.id === bindingId)

  useEffect(() => {
    if (!modal) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) { setModal(null); setError('') }
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [modal, busy])

  useEffect(() => {
    if (modal !== 'sync' && modal !== 'assign') return
    let current = true
    fetchWorkbenchSources().then(items => {
      if (current) setSources(items.filter(item => modal === 'sync' || item.operation === 'connector.binding.suspend'))
    }).catch(() => {
      if (current) setError('Unable to load permitted connections. Check sign-in and workspace access.')
    })
    return () => { current = false }
  }, [modal])

  const open = (action: Action) => {
    setSources(null)
    setBindingId('')
    setOperation('')
    setAccountId('')
    setObjective('')
    setAuditReason('')
    setResult('')
    setError('')
    setModal(action)
  }
  const close = () => { if (!busy) { setModal(null); setError('') } }
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    setResult('')
    try { await action() }
    catch (caught) {
      const reason = caught instanceof Error ? caught.message : ''
      if (reason === 'binding_not_authorized' || reason === 'binding_not_found') setError('This connection is no longer available. Reopen the picker to refresh access.')
      else if (reason === 'host_record_not_matched') setError('The host returned no matching record. Check the Account ID and connection.')
      else setError('The request could not be verified. Check access and the execution history before retrying.')
    } finally { setBusy(false) }
  }
  const ask = () => run(async () => {
    const response = await getTwinContext()
    setResult(`${response.recommendation.title} · ${response.recommendation.detail}`)
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      if (modal === 'sync' && source && accountId.trim()) {
        const response = await syncHostRecord(source.id, accountId.trim())
        onProjection(response.projection)
        const evidence = response.normalized.provenance.evidence === 'development_sample' ? 'Development sample' : 'Host record'
        setResult(`${evidence} · ${source.providerId} · ${response.state === 'ingested' ? 'Normalized and projected' : 'Duplicate prevented'} · r${response.projection.revision}`)
      } else if (modal === 'store') {
        const response = await storeContextInSpine({ title, body })
        onProjection(response.projection)
        setTitle('')
        setBody('')
        setResult(`Context stored for governed review · r${response.projection.revision}`)
      } else if (modal === 'assign' && source?.operation && operation === source.operation) {
        const response = await assignTwinObjective({ bindingId: source.id, operation: source.operation, objective: objective.trim() })
        const plan = response.plan
        if (response.dispatched !== false || response.state !== 'approval_required' || !plan?.planHash ||
            plan.bindingId !== source.id || plan.operation !== source.operation || plan.payload.providerId !== source.providerId ||
            plan.payload.bindingId !== source.id || plan.payload.intent !== objective.trim() || plan.expectedState.state !== 'suspended') {
          throw new Error('unexpected_plan')
        }
        setReview({ plan, source })
        setResult('Suspension proposed. Review the exact change before deciding. No provider action has been sent.')
      } else return
      setModal(null)
    })
  }

  const decide = (approve: boolean) => run(async () => {
    if (!review || auditReason.trim().length < 3) return
    if (approve) {
      const response = await approveTwinPlan(review.plan.planHash, auditReason.trim())
      if (response.projection) onProjection(response.projection)
      const evidence = review.source.evidence === 'development_sample' ? 'Development sample · ' : ''
      setResult(evidence + (response.state === 'reconciled' ? 'Action reconciled after independent readback' : 'Action unresolved. Review the execution receipt.'))
    } else {
      const rejected = await rejectTwinPlan(review.plan.planHash, auditReason.trim())
      if (rejected.state !== 'rejected' || rejected.dispatched !== false) throw new Error('unexpected_rejection')
      setResult('Proposal rejected. No provider action was sent.')
    }
    setReview(null)
    setModal(null)
  })
  const canSubmit = modal === 'sync' ? !!source && !!accountId.trim()
    : modal === 'assign' ? !!source?.operation && source.operation === operation && objective.trim().length >= 3
    : title.trim().length >= 3 && body.trim().length >= 3
  const needsSource = modal === 'sync' || modal === 'assign'

  return <section className="wb-twin-actions">
    <div className="wb-twin-heading"><Sparkles size={16} /><div><strong>Twin interaction loop</strong><small>Store context, ask a question, assign a supported action and review the plan.</small></div></div>
    <div className="wb-twin-buttons">
      <button onClick={() => open('sync')} disabled={busy}><RefreshCw size={14} />Sync host data</button>
      <button onClick={() => open('store')} disabled={busy}><Plus size={14} />Store in Spine</button>
      <button onClick={ask} disabled={busy}><Sparkles size={14} />Ask your Twin</button>
      <button onClick={() => open('assign')} disabled={busy || !!review}>Assign your Twin</button>
      <button className="wb-primary" onClick={() => open('review')} disabled={busy || !review}><Check size={14} />Approve Twin's Action</button>
    </div>
    {result && <p className="wb-twin-result" role="status">{result}</p>}
    {error && !modal && <p className="wb-form-error" role="alert">{error}</p>}
    {modal && <div className="wb-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="twin-title">
        <header><div><span>Spine Workspace</span><h2 id="twin-title">{labels[modal]}</h2></div>
          <button disabled={busy} onClick={close} aria-label="Close"><X size={17} /></button></header>
        <form onSubmit={submit}>
          {needsSource && <>
            {sources === null && !error && <p role="status">Checking workspace connections…</p>}
            {sources?.length === 0 && <div className="wb-modal-note">No authorized connections support this operation. Check the tenant installation and permissions in Integration Manager.</div>}
            {!!sources?.length && <label>Connection<select required value={bindingId} onChange={e => { setBindingId(e.target.value); setOperation(''); setAccountId('') }} disabled={busy}>
              <option value="">Choose a connection</option>
              {sources.map(item => <option key={item.id} value={item.id}>{item.providerId} · {item.id} · {item.owner}{item.evidence === 'development_sample' ? ' · Sample' : ''}</option>)}
            </select></label>}
            {source?.evidence === 'development_sample' && <div className="wb-modal-note">Development sample. No live provider connection is verified.</div>}
          </>}
          {modal === 'sync' && <>
            <label>Account ID<input required maxLength={160} value={accountId} onChange={e => setAccountId(e.target.value)} disabled={!source || busy} /></label>
            <div className="wb-modal-note">Read one account from the authorized host and refresh the projection. This sends no provider write.</div>
          </>}
          {modal === 'store' && <>
            <label>Context title<input autoFocus required minLength={3} maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
            <label>Evidence and working context<textarea required minLength={3} maxLength={5000} rows={5} value={body} onChange={e => setBody(e.target.value)} /></label>
          </>}
          {modal === 'assign' && source?.operation && <>
            <label>Action<select required value={operation} onChange={e => setOperation(e.target.value)} disabled={busy}>
              <option value="">Choose an available action</option>
              <option value={source.operation}>Suspend this connection</option>
            </select></label>
            <label>Reason for the proposal<textarea required minLength={3} maxLength={500} rows={3} value={objective} onChange={e => setObjective(e.target.value)} /></label>
            <div className="wb-modal-note">This prepares a proposal only. Approving it later can interrupt access for everyone using this connection.</div>
          </>}
          {modal === 'review' && review && <>
            <div className="wb-modal-note wb-plan-summary">
              <strong>{review.source.evidence === 'development_sample' ? 'Sample suspension' : 'Suspend connection'}</strong>
              <span>{review.source.providerId} · {review.plan.bindingId} · {review.source.owner}</span>
              <span>{String(review.plan.payload.intent)}</span>
              <span>Expected state · {String(review.plan.expectedState.state)}</span>
              <code>{review.plan.planHash}</code>
            </div>
            <label>Reason for your decision<textarea required minLength={3} maxLength={1000} rows={3} value={auditReason} onChange={e => setAuditReason(e.target.value)} /></label>
          </>}
          {error && <p className="wb-form-error" role="alert">{error}</p>}
          <footer><button type="button" onClick={close} disabled={busy}>Cancel</button>
            {modal === 'review' ? <>
              <button type="button" onClick={() => void decide(false)} disabled={busy || auditReason.trim().length < 3}>Reject proposal</button>
              <button className="wb-primary" type="button" onClick={() => void decide(true)} disabled={busy || auditReason.trim().length < 3}>Approve suspension</button>
            </> : <button className="wb-primary" type="submit" disabled={busy || !canSubmit}>{modal === 'sync' ? 'Sync account' : modal === 'store' ? 'Store for review' : 'Prepare proposal'}</button>}
          </footer>
        </form>
      </section>
    </div>}
  </section>
}
