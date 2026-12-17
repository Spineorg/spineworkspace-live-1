import { useEffect, useMemo, useState, type ReactNode } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  ArrowLeft, ArrowRight, Bell, ChevronDown, ChevronLeft, ChevronRight,
  Command, Home, Inbox, Layers3, Menu, PanelLeftClose, PanelLeftOpen,
  Play, Rocket, Search, Settings2, X,
} from 'lucide-react'
import { flowMeta, flowSteps, getFlow, getModule, journey, moduleRegistry, nextInJourney } from './data'
import { useFlow } from './context'
import { SessionAvatar } from '../providers/auth'
import { Button, DefinitionList, Mark, Modal, Notice, Pill, SearchField } from './ui'

export function FlowShell({ children }: { children: ReactNode }) {
  const { routeId, navigate, scope, connectionRead, connectionEvidence, gatewayObservation } = useFlow()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(() => window.innerWidth >= 1320)
  const flow = getFlow(routeId)
  const module = getModule(routeId)
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [])
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 901px)')
    const onResize = () => { if (desktop.matches) setMobileOpen(false) }
    desktop.addEventListener('change', onResize)
    return () => desktop.removeEventListener('change', onResize)
  }, [])
  const go = (id: string) => { navigate(id); setMobileOpen(false); setSearchOpen(false); setInboxOpen(false) }
  const scopeState = connectionRead.state === 'ready' ? 'Scope not reported' : `Scope: ${connectionRead.state}`
  const product = ['workbench', 'customer-zero', 'work-dashboard'].includes(routeId) ? 'Workspace' : routeId === 'twin' ? 'Twin' : 'Platform'

  return <div className={`flow-app ${collapsed ? 'flow-collapsed' : ''}`}>
    <a className="skip-link" href="#flow-main" onClick={event => {
      event.preventDefault()
      document.getElementById('flow-main')?.focus()
    }}>Skip to main content</a>
    <header className="flow-topbar">
      <button className="mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={mobileOpen}><Menu size={18} /></button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="product-switcher" aria-label={`Switch product, current: ${product}`}>
          <Mark compact /><span>{product}</span><ChevronDown size={14} />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="product-menu" align="start" sideOffset={8}>
            <DropdownMenu.Item onSelect={() => go('overview')}>Spine Platform</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => go('workbench')}>Spine Workspace</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => go('twin')}>Twin Home</DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => go('admin-overview')}>Admin Console</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <div className="header-scope" aria-label="Active scope">
        {scope ? <><span><small>Organization</small><strong>{scope.tenantId}</strong></span><span><small>Workspace</small><strong>{scope.workspaceId}</strong></span></> : <span role="status">{scopeState}</span>}
        <span><small>Environment</small><strong>{connectionEvidence === 'development_sample' ? 'Development preview' : 'Not reported'}</strong></span>
      </div>
      <div className="topbar-actions">
        <button className="topbar-search" onClick={() => setSearchOpen(true)} aria-label="Search modules" aria-keyshortcuts="Meta+K Control+K"><Search size={15} /><span>Search modules</span><kbd>⌘ K</kbd></button>
        <button className="topbar-icon" onClick={() => setInboxOpen(true)} aria-label="Open unified inbox"><Inbox size={17} /></button>
        <SessionAvatar fallback={<button className="topbar-avatar" onClick={() => go('login')} aria-label="Account and sign-in">?</button>} />
      </div>
    </header>
    <div className="flow-workspace">
      <aside className="flow-sidebar">
        <button className="sidebar-collapse" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}>{collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}</button>
        <SidebarLinks routeId={routeId} collapsed={collapsed} onNavigate={go} />
      </aside>
      <main id="flow-main" className="flow-main" tabIndex={-1}>
        <nav className="flow-breadcrumbs" aria-label="Breadcrumb">
          <button onClick={() => go('overview')}>Platform</button><ChevronRight size={13} aria-hidden="true" />
          <span aria-current="page">{routeId === 'module-index' ? 'Module Index' : module.label}</span>
          <span className="breadcrumb-scope">{scope ? `${scope.tenantId} / ${scope.workspaceId} · ${connectionEvidence === 'development_sample' ? 'Development preview' : 'Environment not reported'}` : scopeState}</span>
        </nav>
        <FlowRibbon routeId={routeId} />
        <div className="route-frame" key={routeId}>{children}</div>
        <FlowFooter routeId={routeId} />
      </main>
      {railOpen && <ContextRail moduleId={module.id} onClose={() => setRailOpen(false)} />}
      {!railOpen && <button className="rail-open" onClick={() => setRailOpen(true)} aria-label="Open flow context"><ChevronLeft size={15} /></button>}
    </div>
    <footer className="flow-statusbar">
      <span>GATEWAY · {gatewayObservation?.state === 'observed' ? 'OBSERVED' : 'NOT OBSERVED'}</span>
      <span>FLOW · {flowMeta[flow].title.toUpperCase()}</span>
      {connectionEvidence === 'development_sample' && <span>DEVELOPMENT PREVIEW</span>}
      <span className="status-contract">CONTRACT · 2026-11-28.PLATFORM-RUNTIME.V1</span>
    </footer>
    <nav className="mobile-actionbar" aria-label="Mobile actions"><button onClick={() => go('overview')}><Home size={17} /><span>Home</span></button><button onClick={() => setSearchOpen(true)}><Search size={17} /><span>Search</span></button><button onClick={() => go('connectors')}><Play size={17} /><span>Connect</span></button><button onClick={() => go('twin')}><Command size={17} /><span>Twin</span></button><button onClick={() => go('approvals')}><Bell size={17} /><span>Approvals</span></button></nav>
    {mobileOpen && <Modal title="Navigation" onClose={() => setMobileOpen(false)} drawer="left"><SidebarLinks routeId={routeId} collapsed={false} onNavigate={go} /></Modal>}
    {searchOpen && <ModuleSearch onClose={() => setSearchOpen(false)} onNavigate={go} />}
    {inboxOpen && <Modal title="Unified Inbox" description="Approvals, incidents, and system events within your authorized workspace." onClose={() => setInboxOpen(false)} drawer><div className="inbox-list"><button onClick={() => go('approvals')}><span>Approval</span><strong>Suspend stale HubSpot webhook binding</strong><p>Frozen plan awaiting your decision.</p><small>Sample · planHash 8f3a…91c2</small></button><button onClick={() => go('observability')}><span>System</span><strong>Observation source requires attention</strong><p>Worker telemetry remains unobserved. Gateway catalog can be observed independently.</p><small>System · preview</small></button></div></Modal>}
  </div>
}

function SidebarLinks({ routeId, collapsed, onNavigate }: { routeId: string; collapsed: boolean; onNavigate: (id: string) => void }) {
  const groups = ['home', 'connect', 'context', 'govern', 'operate', 'develop'] as const
  return <div className="sidebar-inner">
    <button className="onboarding-entry" onClick={() => onNavigate('onboarding')} aria-label="Start onboarding"><Rocket size={16} /><span><strong>Start onboarding</strong><small>Scope → Profile → Plan</small></span><ArrowRight size={14} /></button>
    <nav className="flow-nav" aria-label="Guided workflows">
      {groups.map(group => <FlowNavGroup key={group} flow={group} routeId={routeId} collapsed={collapsed} onNavigate={onNavigate} />)}
    </nav>
    <div className="sidebar-bottom">
      <button className={routeId === 'module-index' ? 'active' : ''} aria-current={routeId === 'module-index' ? 'page' : undefined} aria-label="Module Index" onClick={() => onNavigate('module-index')}><Layers3 size={16} /><span>Module Index</span><small>{moduleRegistry.length}</small></button>
      <button aria-label="Settings and help" onClick={() => onNavigate('settings')}><Settings2 size={16} /><span>Settings & Help</span></button>
    </div>
  </div>
}

function FlowNavGroup({ flow, routeId, collapsed, onNavigate }: { flow: keyof typeof flowMeta; routeId: string; collapsed: boolean; onNavigate: (id: string) => void }) {
  const meta = flowMeta[flow]
  const Icon = meta.icon
  const steps = flow === 'home' ? ['overview', 'readiness'] : flowSteps(flow)
  return <section className="flow-nav-group"><span className="flow-nav-title"><Icon size={15} /><span>{meta.title}</span></span>{!collapsed && <small>{meta.subtitle}</small>}<div>{steps.map((id, index) => {
    const item = getModule(id)
    const current = routeId === id
    return <button key={id} className={current ? 'active' : ''} aria-current={current ? 'page' : undefined} aria-label={item.label} onClick={() => onNavigate(id)} title={collapsed ? item.label : undefined}>
      <span className="flow-step-index" aria-hidden="true">{index + 1}</span><span>{item.label}</span>{current && <ChevronRight size={12} />}
    </button>
  })}</div></section>
}

function FlowRibbon({ routeId }: { routeId: string }) {
  const { navigate } = useFlow()
  const flow = getFlow(routeId)
  if (flow === 'home' || flow === 'modules' || routeId === 'module-index') return null
  const steps = flowSteps(flow)
  return <div className="flow-ribbon"><div><span>{flowMeta[flow].title}</span><small>{flowMeta[flow].subtitle}</small></div><nav aria-label="Current workflow">{steps.map((id, index) => {
    const current = id === routeId
    return <button key={id} className={current ? 'active' : ''} aria-current={current ? 'step' : undefined} onClick={() => navigate(id)}><span aria-hidden="true">{index + 1}</span><p>{getModule(id).label}</p>{index < steps.length - 1 && <i />}</button>
  })}</nav></div>
}

function FlowFooter({ routeId }: { routeId: string }) {
  const { navigate } = useFlow()
  if (!journey.includes(routeId)) return null
  const previous = nextInJourney(routeId, -1)
  const next = nextInJourney(routeId)
  const index = journey.indexOf(routeId)
  return <footer className="flow-footer"><Button disabled={index === 0} onClick={() => navigate(previous)}><ArrowLeft size={14} />Back: {getModule(previous).label}</Button><div><span>Step {index + 1} of {journey.length}</span><small>{index === journey.length - 1 ? 'Last screen in this guide' : `Next: ${getModule(next).label}`}</small></div><Button disabled={index === journey.length - 1} onClick={() => navigate(next)}>{getModule(next).label}<ArrowRight size={14} /></Button></footer>
}

function ContextRail({ moduleId, onClose }: { moduleId: string; onClose: () => void }) {
  const { scope, connectionRead, connectionEvidence, connections, selectedConnectionId } = useFlow()
  const module = getModule(moduleId)
  const selected = connections.find(connection => connection.id === selectedConnectionId)
  return <aside className="context-rail">
    <header><span>Flow context</span><button onClick={onClose} aria-label="Close context rail"><X size={14} /></button></header>
    <section><h2>Current screen</h2><strong>{module.label}</strong><p>{module.description}</p><Pill>{module.flow}</Pill></section>
    <section><h2>Binding registry scope</h2>
      {scope ? <DefinitionList items={[
        ['Organization', scope.tenantId], ['Workspace', scope.workspaceId],
        ['Environment', connectionEvidence === 'development_sample' ? 'Development preview' : 'Not reported'],
      ]} /> : <p>{connectionRead.state === 'ready' ? 'Scope not reported' : connectionRead.state}</p>}
      {connectionRead.state === 'ready' && <p>Retrieved <time dateTime={connectionRead.fetchedAt}>{new Date(connectionRead.fetchedAt).toLocaleString()}</time></p>}
    </section>
    <section><h2>Selected connection</h2><p>{selected?.name ?? 'No connection selected'}</p>{selected && <code>{selected.id}</code>}</section>
    <Notice>Each service checks the current authorization before returning data or accepting actions.</Notice>
  </aside>
}

function ModuleSearch({ onClose, onNavigate }: { onClose: () => void; onNavigate: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const results = useMemo(() => moduleRegistry.filter(item => `${item.label} ${item.section} ${item.description}`.toLowerCase().includes(query.toLowerCase())), [query])
  return <Modal title="Find a module or destination" description="Search the complete module index without losing your current flow." onClose={onClose}><label className="global-search"><Search size={18} /><input autoFocus aria-label="Search screens, capabilities, or evidence" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search screens, capabilities, or evidence…" /></label><div className="module-search-results">{results.map(item => <button key={item.id} onClick={() => onNavigate(item.id)}><span>{flowMeta[item.flow].title}</span><div><strong>{item.label}</strong><small>{item.section} · {item.description}</small></div><ArrowRight size={14} /></button>)}{!results.length && <div className="inline-empty">No modules match “{query}”.</div>}</div></Modal>
}

export function ModuleIndexPage() {
  const { navigate } = useFlow()
  const [query, setQuery] = useState('')
  const [section, setSection] = useState('All capabilities')
  const sections = ['All capabilities', ...new Set(moduleRegistry.map(item => item.section))]
  const filtered = moduleRegistry.filter(item => (section === 'All capabilities' || item.section === section) && `${item.label} ${item.description}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="flow-page"><header className="flow-page-header"><div><span>Complete destination registry</span><h1>Module Index</h1><p>Every module remains reachable, but the primary shell keeps the correct workflow visible.</p></div></header><div className="index-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Filter all modules" /><select value={section} onChange={event => setSection(event.target.value)} aria-label="Capability area">{sections.map(item => <option key={item}>{item}</option>)}</select></div><div className="module-index-grid">{filtered.map(item => { const Icon = flowMeta[item.flow].icon; return <button key={item.id} onClick={() => navigate(item.id)}><div><Icon size={17} /><span>{flowMeta[item.flow].title}</span></div><h2>{item.label}</h2><p>{item.description}</p><small>{item.section}</small><ArrowRight size={14} /></button> })}</div>{!filtered.length && <div className="inline-empty">No modules match these filters.</div>}</div>
}
