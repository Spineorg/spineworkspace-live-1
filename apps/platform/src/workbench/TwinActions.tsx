import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { getTwinContext, storeContextInSpine, syncHostRecord } from './memory'
import { GovernedRequestError, type GovernedClient } from './governed-client'
import { governedClient } from './governed'
import type { OrganizationMemoryProjection } from '../../../../contracts/organization-memory'
import type { GovernedActionPlan, TenantConnectorBinding } from '../../../../contracts/governed-execution'

type Props = {
  onProjection: (projection: OrganizationMemoryProjection) => void
  onRefresh: () => Promise<void>
  onDenied: (reason: string) => void
  client?: GovernedClient
}

// Known failure codes get an actionable sentence; any other code is shown as returned.
const failureMessages: Record<string, string> = {
  binding_not_authorized: 'This connection is no longer available. Reopen the picker to refresh access.',
  binding_not_found: 'This connection is no longer available. Reopen the picker to refresh access.',
  host_record_not_matched: 'The host returned no matching record. Check the Account ID and connection.',
}

export function TwinActions({ onProjection, onRefresh, onDenied, client = governedClient }: Props) {
  const [modal, setModal] = useState<'store' | 'assign' | 'review' | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [objective, setObjective] = useState('')
  const [accountId, setAccountId] = useState('')
  const [bindingId, setBindingId] = useState('')
  const [bindings, setBindings] = useState<TenantConnectorBinding[]>([])
  const [frozenPlan, setFrozenPlan] = useState<GovernedActionPlan | null>(null)
  const [reviewedPlan, setReviewedPlan] = useState<GovernedActionPlan | null>(null)
  const [auditReason, setAuditReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [approvalAttempted, setApprovalAttempted] = useState(false)
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(true)
  const inFlight = useRef(false)

  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => {
    if (!modal) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !inFlight.current) setModal(null) }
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
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try { await action() } catch (caught) {
      if (!active.current) return
      const reason = caught instanceof Error ? caught.message : 'Twin interaction failed'
      setError(failureMessages[reason] ?? reason)
      if (caught instanceof GovernedRequestError && [401, 403].includes(caught.status)) onDenied(reason)
    } finally {
      inFlight.current = false
      if (active.current) setBusy(false)
    }
  }

  const openAssignment = () => run(async () => {
    const available = (await client.bindings()).filter(binding => binding.subjectType === 'organization' &&
      binding.capabilityId === 'connector.binding.suspend' && ['authorized', 'enabled', 'verified'].includes(binding.lifecycleStage))
    if (!active.current) return
    setBindings(available)
    setBindingId(available.length === 1 ? available[0].id : '')
    setModal('assign')
  })
  const sync = () => run(async () => {
    if (!bindingId) throw new Error('Select an authorized connection before requesting synchronization')
    const response = await syncHostRecord(bindingId)
    if (!active.current) return
    onProjection(response.projection)
    setResult(`${response.state === 'ingested' ? 'Host record normalized and projected' : 'Duplicate ingestion prevented'} · r${response.projection.revision}`)
  })
  const ask = () => run(async () => {
    const response = await getTwinContext()
    if (active.current) setResult(`${response.recommendation.title} · ${response.recommendation.detail}`)
  })
  const store = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const response = await storeContextInSpine({ title, body })
      if (!active.current) return
      onProjection(response.projection)
      setModal(null)
      setResult(`Context stored for governed review · r${response.projection.revision}`)
    })
  }
  const assign = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const plan = await client.prepare({ bindingId, accountId: accountId.trim(), objective: objective.trim() })
      if (!active.current) return
      setFrozenPlan(plan)
      setReviewedPlan(null)
      setApprovalAttempted(false)
      setModal(null)
      setResult(`Objective frozen for human review · ${plan.planHash}`)
    })
  }
  const review = () => run(async () => {
    if (!frozenPlan) return
    const plan = await client.review(frozenPlan.planHash)
    if (!active.current) return
    setFrozenPlan(plan)
    setReviewedPlan(plan)
    setAuditReason('')
    setConfirmed(false)
    setModal('review')
  })
  const approve = (event: FormEvent) => {
    event.preventDefault()
    if (!reviewedPlan || !confirmed || auditReason.trim().length < 3 || approvalAttempted) return
    void run(async () => {
      // Once sent, a failed response is ambiguous. Recovery only reads/reconciles;
      // it never silently repeats the provider write.
      setApprovalAttempted(true)
      const response = await client.approve(reviewedPlan, auditReason)
      if (!active.current) return
      setModal(null)
      setResult(response.state === 'reconciled' ? 'Action reconciled after independent readback' : `Action unresolved · ${response.receipt.stage}`)
      await onRefresh()
    })
  }
  const reject = () => {
    if (!reviewedPlan || auditReason.trim().length < 3 || approvalAttempted) return
    void run(async () => {
      await client.reject(reviewedPlan, auditReason)
      if (!active.current) return
      setFrozenPlan(null)
      setReviewedPlan(null)
      setModal(null)
      setResult('Proposal rejected. No provider action was sent.')
      await onRefresh()
    })
  }
  const recover = () => run(async () => {
    if (!frozenPlan) return
    const response = await client.readback(frozenPlan.planHash)
    if (!active.current) return
    setResult(response.state === 'reconciled' ? 'Action reconciled after independent readback' : `Action unresolved · ${response.receipt.stage}`)
    await onRefresh()
  })
  const canApprove = reviewedPlan && ['proposal', 'approved'].includes(reviewedPlan.state) && !approvalAttempted

  return <section className="wb-twin-actions" aria-label="Governed Twin actions">
    <div className="wb-twin-heading"><Sparkles size={16} /><div><strong>Twin interaction loop</strong><small>Prepare a proposal, review its exact scope, then explicitly approve it.</small></div></div>
    <div className="wb-twin-buttons"><button onClick={sync} disabled={busy || !bindingId}><RefreshCw size={14} />Sync host data</button><button onClick={() => setModal('store')} disabled={busy}><Plus size={14} />Store in Spine</button><button onClick={ask} disabled={busy}><Sparkles size={14} />Ask your Twin</button><button onClick={openAssignment} disabled={busy}>Assign your Twin<ArrowRight size={14} /></button><button className="wb-primary" onClick={review} disabled={busy || !frozenPlan}><Check size={14} />Review frozen action</button><button onClick={recover} disabled={busy || !frozenPlan || !approvalAttempted}><RefreshCw size={14} />Recover readback</button></div>
    {result && <p className="wb-twin-result" role="status">{result}</p>}{error && <p className="wb-form-error" role="alert">{error}</p>}
    {modal === 'store' && <div className="wb-modal-backdrop"><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="store-title"><header><div><h2 id="store-title">Store in Spine</h2><p>Capture user-authored context for governed review.</p></div><button onClick={() => setModal(null)} disabled={busy} aria-label="Close store form"><X size={17} /></button></header><form onSubmit={store}><label>Context title<input value={title} onChange={event => setTitle(event.target.value)} minLength={3} required /></label><label>Evidence and working context<textarea value={body} onChange={event => setBody(event.target.value)} rows={5} minLength={3} required /></label><footer><button type="button" onClick={() => setModal(null)} disabled={busy}>Cancel</button><button className="wb-primary" type="submit" disabled={busy}>Store for review</button></footer></form></section></div>}
    {modal === 'assign' && <div className="wb-modal-backdrop"><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="assign-title"><header><div><h2 id="assign-title">Assign your Twin an objective</h2><p>Choose an authorized organization connection and the exact record to change.</p></div><button onClick={() => setModal(null)} disabled={busy} aria-label="Close assignment form"><X size={17} /></button></header><form onSubmit={assign}><label>Organization connection<select name="bindingId" value={bindingId} onChange={event => setBindingId(event.target.value)} required><option value="">Select connection</option>{bindings.map(binding => <option key={binding.id} value={binding.id}>{binding.providerId} · {binding.id}</option>)}</select></label>{bindings.length === 0 && <p role="alert">No authorized organization connection supports this operation.</p>}<label>Account record ID<input name="accountId" value={accountId} onChange={event => setAccountId(event.target.value)} minLength={1} maxLength={160} required /></label><label>Objective<textarea name="objective" value={objective} onChange={event => setObjective(event.target.value)} rows={4} minLength={3} maxLength={500} required /></label><div className="wb-modal-note">Operation: suspend binding. Expected provider state: suspended. No write occurs until a human approves the frozen plan.</div><footer><button type="button" onClick={() => setModal(null)} disabled={busy}>Cancel</button><button className="wb-primary" type="submit" disabled={busy || !bindingId}>Freeze objective<ArrowRight size={14} /></button></footer></form></section></div>}
    {modal === 'review' && reviewedPlan && <div className="wb-modal-backdrop"><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="review-title"><header><div><h2 id="review-title">Review frozen action</h2><p>Approval applies only to this stored plan. Current membership and connection authority are checked again by Platform.</p></div><button onClick={() => setModal(null)} disabled={busy} aria-label="Close action review"><X size={17} /></button></header><form onSubmit={approve}><dl className="wb-plan-scope"><dt>Tenant</dt><dd>{reviewedPlan.tenantId}</dd><dt>Workspace</dt><dd>{reviewedPlan.workspaceId}</dd><dt>Organization connection</dt><dd>{reviewedPlan.bindingId}</dd><dt>Operation</dt><dd>{reviewedPlan.operation}</dd><dt>Plan reference</dt><dd><code>{reviewedPlan.planHash}</code></dd><dt>State</dt><dd>{reviewedPlan.state}</dd></dl><h3>Exact action input</h3><pre className="wb-plan-json">{JSON.stringify(reviewedPlan.payload, null, 2)}</pre><h3>Required independent readback</h3><pre className="wb-plan-json">{JSON.stringify(reviewedPlan.expectedState, null, 2)}</pre><label>Approval reason<textarea name="auditReason" value={auditReason} onChange={event => setAuditReason(event.target.value)} rows={3} minLength={3} maxLength={1000} required disabled={!canApprove} /></label><label className="wb-review-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={!canApprove} />I reviewed the exact connection, record, action and expected result.</label>{!canApprove && <p role="status">This plan cannot be submitted again here. Use readback recovery for an existing execution.</p>}<footer><button type="button" onClick={() => setModal(null)} disabled={busy}>Cancel</button><button type="button" onClick={reject} disabled={busy || !canApprove || auditReason.trim().length < 3}>Reject proposal<X size={14} /></button><button className="wb-primary" type="submit" disabled={busy || !canApprove || !confirmed || auditReason.trim().length < 3}>Approve frozen action<Check size={14} /></button></footer></form></section></div>}
  </section>
}
