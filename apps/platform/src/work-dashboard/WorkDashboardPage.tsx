import { useMemo, useState, type ReactNode } from 'react'
import { ArrowUpRight, Download } from 'lucide-react'
import { Button, DataTable, DefinitionList, Metric, Notice, PageHeader, Panel, Pill, SearchField, Tabs } from '../flow/ui'
import {
  artifacts,
  commercialTargets,
  deliveryLoop,
  financialTargets,
  gates,
  kpiRegister,
  launchPhases,
  localConsolidationCommit,
  operatingCadence,
  organizationActions,
  organizationGoals,
  quarterlyOperatingPlan,
  quarters,
  repositoryBlob,
  repositoryCommit,
  repositoryTree,
  scenarios,
  sourceGroups,
  statusLabels,
  workstreams,
  type WorkStatus,
} from './data'

const tabs = ['Overview', 'Goals & KPI', 'Workstreams', 'Deliverables', 'Launch gates', 'Roadmap', 'Commercial', 'Source map']
const dashboardTabs: Record<string, string> = {
  '/dashboard/goals': 'Goals & KPI',
  '/dashboard/workstreams': 'Workstreams',
  '/dashboard/deliverables': 'Deliverables',
  '/dashboard/gates': 'Launch gates',
  '/dashboard/roadmap': 'Roadmap',
  '/dashboard/commercial': 'Commercial',
  '/dashboard/source': 'Source map',
  '/dashboard': 'Overview',
  '/services': 'Workstreams',
  '/': 'Source map',
}

function Status({ status }: { status: WorkStatus }) {
  return <Pill>{statusLabels[status]}</Pill>
}

function DashboardLink({ href, external, download, children, onNavigate }: { href: string; external?: boolean; download?: boolean; children: ReactNode; onNavigate: (tab: string) => void }) {
  if (external || download || href.startsWith('./artifacts/') || /^https?:\/\//.test(href)) {
    const resolved = href.startsWith('./artifacts/') ? href.replace('./artifacts/', '/artifacts/') : href
    return <a className="f-text-link" href={resolved} download={download || undefined} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}>{children}{download ? <Download size={13} /> : <ArrowUpRight size={13} />}</a>
  }
  const tab = dashboardTabs[href] ?? 'Overview'
  return <button type="button" className="f-text-link" onClick={() => onNavigate(tab)}>{children}<ArrowUpRight size={13} /></button>
}

function sourceItemHref(path: string) {
  return `${/\.[^/]+$/.test(path) ? repositoryBlob : repositoryTree}/${path}`
}

export function WorkDashboardPage() {
  const [active, setActive] = useState('Overview')
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLowerCase()
  const matches = (...values: unknown[]) => !normalized || values.join(' ').toLowerCase().includes(normalized)
  const navigate = (tab: string) => { setActive(tab); setQuery('') }
  const pendingGates = useMemo(() => gates.filter(gate => gate.status !== 'verified'), [])
  const verifiedGates = gates.length - pendingGates.length

  return <div className="flow-page">
    <PageHeader eyebrow="Workspace · Consolidated business and delivery context" title="Work Dashboard" description="Organization goals, KPIs, delivery workstreams, commercial plans, source evidence, and publication state in one operational view." actions={<Button onClick={() => navigate('Deliverables')}>Open deliverables<ArrowUpRight size={14} /></Button>} />
    <Notice>Remote source links use the observed baseline {repositoryCommit.slice(0, 7)}. Local consolidation {localConsolidationCommit.slice(0, 7)} is verified locally; remote publication is still pending and is not implied by this dashboard.</Notice>
    <Tabs items={tabs} active={active} onChange={navigate} />
    <SearchField value={query} onChange={setQuery} placeholder={`Filter ${active.toLowerCase()}…`} />

    {active === 'Overview' && <>
      <div className="metric-grid">
        <Metric label="Organization goals" value={String(organizationGoals.length)} note={`${kpiRegister.length} KPI definitions`} source="Shared business data" />
        <Metric label="Workstreams" value={String(workstreams.length)} note={`${artifacts.length} linked deliverables`} source="Delivery register" />
        <Metric label="Launch gates" value={`${verifiedGates}/${gates.length}`} note={`${pendingGates.length} requiring evidence or decision`} source="Acceptance register" />
        <Metric label="Local consolidation" value={localConsolidationCommit.slice(0, 7)} note="Remote publication pending" source="Verified local commit" />
      </div>
      <div className="two-column-grid">
        <Panel title="Delivery loop" meta="One continuous evidence path" state="declared">
          <DataTable headers={['Stage', 'Operational meaning']} rows={deliveryLoop.map(item => [item.label, item.detail])} />
        </Panel>
        <Panel title="Open launch gates" meta={`${pendingGates.length} unresolved`} state="required">
          <DataTable headers={['Gate', 'Owner', 'Next evidence']} rows={pendingGates.filter(gate => matches(gate.title, gate.owner, gate.requirement, gate.next)).map(gate => [gate.title, gate.owner, gate.next])} />
        </Panel>
      </div>
      <Panel title="Workstream register" meta="Current delivery ownership" state="declared">
        <DataTable headers={['Workstream', 'Owner', 'Status', 'Next action']} rows={workstreams.filter(item => matches(item.title, item.owner, item.summary, item.next)).map(item => [item.title, item.owner, <Status status={item.status} />, item.next])} />
      </Panel>
    </>}

    {active === 'Goals & KPI' && <>
      <Panel title="Organization goals" meta={`${organizationGoals.length} objectives`} state="declared">
        <DataTable headers={['Goal', 'Owner', 'Status', 'Key results']} rows={organizationGoals.filter(goal => matches(goal.title, goal.owner, goal.intent, goal.keyResults)).map(goal => [`${goal.number} · ${goal.title}`, goal.owner, <Status status={goal.status} />, goal.keyResults.join(' · ')])} />
      </Panel>
      <Panel title="KPI register" meta={`${kpiRegister.length} reusable definitions`} state="declared">
        <DataTable headers={['Metric', 'Category', 'Target', 'Owner', 'Cadence', 'Source']} rows={kpiRegister.filter(kpi => matches(kpi.metric, kpi.category, kpi.definition, kpi.owner, kpi.source)).map(kpi => [kpi.metric, kpi.category, kpi.target, kpi.owner, kpi.cadence, kpi.source])} />
      </Panel>
    </>}

    {active === 'Workstreams' && <Panel title="Delivery workstreams" meta={`${workstreams.length} workstreams`} state="declared">
      <DataTable headers={['Workstream', 'Owner', 'Status', 'Evidence', 'Next', 'Link']} rows={workstreams.filter(item => matches(item.title, item.owner, item.summary, item.evidence, item.next)).map(item => [item.title, item.owner, <Status status={item.status} />, item.evidence, item.next, <DashboardLink href={item.href} onNavigate={navigate}>{item.linkLabel}</DashboardLink>])} />
    </Panel>}

    {active === 'Deliverables' && <Panel title="Artifacts and working surfaces" meta={`${artifacts.length} linked items`} state="declared">
      <DataTable headers={['Deliverable', 'Area', 'Type', 'Status', 'Evidence', 'Action']} rows={artifacts.filter(item => matches(item.title, item.area, item.type, item.description, item.meta)).map(item => [item.title, item.area, item.type, <Status status={item.status} />, item.meta, <DashboardLink href={item.href} external={item.external} download={item.download} onNavigate={navigate}>{item.action}</DashboardLink>])} />
    </Panel>}

    {active === 'Launch gates' && <Panel title="Acceptance and launch gates" meta={`${verifiedGates}/${gates.length} verified`} state="required">
      <DataTable headers={['Gate', 'Owner', 'Due', 'Status', 'Requirement', 'Next evidence', 'Link']} rows={gates.filter(gate => matches(gate.title, gate.owner, gate.requirement, gate.evidence, gate.next)).map(gate => [gate.title, gate.owner, gate.due, <Status status={gate.status} />, gate.requirement, gate.next, <DashboardLink href={gate.href} onNavigate={navigate}>Open</DashboardLink>])} />
    </Panel>}

    {active === 'Roadmap' && <>
      <div className="two-column-grid">
        <Panel title="Launch phases" state="declared"><DataTable headers={['Weeks', 'Phase', 'Status', 'Output']} rows={launchPhases.map(phase => [phase.weeks, phase.title, <Status status={phase.status} />, phase.output])} /></Panel>
        <Panel title="Quarterly operating plan" state="declared"><DataTable headers={['Quarter', 'Meetings', 'Qualified', 'Evaluations', 'New Organization', 'ARR']} rows={quarterlyOperatingPlan.map(item => [item.quarter, item.meetings, item.qualified, item.evaluations, item.newOrganization, item.arr])} /></Panel>
      </div>
      <Panel title="Organization actions" state="declared"><DataTable headers={['Phase', 'Action', 'Owner', 'Status', 'Evidence']} rows={organizationActions.map(item => [item.phase, item.title, item.owner, <Status status={item.status} />, item.evidence])} /></Panel>
      <div className="two-column-grid">
        <Panel title="Operating cadence" state="declared"><DefinitionList items={operatingCadence.map(item => [item.cadence, `${item.forum} · ${item.decision}`])} /></Panel>
        <Panel title="Quarters" state="declared"><DataTable headers={['Quarter', 'Focus', 'Pro', 'Team', 'Organization', 'ARR']} rows={quarters.map(item => [item.quarter, item.focus, item.pro, item.team, item.organization, item.arr])} /></Panel>
      </div>
    </>}

    {active === 'Commercial' && <>
      <Panel title="Commercial targets" state="declared"><DataTable headers={['Measure', 'Target', 'Note']} rows={commercialTargets.map(item => [item.label, item.value, item.note])} /></Panel>
      <div className="two-column-grid">
        <Panel title="Financial targets" state="declared"><DataTable headers={['Measure', 'Target', 'Note']} rows={financialTargets.map(item => [item.label, item.value, item.note])} /></Panel>
        <Panel title="Scenarios" state="declared"><DataTable headers={['Year', 'Conservative', 'Base', 'Upside']} rows={scenarios.map(item => [item.year, item.conservative, item.base, item.upside])} /></Panel>
      </div>
    </>}

    {active === 'Source map' && <>
      <Notice title="Source and publication remain separate">The remote baseline is linked for inspection. The local consolidation is named by commit only because no remote publication is claimed.</Notice>
      {sourceGroups.map(group => <Panel key={group.id} title={group.title} meta={`${group.items.length} source entries`} state="declared">
        <DataTable headers={['Source', 'Note', 'Link']} rows={group.items.filter(item => matches(item.name, item.note, item.path)).map(item => [item.name, item.note, <DashboardLink href={sourceItemHref(item.path)} external onNavigate={navigate}>Open source</DashboardLink>])} />
      </Panel>)}
    </>}
  </div>
}
