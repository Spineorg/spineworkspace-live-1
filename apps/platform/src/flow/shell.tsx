import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft, ArrowRight, Bell, Check, ChevronDown, ChevronLeft, ChevronRight,
  Command, Home, Inbox, Layers3, LockKeyhole, Menu, PanelLeftClose, PanelLeftOpen,
  Play, Rocket, Search, Settings2, X,
} from 'lucide-react'
import { flowMeta, flowSteps, getFlow, getModule, journey, moduleRegistry, nextInJourney } from './data'
import { useFlow } from './context'
import { SessionAvatar } from '../providers/auth'
import { Button, Mark, Modal, Notice, Pill, SearchField } from './ui'

export function FlowShell({ children }: { children: ReactNode }) {
  const { routeId, navigate, notify, scope, setScope, gatewayObservation } = useFlow()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(() => window.innerWidth >= 1320)
  const flow = getFlow(routeId)
  const module = getModule(routeId)
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen(true) }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [])
  const go = (id: string) => { navigate(id); setMobileOpen(false); setSearchOpen(false); setInboxOpen(false) }

  return <div className={`flow-app ${collapsed ? 'flow-collapsed' : ''}`}>
    <a className="skip-link" href="#flow-main">Skip to main content</a>
    <header className="flow-topbar">
      <button className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={18} /></button>
      <button className="topbar-brand" onClick={() => go('overview')} aria-label="Workspace overview"><Mark /></button>
      <nav className="surface-tabs" aria-label="Product surfaces"><button className={flow !== 'context' ? 'active' : ''} onClick={() => go('overview')}>Platform</button><button className={flow === 'context' ? 'active' : ''} onClick={() => go('twin')}>Agentic Home</button><button className={routeId === 'admin-overview' ? 'active' : ''} onClick={() => go('admin-overview')}><LockKeyhole size={12} />Admin Console</button></nav>
      <div className="scope-selectors"><select aria-label="Organization" value={scope.organization} onChange={event => setScope(current => ({ ...current, organization: event.target.value }))}><option>Acme</option><option>Acme Europe</option></select><span>›</span><select aria-label="Workspace" value={scope.workspace} onChange={event => setScope(current => ({ ...current, workspace: event.target.value }))}><option>Revenue</option><option>Company</option><option>Sandbox</option></select><span>›</span><select aria-label="Environment" value={scope.environment} onChange={event => setScope(current => ({ ...current, environment: event.target.value }))}><option>Production</option><option>Staging</option><option>Sandbox</option></select></div>
      <div className="topbar-actions"><button className={`gateway-chip ${gatewayObservation?.state === 'observed' ? 'observed' : ''}`} onClick={() => go('observability')}><i />Gateway <span>{gatewayObservation?.state === 'observed' ? `${gatewayObservation.latencyMs}ms` : 'not observed'}</span></button><button className="topbar-search" onClick={() => setSearchOpen(true)}><Search size={15} /><span>Search modules</span><kbd>⌘ K</kbd></button><button className="topbar-icon" onClick={() => setInboxOpen(true)} aria-label="Open unified inbox"><Inbox size={17} /><b>2</b></button><SessionAvatar fallback={<button className="topbar-avatar" onClick={() => notify('Preview profile · Workspace Admin · no live authentication')}>NP</button>} /></div>
    </header>
    <div className="flow-workspace">
      {mobileOpen && <button className="mobile-backdrop" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}
      <aside className={`flow-sidebar ${mobileOpen ? 'mobile-open' : ''}`}>
        <button className="sidebar-collapse" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}>{collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}</button>
        <button className="mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X size={17} /></button>
        <div className="sidebar-inner">
          <button className="onboarding-entry" onClick={() => go('onboarding')}><Rocket size={16} /><span><strong>Start onboarding</strong><small>Scope → Profile → Plan</small></span><ArrowRight size={14} /></button>
          <nav className="flow-nav" aria-label="Guided workflows">
            <FlowNavGroup flow="home" routeId={routeId} collapsed={collapsed} onNavigate={go} />
            <FlowNavGroup flow="connect" routeId={routeId} collapsed={collapsed} onNavigate={go} />
            <FlowNavGroup flow="context" routeId={routeId} collapsed={collapsed} onNavigate={go} />
            <FlowNavGroup flow="govern" routeId={routeId} collapsed={collapsed} onNavigate={go} />
            <FlowNavGroup flow="operate" routeId={routeId} collapsed={collapsed} onNavigate={go} />
            <FlowNavGroup flow="develop" routeId={routeId} collapsed={collapsed} onNavigate={go} />
          </nav>
          <div className="sidebar-bottom"><button className={routeId === 'module-index' ? 'active' : ''} onClick={() => go('module-index')}><Layers3 size={16} /><span>Module Index</span><small>{moduleRegistry.length}</small></button><button onClick={() => go('settings')}><Settings2 size={16} /><span>Settings & Help</span></button></div>
        </div>
      </aside>
      <main id="flow-main" className="flow-main"><FlowRibbon routeId={routeId} /><div className="route-frame" key={routeId}>{children}</div><FlowFooter routeId={routeId} /></main>
      {railOpen && <ContextRail moduleId={module.id} onClose={() => setRailOpen(false)} />}
      {!railOpen && <button className="rail-open" onClick={() => setRailOpen(true)} aria-label="Open flow context"><ChevronLeft size={15} /></button>}
    </div>
    <footer className="flow-statusbar"><span><i />GATEWAY · {gatewayObservation?.state === 'observed' ? `OBSERVED ${gatewayObservation.latencyMs}MS` : 'NOT OBSERVED'}</span><span>MARKETPLACE · {gatewayObservation?.state === 'observed' ? 'OBSERVED CATALOG' : 'COMPILED SNAPSHOT'}</span><span>FLOW · {flowMeta[flow].title.toUpperCase()}</span><span>SCREEN · {routeId === 'bindings' || routeId === 'observability' ? 'MIXED EVIDENCE' : 'SAMPLE DATA'}</span><span className="status-contract">CONTRACT · 2026-11-28.PLATFORM-RUNTIME.V1</span><span>BUILD · FLOW PREVIEW</span></footer>
    <nav className="mobile-actionbar" aria-label="Mobile actions"><button onClick={() => go('overview')}><Home size={17} /><span>Home</span></button><button onClick={() => setSearchOpen(true)}><Search size={17} /><span>Search</span></button><button onClick={() => go('connectors')}><Play size={17} /><span>Connect</span></button><button onClick={() => go('twin')}><Command size={17} /><span>Twin</span></button><button onClick={() => go('approvals')}><Bell size={17} /><span>Approvals</span></button></nav>
    {searchOpen && <ModuleSearch onClose={() => setSearchOpen(false)} onNavigate={go} />}
    {inboxOpen && <Modal title="Unified Inbox" description="Approvals, incidents, and system events within your authorized workspace." onClose={() => setInboxOpen(false)} drawer><div className="inbox-list"><button onClick={() => go('approvals')}><span>Approval</span><strong>Suspend stale HubSpot webhook binding</strong><p>Frozen plan awaiting your decision.</p><small>Sample · planHash 8f3a…91c2</small></button><button onClick={() => go('observability')}><span>System</span><strong>Observation source requires attention</strong><p>Worker telemetry remains unobserved. Gateway catalog can be observed independently.</p><small>System · preview</small></button></div></Modal>}
  </div>
}

function FlowNavGroup({ flow, routeId, collapsed, onNavigate }: { flow: keyof typeof flowMeta; routeId: string; collapsed: boolean; onNavigate: (id: string) => void }) {
  const meta = flowMeta[flow]
  const Icon = meta.icon
  const steps = flow === 'home' ? ['overview', 'readiness'] : flowSteps(flow)
  return <section className="flow-nav-group"><span className="flow-nav-title"><Icon size={15} /><span>{meta.title}</span><ChevronDown size={11} /></span>{!collapsed && <small>{meta.subtitle}</small>}<div>{steps.map((id, index) => { const item = getModule(id); const current = routeId === id; const journeyIndex = journey.indexOf(id); const currentJourneyIndex = journey.indexOf(routeId); const done = journeyIndex < currentJourneyIndex; return <button key={id} className={current ? 'active' : ''} onClick={() => onNavigate(id)} title={collapsed ? item.label : undefined}><span className={`flow-step-index ${done ? 'done' : ''}`}>{done ? <Check size={10} /> : index + 1}</span><span>{item.label}</span>{current && <ChevronRight size={12} />}</button> })}</div></section>
}

function FlowRibbon({ routeId }: { routeId: string }) {
  const { navigate } = useFlow()
  const flow = getFlow(routeId)
  if (flow === 'home' || flow === 'modules' || routeId === 'module-index') return null
  const steps = flowSteps(flow)
  const currentIndex = steps.indexOf(routeId)
  return <div className="flow-ribbon"><div><span>{flowMeta[flow].title}</span><small>{flowMeta[flow].subtitle}</small></div><nav aria-label="Current workflow">{steps.map((id, index) => { const item = getModule(id); return <button key={id} className={id === routeId ? 'active' : index < currentIndex ? 'done' : ''} onClick={() => navigate(id)}><span>{index < currentIndex ? <Check size={11} /> : index + 1}</span><p>{item.label}</p>{index < steps.length - 1 && <i />}</button> })}</nav></div>
}

function FlowFooter({ routeId }: { routeId: string }) {
  const { navigate } = useFlow()
  if (!journey.includes(routeId)) return null
  const previous = nextInJourney(routeId, -1)
  const next = nextInJourney(routeId)
  const index = journey.indexOf(routeId)
  return <footer className="flow-footer"><Button disabled={index === 0} onClick={() => navigate(previous)}><ArrowLeft size={14} />Back: {getModule(previous).label}</Button><div><span>Step {index + 1} of {journey.length}</span><small>{index === journey.length - 1 ? 'Flow complete' : `Next: ${getModule(next).label}`}</small></div><Button variant="primary" disabled={index === journey.length - 1} onClick={() => navigate(next)}>{getModule(next).label}<ArrowRight size={14} /></Button></footer>
}

function ContextRail({ moduleId, onClose }: { moduleId: string; onClose: () => void }) {
  const { scope, profile, selectedConnectionId, activationStep, navigate } = useFlow()
  const module = getModule(moduleId)
  const next = nextInJourney(moduleId)
  return <aside className="context-rail"><header><span>Flow context</span><button onClick={onClose} aria-label="Close context rail"><X size={14} /></button></header><section><h2>Current screen</h2><strong>{module.label}</strong><p>{module.description}</p><Pill>{module.flow}</Pill></section><section><h2>Authorized scope</h2><dl><dt>Organization</dt><dd>{scope.organization}</dd><dt>Workspace</dt><dd>{scope.workspace}</dd><dt>Environment</dt><dd>{scope.environment}</dd><dt>Runtime profile</dt><dd>{profile}</dd></dl></section><section><h2>Evidence carried forward</h2><dl><dt>Selected connection</dt><dd><code>{selectedConnectionId}</code></dd><dt>Activation</dt><dd>{activationStep}/5 sample steps</dd><dt>Context revision</dt><dd><code>14</code></dd><dt>Observation</dt><dd>Source-specific</dd></dl></section>{journey.includes(moduleId) && moduleId !== journey[journey.length - 1] && <section className="rail-next"><span>Correct next step</span><strong>{getModule(next).label}</strong><p>{getModule(next).description}</p><Button variant="primary" className="full-width" onClick={() => navigate(next)}>Continue flow<ArrowRight size={14} /></Button></section>}<Notice>No screen grants authority by itself. Evidence and One Access are re-evaluated at runtime.</Notice></aside>
}

function ModuleSearch({ onClose, onNavigate }: { onClose: () => void; onNavigate: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const results = useMemo(() => moduleRegistry.filter(item => `${item.label} ${item.section} ${item.description}`.toLowerCase().includes(query.toLowerCase())), [query])
  return <Modal title="Find a module or destination" description="Search the complete module index without losing your current flow." onClose={onClose}><label className="global-search"><Search size={18} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search screens, capabilities, or evidence…" /></label><div className="module-search-results">{results.map(item => <button key={item.id} onClick={() => onNavigate(item.id)}><span>{flowMeta[item.flow].title}</span><div><strong>{item.label}</strong><small>{item.section} · {item.description}</small></div><ArrowRight size={14} /></button>)}{!results.length && <div className="inline-empty">No authorized modules match “{query}”.</div>}</div></Modal>
}

export function ModuleIndexPage() {
  const { navigate } = useFlow()
  const [query, setQuery] = useState('')
  const [section, setSection] = useState('All capabilities')
  const sections = ['All capabilities', ...new Set(moduleRegistry.map(item => item.section))]
  const filtered = moduleRegistry.filter(item => (section === 'All capabilities' || item.section === section) && `${item.label} ${item.description}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="flow-page"><header className="flow-page-header"><div><span>Complete destination registry</span><h1>Module Index</h1><p>Every module remains reachable, but the primary shell keeps the correct workflow visible.</p></div></header><div className="index-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Filter all modules" /><select value={section} onChange={event => setSection(event.target.value)} aria-label="Capability area">{sections.map(item => <option key={item}>{item}</option>)}</select></div><div className="module-index-grid">{filtered.map(item => { const Icon = flowMeta[item.flow].icon; return <button key={item.id} onClick={() => navigate(item.id)}><div><Icon size={17} /><span>{flowMeta[item.flow].title}</span></div><h2>{item.label}</h2><p>{item.description}</p><small>{item.section}</small><ArrowRight size={14} /></button> })}</div>{!filtered.length && <div className="inline-empty">No modules match these filters.</div>}</div>
}
