import { useEffect, useState } from 'react'
import { ArrowRight, Check, CloudDownload, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { trpc } from '../providers/trpc'
import { useFlow } from './context'
import { Button, DataTable, DefinitionList, Field, Metric, Notice, PageHeader, Panel, Pill } from './ui'
import { downloadText } from './utils'
import { governedClient } from '../workbench/governed-client'
import type { GovernedActionPlan } from '../../../../contracts/governed-execution'

export function ApprovalsPage() {
  const { proposals, selectedProposalId, setSelectedProposalId, approveProposal, rejectProposal, navigate } = useFlow()
  const selected = proposals.find(item => item.id === selectedProposalId) || proposals.find(item => item.status === 'Pending') || proposals[0]
  const [reason, setReason] = useState('')
  const [reviewed, setReviewed] = useState<GovernedActionPlan | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setReason(''); setReviewed(null); setConfirmed(false); setAttempted(false); setError('')
    if (selected) void governedClient.review(selected.planHash, controller.signal).then(plan => {
      if (!controller.signal.aborted) setReviewed(plan)
    }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'plan_review_unavailable') })
    return () => controller.abort()
  }, [selected?.id, selected?.planHash, selected?.status])
  const canApprove = reviewed?.planHash === selected?.planHash && ['proposal', 'approved'].includes(reviewed?.state ?? '') && !attempted
  const decide = async (approve: boolean) => {
    if (!reviewed || !canApprove || !confirmed || reason.trim().length < 3) return
    setAttempted(true)
    if (approve) await approveProposal(reviewed.planHash, reason.trim())
    else await rejectProposal(reviewed.planHash, reason.trim())
  }
  return <div className="flow-page"><PageHeader eyebrow="Govern & Verify" title="Review the frozen execution plan" description="Review the stored scope, complete action input and required readback before deciding." />
    <div className="approval-workspace"><Panel title="Frozen proposals" meta={`${proposals.filter(item => item.status === 'Pending').length} awaiting human decision`}><div className="proposal-list">{!proposals.length && <div className="inline-empty">No governed proposals yet. Create one from an authorized connection.</div>}{proposals.map(item => <button key={item.id} className={selected?.id === item.id ? 'active' : ''} onClick={() => setSelectedProposalId(item.id)}><Pill>{item.status}</Pill><strong>{item.title}</strong><code>{item.planHash}</code><small>{item.capability}</small></button>)}</div></Panel>
      {selected && <Panel title="Stored plan review" meta={selected.planHash}>
        {error && <Notice title="Plan unavailable">{error}. Approval is disabled.</Notice>}
        {!reviewed && !error && <p role="status">Reading the current stored plan…</p>}
        {reviewed && <><DefinitionList items={[["Tenant", reviewed.tenantId], ['Workspace', reviewed.workspaceId], ['Connection', reviewed.bindingId], ['Operation', reviewed.operation], ['Frozen plan', <code>{reviewed.planHash}</code>], ['State', reviewed.state], ['Correlation ID', <code>{reviewed.correlationId}</code>]]} /><h3>Exact action input</h3><pre className="wb-plan-json">{JSON.stringify(reviewed.payload, null, 2)}</pre><h3>Required independent readback</h3><pre className="wb-plan-json">{JSON.stringify(reviewed.expectedState, null, 2)}</pre><Notice title="Current authority required">Platform checks membership, organization connection ownership and approval authority against this exact plan again before dispatch.</Notice>
          {canApprove ? <><Field label="Mandatory audit reason" hint="Recorded for the exact frozen plan"><textarea rows={3} value={reason} onChange={event => setReason(event.target.value)} maxLength={1000} placeholder="Explain the decision and evidence reviewed…" /></Field><label className="wb-review-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I reviewed the exact scope, input and expected result.</label><div className="approval-actions"><Button variant="danger" disabled={!confirmed || reason.trim().length < 3} onClick={() => { void decide(false) }}><X size={14} />Reject</Button><Button variant="primary" disabled={!confirmed || reason.trim().length < 3} onClick={() => { void decide(true) }}><Check size={14} />Approve frozen plan</Button></div></> : <div className="decision-receipt"><Pill>{reviewed.state}</Pill><p>Use receipt readback to inspect or recover an existing execution. This page will not resend an ambiguous approval.</p><Button onClick={() => navigate('executions')}>Open execution receipts<ArrowRight size={14} /></Button></div>}
        </>}
      </Panel>}
    </div>
  </div>
}

export function ExecutionsPage() {
  const { executions, advanceExecution, navigate } = useFlow()
  const [selectedId, setSelectedId] = useState(executions[0]?.id || '')
  useEffect(() => { if (!selectedId && executions[0]) setSelectedId(executions[0].id) }, [executions, selectedId])
  const selected = executions.find(item => item.id === selectedId) || executions[0]
  return <div className="flow-page"><PageHeader eyebrow="Govern & Verify · Step 2 of 4" title="Verify execution and independent readback" description="Compare the execution receipt with provider readback before reconciliation." actions={<Button variant="primary" onClick={() => navigate('audit')}>Continue to Fortress Audit<ArrowRight size={15} /></Button>} />
    <Notice title="Approval does not prove outcome">Executing, verifying readback, and reconciled are distinct. Pending or mismatched readback leaves the outcome unresolved.</Notice>
    <Panel title="Execution receipts" meta="Governed execution outbox">{!executions.length && <div className="inline-empty">No execution receipts yet. Approval is required before provider execution.</div>}<DataTable headers={['Execution', 'planHash', 'Provider', 'Stage', 'Readback', 'Canonical version']} rows={executions.map(item => [<code>{item.id}</code>, <code>{item.planHash}</code>, item.provider, <Pill>{item.stage}</Pill>, item.match, <code>{item.version}</code>])} onRow={index => setSelectedId(executions[index].id)} /></Panel>
    {selected && <Panel title={`${selected.id} · Verification`} meta={`${selected.provider} · ${selected.planHash}`}><div className="execution-stages">{['Executing', 'Verifying Readback', 'Reconciled'].map((stage, index) => { const current = selected.stage === 'Executing' ? 0 : selected.stage === 'Verifying Readback' ? 1 : 2; return <div key={stage} className={index < current ? 'done' : index === current ? 'active' : ''}><span>{index < current ? <Check size={13} /> : index + 1}</span><p>{stage}</p>{index < 2 && <i />}</div> })}</div><div className="readback-compare"><div><span>Provider execution receipt</span><strong>{selected.stage === 'Executing' ? 'Not received' : 'Intended state applied'}</strong><code>{selected.stage === 'Executing' ? 'receipt:—' : 'receipt:8f3a…91c2'}</code></div><span>≠</span><div><span>Independent provider readback</span><strong>{selected.stage === 'Reconciled' ? 'Intended state observed' : 'Not verified'}</strong><code>{selected.stage === 'Reconciled' ? 'readback:8f3a…91c2' : 'readback:pending'}</code></div></div><DefinitionList items={[["Match status", <Pill>{selected.match}</Pill>], ['Canonical Spine version', <code>{selected.version}</code>], ['Correlation ID', <code>corr_{selected.id}</code>]]} /><Button variant="primary" className="full-width" disabled={selected.stage === 'Reconciled'} onClick={() => advanceExecution(selected.id)}>{selected.stage === 'Executing' ? 'Request provider readback' : selected.stage === 'Verifying Readback' ? 'Run independent readback' : 'Reconciled'}<ArrowRight size={14} /></Button></Panel>}
  </div>
}

export function AuditPage() {
  const { proposals, executions, navigate } = useFlow()
  const [query, setQuery] = useState('')
  const logs = [
    ['09:42:18', 'Priya Nair', 'proposal.created', 'prop-183', 'Approval required'],
    ['09:41:02', 'One Access', 'policy.evaluated', 'dec_8f2a_184', 'Allowed with approval'],
    ['09:36:44', 'Hermes', 'provider.readback', 'exe_0179', 'Matched'],
    ['09:35:58', 'Spine Fabric', 'canonical.reconciled', 'bor_receipt_0179', 'Version incremented'],
  ].filter(row => row.join(' ').toLowerCase().includes(query.toLowerCase()))
  return <div className="flow-page"><PageHeader eyebrow="Govern & Verify · Step 3 of 4" title="Inspect the complete evidence chain" description="Trace identity, policy, approval, dispatch, readback, canonical version, and projection refresh." actions={<Button onClick={() => { downloadText('fortress-evidence.sample.json', JSON.stringify({ sample: true, proposals, executions, logs }, null, 2)) }}><CloudDownload size={15} />Export Evidence Bundle</Button>} />
    <label className="correlation-search"><ShieldCheck size={16} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search correlation ID, planHash, work_id, actor, or resource…" aria-label="Search audit evidence" /></label>
    <Panel title="Correlation chain" meta="corr_5bc0_179 · sample evidence chain"><div className="trace-chain">{['Identity', 'One Access', 'Proposal', 'Approval', 'Hermes Dispatch', 'Provider Readback', 'Spine Version', 'Projection Refresh'].map((step, index) => <div key={step}><span><Check size={12} /></span><p>{step}</p>{index < 7 && <i />}</div>)}</div><div className="trace-ids"><code>user:nirmal</code><code>dec_5bc0_179</code><code>plan:5bc0…113e</code><code>exe_0179</code><code>spine.note.v14</code></div></Panel>
    <Panel title="Audit log" meta={`${logs.length} scoped sample events`}><DataTable headers={['Timestamp', 'Actor', 'Action', 'Resource', 'Outcome', 'Retention']} rows={logs.map(row => [`Sample · ${row[0]}`, row[1], <code>{row[2]}</code>, <code>{row[3]}</code>, <Pill>{row[4]}</Pill>, 'Locked'])} /></Panel>
    <Panel title="Correct next step" meta="Observability & Health"><div className="next-step-card"><span>04</span><div><h3>Inspect current observation state</h3><p>Separate independent public evidence from unavailable worker telemetry. Missing observation is not healthy.</p><Button variant="primary" onClick={() => navigate('observability')}>Open Observability & Health<ArrowRight size={14} /></Button></div></div></Panel>
  </div>
}

export function ObservabilityPage() {
  const { gatewayObservation, setGatewayObservation, navigate } = useFlow()
  const gateway = trpc.platform.marketplace.gateway.useQuery()
  useEffect(() => { if (gateway.data) setGatewayObservation(gateway.data) }, [gateway.data, setGatewayObservation])
  return <div className="flow-page"><PageHeader eyebrow="Govern & Verify · Step 4 of 4" title="Inspect observation and health" description="Time-windowed telemetry with explicit observation state. Green requires an observation, never a declaration." actions={<><Button onClick={() => { void gateway.refetch() }}><RefreshCw size={15} />Refresh Gateway</Button><Button variant="primary" onClick={() => navigate('access')}>Continue to Operations<ArrowRight size={15} /></Button></>} />
    <div className="two-column-grid"><Panel title="Public Gateway observation" meta="Live public catalog and deployed endpoint evidence" state={gatewayObservation?.state === 'observed' ? 'observed' : 'unavailable'}><DefinitionList items={[["Source", <code>{gatewayObservation?.source ?? '—'}</code>], ['HTTP status', gatewayObservation?.status ?? 'Not observed'], ['Latency', gatewayObservation?.latencyMs ? `${gatewayObservation.latencyMs}ms` : 'Not observed'], ['Catalog apps', String(gatewayObservation?.counts?.apps ?? 'Not observed')], ['Available routes', String(gatewayObservation?.counts?.available ?? 'Not observed')], ['Observed at', gatewayObservation?.observedAt ?? 'Not observed']]} /></Panel><Panel title="Worker telemetry" meta="Current /health/ready observations" state="unavailable"><div className="unavailable-chart"><RefreshCw size={20} /><strong>Not observed</strong><p>No current worker health probe is configured. Missing telemetry is not zero and is never rendered healthy.</p></div></Panel></div>
    <div className="metric-grid"><Metric label="Gateway Health" value={gatewayObservation?.state === 'observed' ? 'HTTP 200' : 'Not observed'} note="Public endpoint only" source="Gateway observation" /><Metric label="Request Volume" value="Not observed" note="No compatible telemetry window" source="Gateway metrics" /><Metric label="Error Rate" value="Not observed" note="Missing is not zero" source="Gateway metrics" /><Metric label="P95 Latency" value="Not observed" note="No current measurement" source="Gateway traces" /></div>
    <Panel title="Service evidence" meta="Declared contracts and observed runtime state remain separate"><DataTable headers={['Service', 'Build', 'Declared SLO', 'Observed SLO', 'Evidence']} rows={['Gateway', 'Connector Runtime', 'Context Projection', 'MCP Router'].map((name, index) => [name, <code>{['41ce4cf8', '88a21f0c', 'c14e72a1', '91bf0e44'][index]}</code>, '99.9% · declared', 'Not observed', <Button size="sm" onClick={() => navigate('audit')}>Inspect trace</Button>])} /></Panel>
  </div>
}
