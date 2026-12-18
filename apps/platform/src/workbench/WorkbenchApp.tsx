import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, lazy, Suspense } from 'react'
import { AppWindow, ArrowRight, FileText, LayoutDashboard, LockKeyhole, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { SignInButton } from '@clerk/react'
import { domainViews, objectives, resolveBusinessRole, roleDomains, roles, type BusinessModel } from './data'
import { clerkEnabled } from './auth'
import { TwinActions } from './TwinActions'
import { KnowledgePanel } from './KnowledgePanel'
import { fetchOrganizationMemory, platformModuleUrl, proposeOrganizationConnector } from './memory'
import type { AddOrganizationConnectorInput, OrganizationMemoryProjection } from '../../../../contracts/organization-memory'

const CustomerZeroWorkspace = lazy(() => import('./CustomerZeroWorkspace'))

type MemoryStatus = 'loading' | 'ready' | 'error' | 'authentication_required'
type AppRoute = 'workbench' | 'customer-zero'

function getHashRoute(): AppRoute {
  const hash = window.location.hash
  if (hash.startsWith('#/workbench')) return 'workbench'
  if (hash.startsWith('#/customer-zero')) return 'customer-zero'
  return 'workbench'
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(getHashRoute)

  useEffect(() => {
    const onHashChange = () => setRoute(getHashRoute())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  if (route === 'customer-zero') {
    return (
      <Suspense fallback={<div className="cz-state"><RefreshCw size={20} className="cz-spin" />Loading Customer Zero Workspace…</div>}>
        <CustomerZeroWorkspace />
      </Suspense>
    )
  }

  return <WorkbenchApp />
}

export function WorkbenchApp() {
  const [projection, setProjection] = useState<OrganizationMemoryProjection | null>(null)
  const [status, setStatus] = useState<MemoryStatus>('loading')
  const [error, setError] = useState('')
  const [role, setRole] = useState('Customer success manager')
  const [businessModel, setBusinessModel] = useState<BusinessModel>('product')
  const [domainId, setDomainId] = useState('account-success')
  const [viewIndex, setViewIndex] = useState(0)
  const [mode, setMode] = useState<'Application' | 'Canvas'>('Application')
  const [draft, setDraft] = useState('Summarize the current evidence, owner, and next verified action for this domain view.')
  const [notice, setNotice] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [providerId, setProviderId] = useState<AddOrganizationConnectorInput['providerId']>('zendesk')
  const [connectionName, setConnectionName] = useState('Zendesk · Support')
  const [scope, setScope] = useState<AddOrganizationConnectorInput['scope']>('Workspace')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const projectionRequest = useRef<AbortController | null>(null)
  const scopeEpoch = useRef(0)
  const clearScope = useCallback(() => {
    scopeEpoch.current++
    setProjection(null)
    setAddOpen(false)
    setConnectionName('')
    setFormError('')
    setDraft('')
    setRole('Team Member')
    setBusinessModel('product')
    setDomainId('account-success')
    setViewIndex(0)
  }, [])

  const notify = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3600)
  }, [])

  const refresh = useCallback(async () => {
    projectionRequest.current?.abort()
    const controller = new AbortController()
    projectionRequest.current = controller
    setStatus('loading')
    setError('')
    try {
      const data = await fetchOrganizationMemory(controller.signal)
      if (controller.signal.aborted) return
      setProjection(data)
      setRole(resolveBusinessRole(data.profile.role))
      setBusinessModel(data.profile.businessModel)
      setDomainId(current => data.workbench.domains.includes(current) ? current : data.workbench.domains[0])
      setStatus('ready')
    } catch (caught) {
      if (controller.signal.aborted) return
      const message = caught instanceof Error ? caught.message : 'projection_unavailable'
      clearScope()
      setError(message)
      setStatus(message.includes('auth') ? 'authentication_required' : 'error')
    }
  }, [clearScope])

  useEffect(() => { void refresh(); return () => projectionRequest.current?.abort() }, [refresh])
  useEffect(() => {
    if (!addOpen) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setAddOpen(false) }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [addOpen])

  const domains = useMemo(() => {
    if (projection && role === resolveBusinessRole(projection.profile.role)) return projection.workbench.domains
    return roleDomains[role] || roleDomains['Team Member']
  }, [projection, role])
  const views = useMemo(() => {
    if (projection && role === resolveBusinessRole(projection.profile.role)) return projection.workbench.views.filter(view => view.domainId === domainId)
    return domainViews[domainId] || []
  }, [projection, role, domainId])
  const view = views[viewIndex] || views[0]
  const kpis = projection && businessModel === projection.profile.businessModel ? projection.workbench.kpis : objectives[businessModel]
  const selectRole = (value: string) => { setRole(value); setDomainId(roleDomains[value][0]); setViewIndex(0) }
  const selectDomain = (value: string) => { setDomainId(value); setViewIndex(0) }

  const addConnector = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (connectionName.trim().length < 3) { setFormError('Enter a connection name with at least 3 characters.'); return }
    setSaving(true)
    const epoch = scopeEpoch.current
    try {
      const result = await proposeOrganizationConnector({ providerId, name: connectionName.trim(), scope })
      if (epoch !== scopeEpoch.current) return
      setProjection(result.projection)
      setAddOpen(false)
      setStatus('ready')
      notify(`${connectionName.trim()} added to living memory at r${result.projection.revision} · approval required, not dispatched`)
    } catch (caught) {
      if (epoch !== scopeEpoch.current) return
      setFormError(caught instanceof Error ? caught.message : 'connector_proposal_failed')
    } finally {
      setSaving(false)
    }
  }

  return <div className="wb-app">
    <header className="wb-topbar">
      <div className="wb-brand"><span className="wb-mark"><i /><i /><i /></span><div><strong>Spine Workspace</strong><small>Human Workbench · role-aware operational work</small></div></div>
      <div className="wb-scope"><LockKeyhole size={14} /><span>One Auth · shared Platform context</span></div>
      <label>Role<select aria-label="Onboarding role" value={role} onChange={event => selectRole(event.target.value)}>{!roles.includes(role) && <option value={role} disabled>{role}</option>}{roles.map(item => <option key={item}>{item}</option>)}</select></label>
      <label>Business model<select aria-label="Business model" value={businessModel} onChange={event => setBusinessModel(event.target.value as BusinessModel)}><option value="product">Product-based</option><option value="service">Service-based</option><option value="hybrid">Hybrid</option></select></label>
      <button className="cz-legacy-link" style={{marginLeft:'auto'}} onClick={() => { window.location.hash = '#/customer-zero' }}>Customer Zero</button>
    </header>

    <div className="wb-context"><div><span>Organization</span><strong>{projection?.profile.organization || (status === 'loading' ? 'Projection loading' : 'No authorized projection')}</strong><small>{projection ? `${projection.profile.tenantId} · ${projection.profile.workspaceId} · ${role}` : 'Organization context requires a current authorized read'}</small></div>{projection && <div className="wb-kpis">{kpis.map(item => <span key={item.id}><strong>{item.target}</strong><small>{item.label}</small></span>)}</div>}</div>

    <MemoryPanel projection={projection} status={status} error={error} onRefresh={() => { void refresh() }} onAdd={() => setAddOpen(true)} />
    {projection && <><KnowledgePanel key={`knowledge:${projection.profile.tenantId}:${projection.profile.workspaceId}`} /><TwinActions key={`actions:${projection.profile.tenantId}:${projection.profile.workspaceId}`} onProjection={setProjection} onRefresh={refresh} onDenied={reason => { projectionRequest.current?.abort(); clearScope(); setError(reason); setStatus('authentication_required') }} /></>}

    {projection && <><nav className="wb-domain-tabs" aria-label="Authorized workbench domains">{domains.map(id => <button key={id} className={domainId === id ? 'active' : ''} onClick={() => selectDomain(id)}>{domainViews[id]?.[0]?.domainLabel ?? id}</button>)}</nav>
    <div className="wb-modebar"><div><button className={mode === 'Application' ? 'active' : ''} onClick={() => setMode('Application')}><LayoutDashboard size={14} />Application Mode</button><button className={mode === 'Canvas' ? 'active' : ''} onClick={() => setMode('Canvas')}><FileText size={14} />Canvas Mode</button></div><span>{domains.length} authorized domains · same records in both modes</span></div>

    <main className="wb-main">
      {mode === 'Application' ? <div className="wb-view-grid">{views.map((item, index) => <section key={`${item.domainId}-${item.title}`}><header><span>0{index + 1}</span><div><small>{item.domainLabel}</small><h2>{item.title}</h2><p>{item.description}</p></div></header><div className="wb-view-metric">{item.metric}</div><div className="wb-records">{item.sample.map((row, rowIndex) => <div key={`${row[0]}-${rowIndex}`}><strong>{row[0]}</strong><span>{row[1]}</span><small>{row[2]}</small></div>)}</div><button className="wb-preview" onClick={() => { setViewIndex(index); setMode('Canvas') }}>Preview {item.title}<ArrowRight size={14} /></button></section>)}</div> : <div className="wb-canvas"><aside>{views.map((item, index) => <button key={item.title} className={viewIndex === index ? 'active' : ''} onClick={() => setViewIndex(index)}><span>0{index + 1}</span><strong>{item.title}</strong><small>{item.metric}</small></button>)}</aside>{view && <section className="wb-document"><header><div><span>{view.domainLabel} · Living business context</span><h1>{view.title}</h1><p>{view.description}</p></div><span className="wb-pill">{view.metric}</span></header><div className="wb-document-kpis">{kpis.map(item => <div key={item.id}><strong>{item.target}</strong><span>{item.label}</span><small>Organization objective</small></div>)}</div><div className="wb-document-records"><span>Connected records</span>{view.sample.map((row, rowIndex) => <div key={`${row[0]}-${rowIndex}`}><strong>{row[0]}</strong><p>{row[1]} · {row[2]}</p></div>)}</div><label className="wb-editor"><span>Working note</span><textarea value={draft} onChange={event => setDraft(event.target.value)} rows={5} /></label><footer><button onClick={() => { localStorage.setItem('spine-workbench-draft', draft); notify('Draft saved locally. No canonical write occurred.') }}>Save local draft</button><button className="wb-primary" onClick={() => { window.open(platformModuleUrl(view.nextModule), '_blank', 'noopener,noreferrer') }}>Open related Platform evidence<ArrowRight size={14} /></button></footer></section>}</div>}
    </main></>}

    <footer className="wb-boundary"><div><AppWindow size={16} /><span><strong>Separate Workspace app</strong><small>Shares Platform context and governance while keeping its own app entry and runtime.</small></span></div><div><Sparkles size={16} /><span><strong>AI Workbench</strong><small>Role-aware Twin and governed proposals.</small></span></div><button onClick={() => { window.open(platformModuleUrl('overview'), '_blank', 'noopener,noreferrer') }}>Open Platform<ArrowRight size={14} /></button></footer>

    {addOpen && <div className="wb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setAddOpen(false) }}><section className="wb-modal" role="dialog" aria-modal="true" aria-labelledby="add-connector-title"><header><div><span>Living memory</span><h2 id="add-connector-title">Add a connector proposal</h2><p>The event appears in Workbench immediately as a proposal. Authorization, execution, and readback remain separate.</p></div><button onClick={() => setAddOpen(false)} aria-label="Close connector form"><X size={17} /></button></header><form onSubmit={addConnector}><label>Provider<select autoFocus value={providerId} onChange={event => { const value = event.target.value as AddOrganizationConnectorInput['providerId']; setProviderId(value); setConnectionName(`${event.target.selectedOptions[0].text} · Workspace`) }}><option value="zendesk">Zendesk</option><option value="slack">Slack</option><option value="salesforce">Salesforce</option><option value="hubspot">HubSpot</option><option value="notion">Notion</option><option value="google-drive">Google Drive</option></select></label><label>Connection name<input value={connectionName} onChange={event => setConnectionName(event.target.value)} minLength={3} maxLength={120} required /></label><label>Scope<select value={scope} onChange={event => setScope(event.target.value as AddOrganizationConnectorInput['scope'])}><option>Workspace</option><option>Organization</option><option>User</option></select></label>{formError && <p className="wb-form-error" role="alert">{formError}</p>}<div className="wb-modal-note">Creates <code>connector.proposed</code> with <code>dispatched: false</code> and <code>readback: not_observed</code>.</div><footer><button type="button" onClick={() => setAddOpen(false)}>Cancel</button><button className="wb-primary" type="submit" disabled={saving}>{saving ? 'Adding proposal…' : 'Add connector proposal'}<Plus size={14} /></button></footer></form></section></div>}
    {notice && <div className="wb-toast" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={13} /></button></div>}
  </div>
}

function MemoryPanel({ projection, status, error, onRefresh, onAdd }: { projection: OrganizationMemoryProjection | null; status: MemoryStatus; error: string; onRefresh: () => void; onAdd: () => void }) {
  return <section className="wb-memory-panel" aria-live="polite"><header><div><span>Living memory</span><h2>Connected organization memory</h2><p>Every connector event increases the revision and refreshes this Workbench projection.</p></div><div className="wb-memory-actions"><button onClick={onRefresh}><RefreshCw size={14} />Refresh</button><button className="wb-primary" onClick={onAdd} disabled={status !== 'ready'}><Plus size={14} />Add connector</button></div></header>
    {status === 'loading' && <div className="wb-memory-state">Loading the organization memory projection…</div>}
    {status === 'error' && <div className="wb-memory-state wb-memory-error" role="alert"><strong>Projection unavailable</strong><span>{error}. Refresh after access or service availability is restored.</span></div>}
    {status === 'authentication_required' && <div className="wb-memory-state wb-memory-error" role="alert"><strong>One Auth is required</strong><span>Sign in to read tenant-owned organization memory.</span>{clerkEnabled ? <SignInButton mode="modal"><button className="wb-primary">Sign in securely</button></SignInButton> : <small>Clerk is not configured in this preview.</small>}</div>}
    {projection && status === 'ready' && <><div className="wb-memory-meta"><strong>r{projection.revision}</strong><span>Updated {new Date(projection.updatedAt).toLocaleString()}</span><span>{projection.evidence}</span><span>{projection.workbench.views.length} role-authorized views</span></div><div className="wb-source-summary"><span><strong>{projection.sourceSummary.total}</strong><small>Living connectors</small></span><span><strong>{projection.sourceSummary.proposed}</strong><small>Awaiting approval</small></span><span><strong>{projection.sourceSummary.readbackMatched}</strong><small>Sample readbacks matched</small></span><span><strong>{projection.sourceSummary.pendingReadback}</strong><small>Readback not observed</small></span></div><div className="wb-connector-list">{projection.connectors.map(connector => <article key={connector.connectionId}><div><strong>{connector.name}</strong><span className={connector.state === 'proposed' ? 'wb-state-pending' : 'wb-state-sample'}>{connector.state}</span></div><code>{connector.connectionId}</code><p>{connector.scope} · r{connector.revision} · {connector.evidence}</p><small>Readback: {connector.readback} · Dispatched: {String(connector.dispatched)}</small></article>)}</div><details className="wb-event-details"><summary>Recent memory events</summary><div>{projection.recentEvents.map(event => <article key={event.id}><span>r{event.revision}</span><strong>{event.eventType}</strong><p>{event.payload.name}</p>{event.payload.body && <p className="wb-event-body">{event.payload.body}</p>}<small>{event.evidence} · {event.payload.readback}{event.payload.sourceRevision ? ` · ${event.payload.sourceRevision.slice(0, 12)}` : ''}{event.payload.host ? ` · ${event.payload.host}` : ''}</small></article>)}</div></details></>}
  </section>
}
