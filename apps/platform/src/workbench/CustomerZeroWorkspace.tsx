import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, ArrowLeft, CheckCircle, ChevronDown, ChevronRight, Clock,
  Database, Download, FileText, Globe, Home, Layers, LayoutDashboard, Loader2,
  Play, Plug, RefreshCw, Save, Search, ShieldAlert, X, XCircle,
} from 'lucide-react'
import { SignInButton } from '@clerk/react'
import { clerkEnabled } from './auth'
import {
  assignCustomerZeroObjective,
  fetchCustomerZeroActivation,
  handoverCsvUrl,
  runCustomerZeroOperation,
} from './customer-zero'
import type {
  AgenticOperation, AgenticOperationKind, AgenticRun,
  CanonicalRecord, CustomerZeroActivationProjection,
  CustomerZeroConnector,
} from '../../../../contracts/customer-zero'

type CZStatus = 'loading' | 'ready' | 'error' | 'authentication_required'
type CZView = 'home' | 'domains' | 'connectors' | 'schema' | 'fabric' | 'handover'

const defaultObjective = 'Activate all operational domains for Spine InnovTech Private Limited and validate each against the Universal Base Schema with fixture-only evidence.'

function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : initial } catch { return initial }
  })
  const set = useCallback((v: T) => { setValue(v); try { localStorage.setItem(key, JSON.stringify(v)) } catch {} }, [key])
  return [value, set]
}

export default function CustomerZeroWorkspace() {
  const [projection, setProjection] = useState<CustomerZeroActivationProjection | null>(null)
  const [status, setStatus] = useState<CZStatus>('loading')
  const [error, setError] = useState('')
  const [activeView, setActiveView] = useState<CZView>('home')
  const [notice, setNotice] = useState('')
  const [runs, setRuns] = useState<AgenticRun[]>([])

  const notify = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 4000)
  }, [])

  const refresh = useCallback(async () => {
    setStatus('loading')
    setError('')
    try {
      const data = await fetchCustomerZeroActivation()
      setProjection(data)
      setRuns(data.runs)
      setStatus('ready')
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'customer_zero_unavailable'
      setError(message)
      setStatus(message.includes('auth') ? 'authentication_required' : 'error')
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const runOp = async (kind: AgenticOperationKind, operationId: string) => {
    try {
      const result = await runCustomerZeroOperation(kind, operationId)
      setRuns(prev => [result.run, ...prev])
      setProjection(result.projection)
      notify(`${result.run.kind} · ${result.run.operationId} · ${result.run.state}`)
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Run failed')
    }
  }

  return (
    <div className="cz-app">
      <CZTopBar activeView={activeView} onViewChange={setActiveView} />
      <CZContext projection={projection} />
      <CZWarningBanner />

      {status === 'loading' && <CZLoadingState />}
      {status === 'error' && <CZErrorState error={error} onRetry={refresh} />}
      {status === 'authentication_required' && <CZAuthState />}

      {projection && status === 'ready' && (
        <main className="cz-main">
          {activeView === 'home' && (
            <AgenticHome
              projection={projection}
              runs={runs}
              onRun={runOp}
              onAssignObjective={async (objective) => {
                try {
                  const result = await assignCustomerZeroObjective(objective)
                  setRuns(prev => [result.run, ...prev])
                  setProjection(result.projection)
                  notify('Objective assigned · awaiting human approval')
                } catch (caught) {
                  notify(caught instanceof Error ? caught.message : 'Objective assignment failed')
                }
              }}
              onRunAllSyncs={async () => {
                const syncs = projection.operations.syncs
                let count = 0
                const failures: string[] = []
                for (const sync of syncs) {
                  try { await runCustomerZeroOperation('sync', sync.id); count++ }
                  catch { failures.push(sync.id) }
                }
                notify(failures.length
                  ? `Fixture-verified ${count}/${syncs.length} syncs · ${failures.length} failed: ${failures.join(', ')} · no provider dispatch`
                  : `Fixture-verified ${count}/${syncs.length} syncs · no provider dispatch`)
                await refresh()
              }}
              notify={notify}
            />
          )}
          {activeView === 'domains' && <DomainsView projection={projection} notify={notify} />}
          {activeView === 'connectors' && <ConnectorsView connectors={projection.connectors} />}
          {activeView === 'schema' && <BaseSchemaView schema={projection.baseSchema} />}
          {activeView === 'fabric' && <FabricView fabric={projection.fabric} />}
          {activeView === 'handover' && <HandoverView projection={projection} />}
        </main>
      )}

      {notice && <div className="wb-toast cz-toast" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={13} /></button></div>}
    </div>
  )
}

function CZTopBar({ activeView, onViewChange }: { activeView: CZView; onViewChange: (v: CZView) => void }) {
  const items: { id: CZView; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Agentic Home', icon: Home },
    { id: 'domains', label: 'Domains', icon: Globe },
    { id: 'connectors', label: 'Connectors', icon: Plug },
    { id: 'schema', label: 'Base Schema', icon: Database },
    { id: 'fabric', label: 'Spine Fabric', icon: Layers },
    { id: 'handover', label: 'Handover', icon: FileText },
  ]
  return (
    <header className="cz-topbar">
      <div className="cz-brand">
        <span className="wb-mark"><i /><i /><i /></span>
        <div>
          <strong>Customer Zero</strong>
          <small>Founder Workspace · Spine InnovTech</small>
        </div>
      </div>
      <nav className="cz-nav" aria-label="Customer Zero views">
        {items.map(item => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              className={activeView === item.id ? 'active' : ''}
              onClick={() => onViewChange(item.id)}
              aria-current={activeView === item.id ? 'page' : undefined}
            >
              <Icon size={14} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>
      <button className="cz-legacy-link" onClick={() => { window.location.hash = '#/workbench' }}>
        <ArrowLeft size={14} />Human Workbench
      </button>
    </header>
  )
}

function CZContext({ projection }: { projection: CustomerZeroActivationProjection | null }) {
  const handover = projection?.handover
  return (
    <div className="cz-context">
      <div>
        <span>Organization</span>
        <strong>{projection?.profile.legalName ?? 'Loading…'}</strong>
        <small>
          {projection
            ? `${projection.profile.tenantId} · ${projection.profile.workspaceId} · ${projection.profile.environment} · Founder & CEO: Nirmal Prince`
            : 'Loading Customer Zero activation projection'}
        </small>
      </div>
      <div className="cz-kpis">
        <span><strong>{handover?.authorizedDomains ?? '-'}</strong><small>Authorized domains</small></span>
        <span><strong>{handover ? `${handover.demoChecksComplete}/${handover.totalAcceptanceChecks}` : '-'}</strong><small>Fixture checks</small></span>
        <span><strong>{handover?.productionReady === false ? 'No' : '-'}</strong><small>Production ready</small></span>
        <span><strong>{projection?.baseSchema.entityCount ?? '-'}</strong><small>Base Schema entities</small></span>
      </div>
    </div>
  )
}

function CZWarningBanner() {
  return (
    <div className="cz-warning" role="alert">
      <ShieldAlert size={16} />
      <div>
        <strong>Synthetic fixture environment · no live provider</strong>
        <small>All records are synthetic fixtures. No OAuth, provider dispatch, independent readback, billing collection, or external execution is claimed. Customer Zero is a validated demonstration only.</small>
      </div>
    </div>
  )
}

function CZLoadingState() {
  return <div className="cz-state"><Loader2 size={20} className="cz-spin" />Loading Customer Zero activation projection…</div>
}

function CZErrorState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="cz-state cz-state-error">
      <AlertTriangle size={20} />
      <strong>Projection unavailable</strong>
      <span>{error}. The current values cannot be marked as live.</span>
      <button onClick={onRetry} className="wb-primary">Retry</button>
    </div>
  )
}

function CZAuthState() {
  return (
    <div className="cz-state cz-state-error">
      <AlertTriangle size={20} />
      <strong>Authentication required</strong>
      <span>Sign in to read the Customer Zero activation projection.</span>
      {clerkEnabled
        ? <SignInButton mode="modal"><button className="wb-primary">Sign in securely</button></SignInButton>
        : <small>One Auth is not configured in this local fixture preview.</small>}
    </div>
  )
}

/* ───────── Agentic Home ───────── */

function AgenticHome({
  projection, runs, onRun, onAssignObjective, onRunAllSyncs, notify,
}: {
  projection: CustomerZeroActivationProjection
  runs: AgenticRun[]
  onRun: (kind: AgenticOperationKind, operationId: string) => Promise<void>
  onAssignObjective: (objective: string) => Promise<void>
  onRunAllSyncs: () => Promise<void>
  notify: (msg: string) => void
}) {
  const [objective, setObjective] = useState(defaultObjective)
  const [assigning, setAssigning] = useState(false)
  const [filter, setFilter] = useState<AgenticOperationKind | 'all'>('all')
  const [busyOps, setBusyOps] = useState<Set<string>>(new Set())
  const [runningAll, setRunningAll] = useState(false)

  const operations = useMemo<AgenticOperation[]>(() => {
    if (filter === 'all') return [...projection.operations.workflows, ...projection.operations.syncs, ...projection.operations.automations]
    const key = filter === 'workflow' ? 'workflows' : filter === 'sync' ? 'syncs' : 'automations'
    return projection.operations[key]
  }, [projection, filter])

  const handleRun = async (op: AgenticOperation) => {
    const key = `${op.kind}:${op.id}`
    setBusyOps(prev => new Set(prev).add(key))
    try { await onRun(op.kind, op.id) }
    finally { setBusyOps(prev => { const next = new Set(prev); next.delete(key); return next }) }
  }

  const handleRunAll = async () => {
    setRunningAll(true)
    await onRunAllSyncs()
    setRunningAll(false)
  }

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (objective.trim().length < 12) { notify('Objective must be at least 12 characters'); return }
    setAssigning(true)
    try { await onAssignObjective(objective.trim()) } finally { setAssigning(false) }
  }

  const groupedAcme = useMemo(() => {
    const map = new Map<string, CanonicalRecord[]>()
    for (const record of projection.dataset.acme.records) {
      const list = map.get(record.source.providerId) ?? []
      list.push(record)
      map.set(record.source.providerId, list)
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [projection])

  return (
    <div className="cz-home">
      <section className="cz-panel">
        <header>
          <div>
            <span>Organization objective</span>
            <h2>Assign objective</h2>
            <p>Set a full-organization objective for the Twin to prepare. Execution remains governed and fixture-only.</p>
          </div>
        </header>
        <form onSubmit={handleAssign} className="cz-objective-form">
          <label>
            <span>Objective</span>
            <textarea value={objective} onChange={e => setObjective(e.target.value)} rows={3} required minLength={12} />
          </label>
          <div className="cz-form-actions">
            <button type="submit" className="wb-primary" disabled={assigning}>
              {assigning ? <><Loader2 size={14} className="cz-spin" />Assigning…</> : <><Play size={14} />Assign objective</>}
            </button>
          </div>
        </form>
      </section>

      <section className="cz-panel">
        <header>
          <div>
            <span>Agentic operations</span>
            <h2>Operations</h2>
            <p>Run individual workflows, syncs, and automations against synthetic fixtures.</p>
          </div>
          <button className="wb-primary" onClick={handleRunAll} disabled={runningAll}>
            {runningAll ? <><Loader2 size={14} className="cz-spin" />Running…</> : <><RefreshCw size={14} />Run all syncs</>}
          </button>
        </header>
        <div className="cz-filter-tabs">
          {(['all', 'workflow', 'sync', 'automation'] as const).map(k => (
            <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>
              {k === 'all' ? 'All' : `${k.charAt(0).toUpperCase() + k.slice(1)}s`}
            </button>
          ))}
        </div>
        <div className="cz-ops-list">
          {operations.map(op => {
            const key = `${op.kind}:${op.id}`
            const busy = busyOps.has(key)
            return (
              <article key={key} className="cz-op-card">
                <div className="cz-op-header">
                  <div>
                    <span className={`cz-pill cz-pill-${op.kind}`}>{op.kind}</span>
                    <strong>{op.name}</strong>
                  </div>
                  <button
                    className="wb-primary"
                    onClick={() => void handleRun(op)}
                    disabled={busy}
                    aria-label={`Run ${op.name}`}
                  >
                    {busy ? <><Loader2 size={14} className="cz-spin" />Running…</> : <><Play size={14} />Run</>}
                  </button>
                </div>
                <p>{op.trigger}</p>
                <small>{op.domains.length} domains · {op.entities.length} entities · {op.steps.length} steps · autonomy: {op.autonomy}</small>
              </article>
            )
          })}
        </div>
      </section>

      <section className="cz-panel">
        <header>
          <div>
            <span>Fixture run history</span>
            <h2>Run history</h2>
            <p>Recent agentic runs with plan hash and evidence state.</p>
          </div>
        </header>
        {runs.length === 0 ? (
          <div className="cz-empty">No runs yet. Assign an objective or run an operation to begin.</div>
        ) : (
          <div className="cz-runs-table-wrap">
            <table className="cz-runs-table">
              <thead>
                <tr><th scope="col">Kind</th><th scope="col">Operation</th><th scope="col">State</th><th scope="col">Plan hash</th><th scope="col">Evidence</th><th scope="col">Provider dispatched</th><th scope="col">External writes</th><th scope="col">Time</th></tr>
              </thead>
              <tbody>
                {runs.map(run => (
                  <tr key={run.id}>
                    <td><span className={`cz-pill cz-pill-${run.kind}`}>{run.kind}</span></td>
                    <td>{run.operationId}</td>
                    <td><RunState state={run.state} /></td>
                    <td><code>{run.planHash.slice(0, 24)}…</code></td>
                    <td>{run.evidence}</td>
                    <td>{run.providerDispatched ? 'Yes' : 'No'}</td>
                    <td>{run.externalWrites}</td>
                    <td>{new Date(run.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="cz-panel">
        <header>
          <div>
            <span>Account 360</span>
            <h2>Acme Account 360</h2>
            <p>{projection.dataset.acme.records.length} fixture records grouped by provider.</p>
          </div>
        </header>
        <div className="cz-acme-grid">
          {groupedAcme.map(([provider, records]) => (
            <div key={provider} className="cz-acme-group">
              <header>
                <strong>{provider}</strong>
                <span>{records.length} records</span>
              </header>
              <div className="cz-acme-records">
                {records.slice(0, 6).map(record => (
                  <div key={record.id}>
                    <strong>{String(record.payload.name ?? record.payload.title ?? record.payload.subject ?? record.canonicalId)}</strong>
                    <span>{record.entityType}</span>
                    <small>{String(record.payload.status ?? record.payload.state ?? record.payload.stage ?? 'fixture')}</small>
                  </div>
                ))}
                {records.length > 6 && <div className="cz-more">+{records.length - 6} more</div>}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function RunState({ state }: { state: AgenticRun['state'] }) {
  if (state === 'fixture_completed') return <span className="cz-state-badge cz-badge-success"><CheckCircle size={12} />Fixture complete</span>
  if (state === 'awaiting_human_approval') return <span className="cz-state-badge cz-badge-warn"><Clock size={12} />Approval</span>
  return <span className="cz-state-badge">{state}</span>
}


/* ───────── Domains View ───────── */

function DomainsView({ projection, notify }: { projection: CustomerZeroActivationProjection; notify: (msg: string) => void }) {
  const [domainId, setDomainId] = useState(projection.domains[0]?.domainId ?? '')
  const [mode, setMode] = useState<'Application' | 'Canvas'>('Application')
  const [viewIndex, setViewIndex] = useState(0)
  const [notes, setNotes] = useLocalStorage<Record<string, string>>('cz-domain-notes', {})

  const domain = projection.domains.find(d => d.domainId === domainId)
  const domainViews = projection.workbench.views.filter(v => v.domainId === domainId)
  const view = domainViews[viewIndex] ?? domainViews[0]

  return (
    <div className="cz-domains">
      <nav className="cz-domain-tabs" aria-label="Customer Zero domains">
        {projection.domains.map(d => (
          <button
            key={d.domainId}
            className={domainId === d.domainId ? 'active' : ''}
            onClick={() => { setDomainId(d.domainId); setViewIndex(0) }}
          >
            {d.label}
            <span
              className={`cz-check-dot ${Object.entries(d.checks).filter(([key]) => key !== 'proof').every(([, value]) => value === 'verified_fixture') ? 'ok' : ''}`}
              title="Fixture checks only; live provider proof remains unobserved"
            />
          </button>
        ))}
      </nav>

      <div className="cz-modebar">
        <div>
          <button className={mode === 'Application' ? 'active' : ''} onClick={() => setMode('Application')}><LayoutDashboard size={14} />Application Mode</button>
          <button className={mode === 'Canvas' ? 'active' : ''} onClick={() => setMode('Canvas')}><FileText size={14} />Canvas Mode</button>
        </div>
        <span>{projection.domains.length} domains · same records in both modes · fixture only</span>
      </div>

      {domain && (
        <div className="cz-domain-meta">
          <div>
            <strong>{domain.label}</strong>
            <span>{domain.connectors.length} connectors · {domain.entities.length} entities · {domain.workflows.length} workflows · {domain.syncs.length} syncs · {domain.automations.length} automations</span>
          </div>
          <div className="cz-checks-row">
            {Object.entries(domain.checks).map(([key, val]) => (
              <span key={key} className={`cz-check-tag ${val === 'verified_fixture' ? 'ok' : val === 'not_observed' ? 'no' : ''}`}>
                {key}: {val}
              </span>
            ))}
          </div>
        </div>
      )}

      {mode === 'Application' ? (
        <div className="cz-view-grid">
          {domainViews.map((v, i) => (
            <section key={`${v.domainId}-${v.title}`}>
              <header>
                <span>0{i + 1}</span>
                <div>
                  <small>{v.domainLabel}</small>
                  <h3>{v.title}</h3>
                  <p>{v.description}</p>
                </div>
              </header>
              <div className="cz-view-metric">{v.metric}</div>
              <div className="wb-records">
                {v.sample.map((row, ri) => (
                  <div key={`${row[0]}-${ri}`}>
                    <strong>{row[0]}</strong>
                    <span>{row[1]}</span>
                    <small>{row[2]}</small>
                  </div>
                ))}
              </div>
              <button className="wb-preview" onClick={() => { setViewIndex(i); setMode('Canvas') }}>
                Open {v.title}<ChevronRight size={14} />
              </button>
            </section>
          ))}
          {domainViews.length === 0 && <div className="cz-empty">No views registered for this domain.</div>}
        </div>
      ) : (
        <div className="wb-canvas cz-canvas">
          <aside>
            {domainViews.map((v, i) => (
              <button key={`${v.domainId}-${v.title}`} className={viewIndex === i ? 'active' : ''} onClick={() => setViewIndex(i)}>
                <span>0{i + 1}</span>
                <strong>{v.title}</strong>
                <small>{v.metric}</small>
              </button>
            ))}
          </aside>
          {view && (
            <section className="wb-document">
              <header>
                <div>
                  <span>{view.domainLabel} · Customer Zero fixture context</span>
                  <h1>{view.title}</h1>
                  <p>{view.description}</p>
                </div>
                <span className="wb-pill">{view.metric}</span>
              </header>
              <div className="wb-document-kpis">
                {projection.workbench.kpis.map(k => (
                  <div key={k.id}><strong>{k.target}</strong><span>{k.label}</span><small>Organization objective</small></div>
                ))}
              </div>
              <div className="wb-document-records">
                <span>Connected records</span>
                {view.sample.map((row, ri) => (
                  <div key={`${row[0]}-${ri}`}><strong>{row[0]}</strong><p>{row[1]} · {row[2]}</p></div>
                ))}
              </div>
              <label className="wb-editor">
                <span>Working note</span>
                <textarea
                  value={notes[view.title] ?? ''}
                  onChange={e => setNotes({ ...notes, [view.title]: e.target.value })}
                  rows={5}
                  placeholder="Add working notes for this view…"
                />
              </label>
              <footer>
                <button onClick={() => { notify('Note saved locally. No canonical write occurred.') }}>
                  <Save size={14} />Save local note
                </button>
              </footer>
            </section>
          )}
        </div>
      )}

      {domain && (
        <div className="cz-domain-detail">
          <h3>Domain operations</h3>
          <div className="cz-op-mini-list">
            {[...domain.workflows, ...domain.syncs, ...domain.automations].map(opId => {
              const op = projection.operations.workflows.find(o => o.id === opId)
                ?? projection.operations.syncs.find(o => o.id === opId)
                ?? projection.operations.automations.find(o => o.id === opId)
              if (!op) return null
              return (
                <div key={opId} className="cz-op-mini">
                  <span className={`cz-pill cz-pill-${op.kind}`}>{op.kind}</span>
                  <strong>{op.name}</strong>
                  <small>{op.trigger}</small>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/* ───────── Connectors View ───────── */

function ConnectorsView({ connectors }: { connectors: CustomerZeroConnector[] }) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const term = search.toLowerCase()
    return connectors.filter(c =>
      c.name.toLowerCase().includes(term) ||
      c.category.toLowerCase().includes(term) ||
      c.domains.some(d => d.toLowerCase().includes(term))
    )
  }, [connectors, search])

  return (
    <div className="cz-connectors">
      <div className="cz-search-bar">
        <Search size={16} />
        <input
          type="text"
          aria-label="Search connectors"
          placeholder="Search connectors by name, category, or domain…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <span>{filtered.length} of {connectors.length} connectors</span>
      </div>
      <div className="cz-connector-grid">
        {filtered.map(c => (
          <article key={c.id} className="cz-connector-card">
            <header>
              <div>
                <strong>{c.name}</strong>
                <span className={`cz-state-badge ${c.state === 'fixture_registered' ? 'cz-badge-success' : 'cz-badge-warn'}`}>{c.state}</span>
              </div>
              <small>{c.category}</small>
            </header>
            <div className="cz-connector-body">
              <div className="cz-connector-stat"><strong>{c.recordCount}</strong><small>Fixture records</small></div>
              <div className="cz-connector-stat"><strong>{c.domains.length}</strong><small>Domains</small></div>
              <div className="cz-connector-stat"><strong>{c.entities.length}</strong><small>Entities</small></div>
            </div>
            <div className="cz-connector-tags">
              {c.domains.map(d => <span key={d} className="cz-tag">{d}</span>)}
            </div>
            <footer>
              <span>Auth: <strong>{c.authorization}</strong></span>
              <span>Readback: <strong>{c.readback}</strong></span>
              <span>Contact: <strong>{String(c.providerContact)}</strong></span>
            </footer>
          </article>
        ))}
      </div>
    </div>
  )
}

/* ───────── Base Schema View ───────── */

function BaseSchemaView({ schema }: { schema: CustomerZeroActivationProjection['baseSchema'] }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (id: string) => {
    setOpen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }
  return (
    <div className="cz-schema">
      <div className="cz-schema-header">
        <div>
          <strong>Universal Base Schema</strong>
          <span>Version {schema.version} · {schema.entityCount} entities · {schema.families.length} families · {schema.coverage.entitiesWithFixtures} fixture-covered · {schema.coverage.schemaOnlyEntities.length} schema-only</span>
        </div>
        <code className="cz-checksum">{schema.checksum}</code>
      </div>
      <div className="cz-family-list">
        {schema.families.map(family => (
          <details key={family.id} className="cz-family" open={open.has(family.id)}>
            <summary onClick={event => { event.preventDefault(); toggle(family.id) }}>
              <span><strong>{family.name}</strong><small>{family.entities.length} entities</small></span>
              <ChevronDown size={14} className={open.has(family.id) ? 'cz-rotated' : ''} />
            </summary>
            <div className="cz-entity-list">
              {family.entities.map(entity => (
                <article key={entity.id} className="cz-entity">
                  <header>
                    <strong>{entity.name}</strong>
                    <span className={`cz-class-badge cz-class-${entity.classification.replace(/\s+/g, '-').toLowerCase()}`}>{entity.classification}</span>
                  </header>
                  <div className="cz-entity-fields">
                    <div>
                      <small>Required fields</small>
                      <div className="cz-field-tags">
                        {entity.requiredFields.map(f => <span key={f} className="cz-field-tag">{f}</span>)}
                      </div>
                    </div>
                    {entity.relationships.length > 0 && (
                      <div>
                        <small>Relationships</small>
                        <div className="cz-field-tags">
                          {entity.relationships.map(r => <span key={r} className="cz-rel-tag">{r}</span>)}
                        </div>
                      </div>
                    )}
                  </div>
                  <footer>Owner: <strong>{entity.owner}</strong></footer>
                </article>
              ))}
            </div>
          </details>
        ))}
      </div>
    </div>
  )
}

/* ───────── Spine Fabric View ───────── */

function FabricView({ fabric }: { fabric: CustomerZeroActivationProjection['fabric'] }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (id: string) => {
    setOpen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  }

  return (
    <div className="cz-fabric">
      <div className="cz-fabric-header">
        <div>
          <strong>Spine Fabric</strong>
          <span>{fabric.version} · revision {fabric.revision} · {fabric.canonicalRecordCount} canonical records · {fabric.relationshipCount} relationships across {Object.keys(fabric.relationshipTypeCoverage).length} types</span>
        </div>
        <div className="cz-fabric-badges">
          <span className="cz-state-badge cz-badge-warn">canonicalTruth: {fabric.canonicalTruthState}</span>
          <span className="cz-state-badge cz-badge-warn">trust: {fabric.trust.state}</span>
          <span className="cz-state-badge cz-badge-warn">drift: {fabric.drift.state}</span>
        </div>
      </div>

      <div className="cz-fabric-note">
        <AlertTriangle size={16} />
        <p>All fabric projections are synthetic context-plane fixtures. No real provider object storage upload, independent readback, or live trust measurement is claimed.</p>
      </div>

      <div className="cz-fabric-sections">
        {/* Storage Planes */}
        <section className="cz-fabric-section">
          <h3>Storage planes</h3>
          <div className="cz-fabric-cards">
            {fabric.storagePlanes.map(plane => (
              <div key={plane.plane} className="cz-fabric-card">
                <strong>{plane.plane}</strong>
                <span className={`cz-state-badge ${plane.state === 'synthetic_fixture' ? 'cz-badge-success' : 'cz-badge-warn'}`}>{plane.state}</span>
                <small>{plane.role}</small>
                <small>binaryInSql: {String(plane.binaryContentInSql)}</small>
              </div>
            ))}
          </div>
        </section>

        {/* Relationship graph */}
        <section className="cz-fabric-section">
          <h3>Relationship graph · {fabric.relationshipCount} realized links</h3>
          <div className="cz-fabric-tags">
            {Object.entries(fabric.relationshipTypeCoverage).map(([type, count]) => <span key={type} className="cz-tag">{type}: {count}</span>)}
          </div>
        </section>

        {/* Memory Layers */}
        <section className="cz-fabric-section">
          <h3>Memory layers</h3>
          <div className="cz-fabric-cards">
            {fabric.memoryLayers.map(layer => (
              <div key={layer.layer} className="cz-fabric-card">
                <strong>{layer.layer}</strong>
                <span>{layer.recordCount} records</span>
                <span className={`cz-state-badge ${layer.state === 'synthetic_fixture' ? 'cz-badge-success' : 'cz-badge-warn'}`}>{layer.state}</span>
                <small>sharing: {layer.sharing}</small>
              </div>
            ))}
          </div>
        </section>

        {/* Evidence Planes */}
        <section className="cz-fabric-section">
          <h3>Evidence planes</h3>
          <div className="cz-fabric-cards">
            {fabric.evidencePlanes.map(plane => (
              <div key={plane.plane} className="cz-fabric-card">
                <strong>{plane.plane}</strong>
                <span>{plane.recordCount} records</span>
                <span className={`cz-state-badge ${plane.state === 'synthetic_fixture' ? 'cz-badge-success' : 'cz-badge-warn'}`}>{plane.state}</span>
                <small>promotion: {plane.canonicalPromotion}</small>
              </div>
            ))}
          </div>
        </section>

        {/* Identity & Trust */}
        <section className="cz-fabric-section">
          <h3>Identity resolution</h3>
          <div className="cz-fabric-kv">
            <div><span>State</span><strong>{fabric.identityResolution.state}</strong></div>
            <div><span>Strategy</span><strong>{fabric.identityResolution.strategy}</strong></div>
            <div><span>Auto-merge</span><strong>{String(fabric.identityResolution.autoMerge)}</strong></div>
            <div><span>Identity links</span><strong>{fabric.identityLinkCount}</strong></div>
            <div><span>Duplicate records</span><strong>{fabric.duplicateRecordCount}</strong></div>
          </div>
        </section>

        {/* Adaptive Schema & Drift */}
        <section className="cz-fabric-section">
          <h3>Adaptive schema & drift</h3>
          <div className="cz-fabric-kv">
            <div><span>Schema state</span><strong>{fabric.adaptiveSchema.state}</strong></div>
            <div><span>Canonical write</span><strong>{fabric.adaptiveSchema.canonicalWrite}</strong></div>
            <div><span>Drift state</span><strong>{fabric.drift.state}</strong></div>
            <div><span>Live baseline</span><strong>{String(fabric.drift.liveBaseline)}</strong></div>
            <div><span>Automation action</span><strong>{fabric.drift.automationAction}</strong></div>
          </div>
        </section>

        {/* Boundaries */}
        <section className="cz-fabric-section">
          <h3>Boundaries</h3>
          <div className="cz-fabric-kv">
            {Object.entries(fabric.boundaries).map(([key, val]) => (
              <div key={key}><span>{key}</span><strong>{val}</strong></div>
            ))}
          </div>
        </section>

        {/* Artifacts */}
        <section className="cz-fabric-section">
          <h3>Artifacts · {fabric.artifacts.total} total · synthetic manifest-only references</h3>
          <div className="cz-fabric-artifact-stats">
            {Object.entries(fabric.artifacts.byKind).map(([kind, count]) => (
              <div key={kind} className="cz-fabric-card">
                <strong>{kind}</strong>
                <span>{count}</span>
              </div>
            ))}
          </div>
          <details className="cz-fabric-manifests" open={open.has('manifests')}>
            <summary onClick={event => { event.preventDefault(); toggle('manifests') }}>
              <span>Artifact manifest table</span>
              <ChevronDown size={14} className={open.has('manifests') ? 'cz-rotated' : ''} />
            </summary>
            <div className="cz-manifest-table-wrap">
              <table className="cz-manifest-table">
                <thead>
                  <tr>
                    <th scope="col">Artifact ID</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Storage</th>
                    <th scope="col">MIME type</th>
                    <th scope="col">Bytes</th>
                    <th scope="col">Checksum</th>
                    <th scope="col">Availability</th>
                    <th scope="col">Readback</th>
                  </tr>
                </thead>
                <tbody>
                  {fabric.artifacts.manifests.map(m => (
                    <tr key={m.artifactId}>
                      <td><code>{m.artifactId}</code></td>
                      <td>{m.kind}</td>
                      <td>{m.storageClass}</td>
                      <td>{m.mimeType}</td>
                      <td>{m.byteLength.toLocaleString()}</td>
                      <td><code>{m.checksum.slice(0, 16)}…</code></td>
                      <td>{m.availability}</td>
                      <td>{m.readback}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>

        {/* Revisions */}
        <section className="cz-fabric-section">
          <h3>Revisions · {fabric.revisions.length} events</h3>
          <div className="cz-revision-list">
            {fabric.revisions.map((rev, i) => (
              <div key={i} className="cz-fabric-card">
                <strong>r{rev.revision}</strong>
                <span>{rev.eventType}</span>
                <span className="cz-state-badge cz-badge-success">{rev.evidence}</span>
                <small>dispatched: {String(rev.providerDispatched)}</small>
              </div>
            ))}
          </div>
        </section>

        {/* Storage Adapters */}
        {fabric.storageAdapters.length > 0 && (
          <section className="cz-fabric-section">
            <h3>Storage adapters</h3>
            <div className="cz-fabric-tags">
              {fabric.storageAdapters.map(a => <span key={a} className="cz-tag">{a}</span>)}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

/* ───────── Handover View ───────── */

function HandoverView({ projection }: { projection: CustomerZeroActivationProjection }) {
  const { handover, domains } = projection
  return (
    <div className="cz-handover">
      <div className="cz-handover-header">
        <div>
          <strong>Domain Handover</strong>
          <span>{domains.length} domains · {handover.demoChecksComplete}/{handover.totalAcceptanceChecks} checks · productionReady: {String(handover.productionReady)}</span>
        </div>
        <a className="wb-primary" href={handoverCsvUrl()} download role="button">
          <Download size={14} />Download handover.csv
        </a>
      </div>
      <div className="cz-handover-summary">
        <div className="cz-summary-card">
          <CheckCircle size={18} />
          <strong>{handover.authorizedDomains}/{handover.totalDomains}</strong>
          <small>Domains authorized</small>
        </div>
        <div className="cz-summary-card">
          <Clock size={18} />
          <strong>{handover.demoChecksComplete}/{handover.totalAcceptanceChecks}</strong>
          <small>Checks complete</small>
        </div>
        <div className="cz-summary-card">
          <AlertTriangle size={18} />
          <strong>{handover.totalAcceptanceChecks - handover.demoChecksComplete}</strong>
          <small>Checks pending</small>
        </div>
        <div className="cz-summary-card">
          <XCircle size={18} />
          <strong>Live proof: not_observed</strong>
          <small>Provider evidence</small>
        </div>
      </div>
      <div className="cz-handover-table-wrap">
        <table className="cz-handover-table">
          <thead>
            <tr>
              <th scope="col">Domain</th>
              <th scope="col">Schema</th>
              <th scope="col">Data</th>
              <th scope="col">UI</th>
              <th scope="col">Twin</th>
              <th scope="col">Workflow</th>
              <th scope="col">Sync</th>
              <th scope="col">Live proof</th>
            </tr>
          </thead>
          <tbody>
            {domains.map(d => (
              <tr key={d.domainId}>
                <td><strong>{d.label}</strong></td>
                <td><CheckValue value={d.checks.schema} /></td>
                <td><CheckValue value={d.checks.data} /></td>
                <td><CheckValue value={d.checks.ui} /></td>
                <td><CheckValue value={d.checks.twin} /></td>
                <td><CheckValue value={d.checks.workflow} /></td>
                <td><CheckValue value={d.checks.sync} /></td>
                <td><CheckValue value={d.checks.proof} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cz-handover-note">
        <AlertTriangle size={16} />
        <p>{handover.note}</p>
      </div>
    </div>
  )
}

function CheckValue({ value }: { value: string }) {
  if (value === 'verified_fixture') return <span className="cz-check-ok"><CheckCircle size={12} />Fixture</span>
  return <span className="cz-check-no"><XCircle size={12} />{value}</span>
}
