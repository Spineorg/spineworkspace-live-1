import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router'
import { ArrowRight, ArrowUpRight, BookOpen, Check, CheckCircle2, ChevronRight, CircleAlert, Command, Download, FileText, FolderGit2, GitBranch, Grid2X2, Layers3, LayoutDashboard, Library, List, ListChecks, Map, Package, Rocket, Search, ShieldCheck, Target, Workflow, X } from 'lucide-react'
import { artifacts, commercialTargets, deliveryLoop, financialTargets, gates, kpiRegister, launchPhases, localConsolidationCommit, operatingCadence, organizationActions, organizationGoals, quarterlyOperatingPlan, quarters, repositoryBlob, repositoryCommit, repositoryTree, repositoryUrl, scenarios, sourceGroups, statusLabels, workstreams, type Artifact, type WorkStatus } from '../data/dashboard'

type LinkValue = { href: string; external?: boolean; download?: boolean }

function SmartLink({ value, className = '', children, onClick, ariaLabel }: { value: LinkValue; className?: string; children: ReactNode; onClick?: () => void; ariaLabel?: string }) {
  const isInternal = value.href.startsWith('/') && !value.external && !value.download
  if (isInternal) return <Link className={className} to={value.href} onClick={onClick} aria-label={ariaLabel}>{children}</Link>
  return <a className={className} href={value.href} onClick={onClick} download={value.download || undefined} target={value.external ? '_blank' : undefined} rel={value.external ? 'noreferrer' : undefined} aria-label={ariaLabel}>{children}</a>
}

function StatusPill({ status }: { status: WorkStatus }) {
  return <span className={`work-status work-status-${status}`}><span className="work-status-dot" aria-hidden="true" />{statusLabels[status]}</span>
}

function SectionHeading({ eyebrow, title, copy, action }: { eyebrow: string; title: string; copy: string; action?: ReactNode }) {
  return <header className="work-page-heading"><div><p className="work-eyebrow">{eyebrow}</p><h1>{title}</h1><p className="work-page-copy">{copy}</p></div>{action}</header>
}

function PanelHeading({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return <div className="work-panel-heading"><h2>{title}</h2>{meta && <span>{meta}</span>}{action}</div>
}

type SearchEntry = LinkValue & { id: string; title: string; section: string; description: string }
const sourceItemHref = (path: string) => `${/\.[^/]+$/.test(path) ? repositoryBlob : repositoryTree}/${path}`

const searchEntries: SearchEntry[] = [
  ...organizationGoals.map((item) => ({ id: `goal-${item.id}`, title: `${item.number} · ${item.title}`, section: `Organization goal · ${item.owner}`, description: `${item.intent} ${item.keyResults.join(' ')}`, href: '/dashboard/goals' })),
  ...kpiRegister.map((item) => ({ id: `kpi-${item.id}`, title: item.metric, section: `KPI · ${item.category}`, description: `${item.definition} Target: ${item.target}`, href: '/dashboard/goals' })),
  ...artifacts.map((item) => ({ id: `artifact-${item.id}`, title: item.title, section: `Deliverable · ${item.type}`, description: item.description, href: item.href, external: item.external, download: item.download })),
  ...workstreams.map((item) => ({ id: `workstream-${item.id}`, title: item.title, section: 'Workstream', description: item.summary, href: '/dashboard/workstreams' })),
  ...gates.map((item) => ({ id: `gate-${item.id}`, title: item.title, section: `Launch gate · ${item.owner}`, description: item.requirement, href: '/dashboard/gates' })),
  ...sourceGroups.flatMap((group) => group.items.map((item) => ({ id: `source-${group.id}-${item.name}`, title: item.name, section: `Source · ${group.title}`, description: item.note, href: sourceItemHref(item.path), external: true }))),
]

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  const closeSearch = () => { setQuery(''); onClose() }
  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return searchEntries.slice(0, 7)
    return searchEntries.filter((item) => `${item.title} ${item.section} ${item.description}`.toLowerCase().includes(normalized)).slice(0, 20)
  }, [query])
  return (
    <dialog ref={ref} className="work-search-dialog" aria-labelledby="work-search-title" onClose={closeSearch} onCancel={closeSearch} onClick={(event) => { if (event.target === event.currentTarget) closeSearch() }}>
      <div className="work-search-shell">
        <div className="work-search-topline"><div><p className="work-eyebrow">Project index</p><h2 id="work-search-title">Find any project item</h2></div><button type="button" className="work-icon-button" onClick={closeSearch} aria-label="Close project search"><X size={19} aria-hidden="true" /></button></div>
        <label className="work-search-input"><Search size={20} aria-hidden="true" /><span className="work-sr-only">Search project items</span><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search plans, gates, apps, services, skills…" /><kbd>ESC</kbd></label>
        <p className="work-search-count" aria-live="polite">{query ? `${results.length} matching project items` : 'Quick access across the workspace'}</p>
        <div className="work-search-results">
          {results.length === 0 ? <div className="work-empty-state"><Search size={24} aria-hidden="true" /><h3>No matching project item</h3><p>Try “pricing”, “release”, “agent”, “Workbench”, or “deployment”.</p></div> : results.map((item) => (
            <SmartLink key={item.id} value={item} className="work-search-result" onClick={closeSearch}><span><span className="work-search-section">{item.section}</span><strong>{item.title}</strong><span className="work-search-description">{item.description}</span></span>{item.download ? <Download size={18} aria-hidden="true" /> : item.external ? <ArrowUpRight size={18} aria-hidden="true" /> : <ArrowRight size={18} aria-hidden="true" />}</SmartLink>
          ))}
        </div>
      </div>
    </dialog>
  )
}

const dashboardNavigation = [
  { label: 'Overview', to: '/dashboard', icon: LayoutDashboard, end: true },
  { label: 'Goals & KPI', to: '/dashboard/goals', icon: ListChecks },
  { label: 'Workstreams', to: '/dashboard/workstreams', icon: Workflow },
  { label: 'Deliverables', to: '/dashboard/deliverables', icon: Library },
  { label: 'Launch gates', to: '/dashboard/gates', icon: ShieldCheck },
  { label: 'Roadmap', to: '/dashboard/roadmap', icon: Rocket },
  { label: 'Commercial', to: '/dashboard/commercial', icon: Target },
  { label: 'Source map', to: '/dashboard/source', icon: Map },
]

function downloadCsv(filename: string, rows: string[][]) {
  const escape = (value: string) => `"${value.replaceAll('"', '""')}"`
  const csv = rows.map((row) => row.map(escape).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function exportGates() {
  downloadCsv('SpineWorkspace Launch Gate Register.csv', [
    ['Gate', 'Status', 'Owner', 'Due', 'Requirement', 'Current evidence', 'Next action', 'Source'],
    ...gates.map((gate) => [gate.title, statusLabels[gate.status], gate.owner, gate.due, gate.requirement, gate.evidence, gate.next, gate.href]),
  ])
}

function exportKpiRegister() {
  downloadCsv('SpineWorkspace Organization KPI Register.csv', [
    ['Category', 'KPI', 'Definition', '2027 target / guardrail', 'Owner', 'Cadence', 'Required source', 'Next action'],
    ...kpiRegister.map((item) => [item.category, item.metric, item.definition, item.target, item.owner, item.cadence, item.source, item.action]),
  ])
}

function OverviewPage() {
  return <>
    <SectionHeading eyebrow="Spine Platform · Work dashboard" title="One operating picture. Every project item linked." copy="A repository-backed delivery view connecting product, engineering, commercial strategy, launch evidence, and reusable artifacts. Source review: 12 December 2026." action={<SmartLink value={{ href: '/dashboard/gates' }} className="work-primary-action">Review launch gates <ArrowRight size={17} aria-hidden="true" /></SmartLink>} />
    <div className="work-attention-line" role="status"><CircleAlert size={18} aria-hidden="true" /><span><strong>{gates.filter(gate => gate.status !== 'verified').length} launch gates are open.</strong> Decisions, local verification, and production evidence remain distinct.</span><Link to="/dashboard/gates">Open register <ArrowRight size={15} aria-hidden="true" /></Link></div>
    <section className="work-metric-strip" aria-label="Committed architecture snapshot">
      <Link to="/dashboard/source"><strong>3</strong><span>Applications</span><small>Independent shells</small></Link>
      <Link to="/dashboard/source"><strong>9</strong><span>Microservices</span><small>Registered boundaries</small></Link>
      <Link to="/dashboard/source"><strong>13</strong><span>Skills</span><small>Repo-local library</small></Link>
      <Link to="/dashboard/workstreams"><strong>12</strong><span>Agents</span><small>Current local registry</small></Link>
      <Link to="/dashboard/goals"><strong>$423.9k</strong><span>2027 exit ARR</span><small>Planning target · open goals</small></Link>
    </section>
    <div className="work-overview-grid">
      <div className="work-primary-column">
        <section className="work-panel work-loop-panel"><PanelHeading title="Canonical delivery loop" meta="One context · multiple consumers" /><p className="work-panel-intro">Existing systems remain authoritative. The Platform connects context and KPI contracts; Workbench and customer surfaces consume the same governed services.</p><div className="work-loop" aria-label="Connect, context, work, govern, verify">{deliveryLoop.map((step, index) => <div className="work-loop-item" key={step.id}><SmartLink value={{ href: step.href }}><span className="work-loop-number">0{index + 1}</span><strong>{step.label}</strong><small>{step.detail}</small></SmartLink>{index < deliveryLoop.length - 1 && <ChevronRight className="work-loop-arrow" size={17} aria-hidden="true" />}</div>)}</div><div className="work-loop-footer"><span><CheckCircle2 size={15} aria-hidden="true" /> Human authority remains explicit</span><span><CheckCircle2 size={15} aria-hidden="true" /> API success is not a verified outcome</span></div></section>
        <section className="work-panel"><PanelHeading title="Active workstreams" meta={`${workstreams.length} connected workstreams`} action={<Link className="work-panel-action" to="/dashboard/workstreams">View all <ArrowRight size={14} aria-hidden="true" /></Link>} /><div className="work-stream-list">{workstreams.slice(0, 5).map((item) => <article className="work-stream-row" key={item.id}><span className="work-stream-number">{item.number}</span><div><h3>{item.title}</h3><p>{item.next}</p></div><StatusPill status={item.status} /></article>)}</div></section>
        <section className="work-panel"><PanelHeading title="Priority deliverables" meta="Real files and source destinations" action={<Link className="work-panel-action" to="/dashboard/deliverables">Open library <ArrowRight size={14} aria-hidden="true" /></Link>} /><div className="work-deliverable-list">{artifacts.slice(0, 4).map((item) => <SmartLink key={item.id} value={item} className="work-deliverable-row"><FileText size={19} aria-hidden="true" /><span><strong>{item.title}</strong><small>{item.type} · {item.meta}</small></span>{item.download ? <Download size={17} aria-hidden="true" /> : <ArrowUpRight size={17} aria-hidden="true" />}</SmartLink>)}</div></section>
      </div>
      <aside className="work-decision-rail" aria-label="Decisions and repository snapshot">
        <section className="work-rail-section"><PanelHeading title="Next decisions" meta="Ordered by operating dependency" /><div className="work-decision-list">{gates.slice(0, 5).map((gate, index) => <Link to="/dashboard/gates" key={gate.id} className="work-decision-item"><span className="work-decision-index">{String(index + 1).padStart(2, '0')}</span><span><strong>{gate.title}</strong><small>{gate.owner} · {gate.due}</small></span><ChevronRight size={16} aria-hidden="true" /></Link>)}</div></section>
        <section className="work-rail-section work-repository-snapshot"><PanelHeading title="Repository baseline" meta="Observed remote reference" /><GitBranch size={23} aria-hidden="true" /><strong className="work-commit">{repositoryCommit.slice(0, 7)}</strong><p>SpineInnovTech / spineworkspace-live-1</p><div className="work-repository-state"><span /> Local consolidation {localConsolidationCommit.slice(0, 7)} is verified; publication is pending.</div><a href={repositoryUrl} target="_blank" rel="noreferrer" className="work-secondary-action">Open GitHub <ArrowUpRight size={15} aria-hidden="true" /></a></section>
        <section className="work-rail-section"><PanelHeading title="Current commercial thesis" /><p>Integrate the applications customers already use. Define meaningful KPIs once. Deliver them through Workbench or the customer’s own frontend.</p><Link to="/services" className="work-text-action">Explore Platform Services <ArrowRight size={15} aria-hidden="true" /></Link></section>
      </aside>
    </div>
  </>
}

function GoalsPage() {
  const [exported, setExported] = useState(false)
  const onExport = () => { exportKpiRegister(); setExported(true); window.setTimeout(() => setExported(false), 1800) }
  return <>
    <SectionHeading eyebrow="Organization operating plan · 2027" title="Turn the target state into an operating system." copy="Five organization goals connect verified customer outcomes, repeatable services, trusted execution, commercial conversion, and financial discipline. Every target has an owner, formula, operating cadence, and next action." action={<button type="button" className="work-primary-action" onClick={onExport}>{exported ? <Check size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}{exported ? 'KPI register exported' : 'Export KPI register'}</button>} />
    <div className="work-attention-line" role="status"><CircleAlert size={18} aria-hidden="true" /><span><strong>Planning model, not current performance.</strong> Gross margin, CAC payback, NRR, activation, and time-to-value require measured baselines before they can be reported as achieved.</span><Link to="/dashboard/gates">Review gates <ArrowRight size={15} aria-hidden="true" /></Link></div>
    <section className="work-panel work-north-star"><PanelHeading title="North-star outcome" meta="Verified customer value · not login activity" /><div className="work-north-star-grid"><div><span className="work-eyebrow">Verified-active paid account</span><h2>A customer consumes a fresh KPI from an authorized existing application, with an approved KPI contract and independent provider readback.</h2><p>Account creation, connector installation, an API response, or an unattended sync does not qualify. Human consumption within the trailing 30 days is required.</p></div><div className="work-north-star-target"><span>Proposed Q4 target</span><strong>≥80%</strong><p>At least 149 of the 186 planned paying accounts. Establish the baseline during Customer Zero.</p></div></div></section>
    <section className="work-goals-section" aria-label="Organization goals"><PanelHeading title="Five organization goals" meta="Objectives + measurable key results" /><div className="work-goal-register">{organizationGoals.map((goal) => <article className="work-goal" key={goal.id}>
      <div className="work-goal-topline"><span>{goal.number}</span></div>
      <div className="work-goal-main"><h2>{goal.title}</h2><p>{goal.intent}</p><small>{goal.owner}</small></div>
      <div className="work-goal-results"><div className="work-goal-results-heading"><span>Key results</span><StatusPill status={goal.status} /></div><ul>{goal.keyResults.map((result) => <li key={result}><CheckCircle2 size={15} aria-hidden="true" /><span>{result}</span></li>)}</ul><SmartLink value={{ href: goal.href, external: goal.href.startsWith('http') }} className="work-text-action">{goal.linkLabel} <ArrowRight size={14} aria-hidden="true" /></SmartLink></div>
    </article>)}</div></section>
    <section className="work-panel work-financial-panel"><PanelHeading title="2027 financial target state" meta="Base plan · exit run-rate · USD" /><div className="work-financial-targets">{financialTargets.map((target) => <div key={target.label}><span>{target.label}</span><strong>{target.value}</strong><small>{target.note}</small></div>)}</div>
      <div className="work-pricing-warning"><CircleAlert size={18} aria-hidden="true" /><span>ARR is not recognized 2027 revenue. Organization ARR is the residual planning mix, equivalent to a $36,208 average annual agreement—not public list pricing. Finance must reconcile Q1–Q3 customer, expansion, discount, and service assumptions before budget release.</span><Link to="/dashboard/commercial">Open scenarios <ArrowRight size={14} aria-hidden="true" /></Link></div>
      <div className="work-table-wrap"><table className="work-table work-quarterly-plan-table"><thead><tr><th>Quarter</th><th>New meetings</th><th>New qualified</th><th>New evaluations</th><th>New Org</th><th>Exit User Pro</th><th>Exit Team</th><th>Exit Org</th><th>Exit ARR</th><th>Required actions</th></tr></thead><tbody>
        {quarterlyOperatingPlan.map((quarter) => <tr key={quarter.quarter}><td><strong>{quarter.quarter}</strong></td><td>{quarter.meetings}</td><td>{quarter.qualified}</td><td>{quarter.evaluations}</td><td>{quarter.newOrganization}</td><td>{quarter.pro}</td><td>{quarter.team}</td><td>{quarter.organization}</td><td className="work-mono">{quarter.arr}</td><td><ul className="work-table-actions">{quarter.actions.map((action) => <li key={action}>{action}</li>)}</ul></td></tr>)}
        <tr className="work-table-total"><td><strong>2027 total / exit</strong></td><td><strong>96</strong></td><td><strong>48</strong></td><td><strong>24</strong></td><td><strong>6</strong></td><td><strong>120</strong></td><td><strong>60</strong></td><td><strong>6</strong></td><td className="work-mono"><strong>$423,888</strong></td><td>Quarterly funnel values are proposed activity pacing; customer and ARR columns are period-end targets.</td></tr>
      </tbody></table></div>
    </section>
    <section className="work-panel work-kpi-panel"><PanelHeading title="KPI register" meta={`${kpiRegister.length} metrics · formulas, owners, sources, and actions`} /><p className="work-panel-intro">No KPI is considered measured until its required source and cohort rule exist. Export the register for operating reviews and financial close.</p><div className="work-table-wrap"><table className="work-table work-kpi-table"><thead><tr><th>Area</th><th>KPI and definition</th><th>2027 target / guardrail</th><th>Owner</th><th>Cadence</th><th>Required source</th><th>Next action</th></tr></thead><tbody>{kpiRegister.map((item) => <tr key={item.id}><td><span className="work-kpi-category">{item.category}</span></td><td><strong>{item.metric}</strong><small className="work-table-definition">{item.definition}</small></td><td><strong>{item.target}</strong></td><td>{item.owner}</td><td>{item.cadence}</td><td>{item.source}</td><td>{item.action}</td></tr>)}</tbody></table></div></section>
    <section className="work-panel work-action-plan-panel"><PanelHeading title="Activities required to reach the target state" meta="Six dependency-led moves · twelve-week launch cycle" /><div className="work-action-plan">{organizationActions.map((phase, index) => <article className="work-action-phase" key={phase.phase}>
      <div className="work-action-sequence"><span>A{String(index + 1).padStart(2, '0')}</span><strong>{phase.phase}</strong><StatusPill status={phase.status} /></div>
      <div className="work-action-body"><h2>{phase.title}</h2><p>{phase.owner}</p><ul>{phase.actions.map((action) => <li key={action}><CheckCircle2 size={15} aria-hidden="true" /><span>{action}</span></li>)}</ul><small><strong>Required evidence:</strong> {phase.evidence}</small></div>
    </article>)}</div></section>
    <section className="work-panel work-cadence-panel"><PanelHeading title="Management cadence" meta="Review → decide → assign → verify" /><div className="work-table-wrap"><table className="work-table work-cadence-table"><thead><tr><th>Cadence</th><th>Operating forum</th><th>Owner</th><th>Required input</th><th>Decision produced</th></tr></thead><tbody>{operatingCadence.map((item) => <tr key={item.forum}><td><strong>{item.cadence}</strong></td><td>{item.forum}</td><td>{item.owner}</td><td>{item.input}</td><td>{item.decision}</td></tr>)}</tbody></table></div><p className="work-table-note">Every review closes with an owner, due date, linked KPI, and evidence destination. A meeting or completed activity is not itself an achieved outcome.</p></section>
  </>
}

function WorkstreamsPage() {
  const [filter, setFilter] = useState<'all' | WorkStatus>('all')
  const filters: Array<{ value: 'all' | WorkStatus; label: string }> = [{ value: 'all', label: 'All' }, { value: 'decision', label: 'Decisions' }, { value: 'local', label: 'Local changes' }, { value: 'evidence', label: 'Evidence' }, { value: 'verified', label: 'Verified' }]
  const visible = filter === 'all' ? workstreams : workstreams.filter((item) => item.status === filter)
  return <>
    <SectionHeading eyebrow="Delivery system" title="Workstreams with an explicit next action." copy="Each stream links its operating purpose, latest evidence, unresolved dependency, and source or product destination. No progress percentage is inferred from activity." />
    <div className="work-filter-bar" role="group" aria-label="Filter workstreams">{filters.map((item) => <button key={item.value} type="button" className={filter === item.value ? 'is-active' : ''} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}<span>{item.value === 'all' ? workstreams.length : workstreams.filter((stream) => stream.status === item.value).length}</span></button>)}</div>
    <div className="work-workstream-register">{visible.map((item) => <article className="work-workstream" key={item.id}><div className="work-workstream-topline"><span className="work-stream-number">{item.number}</span><StatusPill status={item.status} /></div><h2>{item.title}</h2><p className="work-workstream-owner">{item.owner}</p><p className="work-workstream-summary">{item.summary}</p><dl><div><dt>Current evidence</dt><dd>{item.evidence}</dd></div><div><dt>Next verified action</dt><dd>{item.next}</dd></div></dl><SmartLink value={{ href: item.href, external: item.href.startsWith('http') }} className="work-text-action">{item.linkLabel} {item.href.startsWith('http') ? <ArrowUpRight size={15} aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />}</SmartLink></article>)}</div>
  </>
}

function ArtifactAction({ item }: { item: Artifact }) {
  return <SmartLink value={item} className="work-artifact-action">{item.action}{item.download ? <Download size={16} aria-hidden="true" /> : item.external ? <ArrowUpRight size={16} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}</SmartLink>
}

function DeliverablesPage() {
  const [area, setArea] = useState<'All' | Artifact['area']>('All')
  const [view, setView] = useState<'list' | 'grid'>('list')
  const areas: Array<'All' | Artifact['area']> = ['All', 'Strategy', 'Product', 'Engineering', 'Commercial']
  const visible = area === 'All' ? artifacts : artifacts.filter((item) => item.area === area)
  return <>
    <SectionHeading eyebrow="Linked artifact library" title="Plans, packages, product surfaces, and proof." copy="Download workspace deliverables or open the canonical repository and product destinations. Availability labels describe the artifact—not a production capability claim." action={<div className="work-view-toggle" role="group" aria-label="Deliverable layout"><button type="button" className={view === 'list' ? 'is-active' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')} aria-label="List view"><List size={18} aria-hidden="true" /><span>List</span></button><button type="button" className={view === 'grid' ? 'is-active' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')} aria-label="Grid view"><Grid2X2 size={18} aria-hidden="true" /><span>Grid</span></button></div>} />
    <div className="work-filter-bar" role="group" aria-label="Filter deliverables by area">{areas.map((item) => <button key={item} type="button" className={area === item ? 'is-active' : ''} aria-pressed={area === item} onClick={() => setArea(item)}>{item}<span>{item === 'All' ? artifacts.length : artifacts.filter((artifact) => artifact.area === item).length}</span></button>)}</div>
    <p className="work-result-count" aria-live="polite">Showing {visible.length} of {artifacts.length} linked items</p>
    <div className={`work-artifacts work-artifacts-${view}`}>{visible.map((item) => <article className="work-artifact" key={item.id}><div className="work-artifact-icon" aria-hidden="true">{item.download ? <FileText size={21} /> : item.external ? <FolderGit2 size={21} /> : <Layers3 size={21} />}</div><div className="work-artifact-body"><div className="work-artifact-meta"><span>{item.area} · {item.type}</span><StatusPill status={item.status} /></div><h2>{item.title}</h2><p>{item.description}</p><small>{item.meta}</small></div><ArtifactAction item={item} /></article>)}</div>
  </>
}

function GatesPage() {
  const [exported, setExported] = useState(false)
  const onExport = () => { exportGates(); setExported(true); window.setTimeout(() => setExported(false), 1800) }
  return <>
    <SectionHeading eyebrow="Evidence and release control" title="Nothing moves to scale by implication." copy="The register separates founder decisions, local implementation, current evidence, production configuration, and acquisition scale. Export it for review or programme tracking." action={<button type="button" className="work-primary-action" onClick={onExport}>{exported ? <Check size={17} aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}{exported ? 'Register exported' : 'Export gate register'}</button>} />
    <div className="work-gate-summary" aria-label="Gate status summary"><span><strong>{gates.filter((gate) => gate.status === 'decision').length}</strong> decisions</span><span><strong>{gates.filter((gate) => gate.status === 'local').length}</strong> local release items</span><span><strong>{gates.filter((gate) => gate.status === 'evidence').length}</strong> evidence gates</span><span><strong>{gates.filter((gate) => gate.status === 'planned').length}</strong> downstream scale gate</span></div>
    <div className="work-gate-register">{gates.map((gate, index) => <article className="work-gate" key={gate.id}><div className="work-gate-sequence"><span>G{String(index + 1).padStart(2, '0')}</span><StatusPill status={gate.status} /></div><div className="work-gate-main"><h2>{gate.title}</h2><p>{gate.requirement}</p><div className="work-gate-evidence"><strong>Evidence position</strong><span>{gate.evidence}</span></div><div className="work-gate-next"><strong>Next action</strong><span>{gate.next}</span></div></div><div className="work-gate-side"><dl><div><dt>Owner</dt><dd>{gate.owner}</dd></div><div><dt>Due</dt><dd>{gate.due}</dd></div></dl><SmartLink value={{ href: gate.href, external: gate.href.startsWith('http') }} className="work-text-action">Open linked item <ArrowUpRight size={14} aria-hidden="true" /></SmartLink></div></article>)}</div>
  </>
}

function RoadmapPage() {
  return <>
    <SectionHeading eyebrow="Execution sequence" title="Prove the loop before buying growth." copy="The twelve-week launch campaign moves from canon and evidence to Customer Zero, external evaluations, demand generation, and a measured scale decision." action={<SmartLink value={{ href: './artifacts/SpineWorkspace Business Marketing and GTM Plan 2027.docx', download: true }} className="work-secondary-action">Download full plan <Download size={16} aria-hidden="true" /></SmartLink>} />
    <section className="work-panel work-roadmap-panel"><PanelHeading title="Twelve-week launch campaign" meta="Six dependency-led phases" /><div className="work-roadmap">{launchPhases.map((phase) => <article className="work-roadmap-phase" key={phase.weeks}><div className="work-roadmap-week"><span>W</span>{phase.weeks}</div><div><div className="work-roadmap-title"><h2>{phase.title}</h2><StatusPill status={phase.status} /></div><p>{phase.detail}</p><small>{phase.output}</small></div></article>)}</div></section>
    <section className="work-panel work-quarter-panel"><PanelHeading title="2027 base operating ramp" meta="Planning targets · not current performance" /><div className="work-table-wrap"><table className="work-table"><thead><tr><th>Quarter</th><th>Operating focus</th><th>User Pro</th><th>Team</th><th>Organization</th><th>Exit ARR</th></tr></thead><tbody>{quarters.map((quarter) => <tr key={quarter.quarter}><td><strong>{quarter.quarter}</strong></td><td>{quarter.focus}</td><td>{quarter.pro}</td><td>{quarter.team}</td><td>{quarter.organization}</td><td className="work-mono">{quarter.arr}</td></tr>)}</tbody></table></div><p className="work-table-note">Customer counts are ending-customer targets. ARR is a bottom-up planning calculation, not recognized revenue.</p></section>
  </>
}

function CommercialPage() {
  const maxScenario = Math.max(...scenarios.flatMap((item) => [item.conservative, item.base, item.upside]))
  return <>
    <SectionHeading eyebrow="Commercial operating model" title="A mixed revenue engine with explicit assumptions." copy="Services accelerate the first integration and KPI proof. Subscriptions carry recurring value. Every figure below is a planning target or implemented commercial hypothesis—not reported performance." action={<SmartLink value={{ href: '/dashboard/deliverables' }} className="work-secondary-action">Open commercial artifacts <ArrowRight size={16} aria-hidden="true" /></SmartLink>} />
    <section className="work-commercial-targets" aria-label="2027 commercial targets">{commercialTargets.map((target) => <div key={target.label}><span>{target.label}</span><strong>{target.value}</strong><small>{target.note}</small></div>)}</section>
    <div className="work-commercial-grid">
      <section className="work-panel work-scenario-panel"><PanelHeading title="Exit ARR scenarios" meta="$ millions · planning model" /><div className="work-scenario-legend"><span><i className="conservative" />Conservative</span><span><i className="base" />Base</span><span><i className="upside" />Upside</span></div><div className="work-scenarios">{scenarios.map((scenario) => <div className="work-scenario-year" key={scenario.year}><strong>{scenario.year}</strong><div className="work-scenario-bars">{(['conservative', 'base', 'upside'] as const).map((key) => <div className="work-scenario-row" key={key}><span>{key}</span><div><i className={key} style={{ width: `${Math.max(4, (scenario[key] / maxScenario) * 100)}%` }} /></div><strong>${scenario[key].toFixed(key === 'base' && scenario.year === '2027' ? 3 : scenario[key] < 2 ? 2 : 1)}M</strong></div>)}</div></div>)}</div><p className="work-table-note">Scenario values are rounded for display. The base 2027 customer mix produces $423,888 exit ARR.</p></section>
      <section className="work-panel work-funnel-panel"><PanelHeading title="Organization funnel" meta="Annual base target" /><div className="work-funnel">{[['First meetings', 96], ['Qualified opportunities', 48], ['Supported evaluations', 24], ['Organization agreements', 6]].map(([label, value], index) => <div key={label} style={{ width: `${100 - index * 14}%` }}><strong>{value}</strong><span>{label}</span></div>)}</div><p>Conversion depends on qualified operational ownership, source access, evaluation evidence, and a supportable subscription path.</p></section>
    </div>
    <section className="work-panel work-pricing-panel"><PanelHeading title="Implemented commercial architecture" meta="Not approved public pricing" /><div className="work-pricing-warning"><CircleAlert size={18} aria-hidden="true" /><span>The public-pricing canon conflict remains an open founder decision. These constants describe the current commercial model only.</span><Link to="/dashboard/gates">Resolve gate <ArrowRight size={14} aria-hidden="true" /></Link></div><div className="work-table-wrap"><table className="work-table"><thead><tr><th>Offer</th><th>Monthly hypothesis</th><th>Included capacity</th><th>Commercial role</th></tr></thead><tbody><tr><td><strong>Free</strong></td><td>$0</td><td>1 seat · 2 sources · 1 stream · 25 proposals/month</td><td>Controlled entry after self-serve gates</td></tr><tr><td><strong>User Pro</strong></td><td>$19</td><td>1 seat · 5 sources · 3 streams · 250 proposals/month</td><td>Individual value and team demand</td></tr><tr><td><strong>Team</strong></td><td>$249</td><td>5 seats · 15 sources · 10 streams · 1,500 proposals/month</td><td>Shared domain workflow and expansion</td></tr><tr><td><strong>Organization</strong></td><td>Custom annual agreement</td><td>Scoped to supported controls, integration, scale, and support</td><td>Evidence-heavy founder-led motion</td></tr></tbody></table></div><div className="work-pricing-footnotes"><span>Annual hypothesis: 20% discount</span><span>Additional Team seat: $29/month</span><span>Standard stream: $8/month</span><span>Additional 1,000 proposals: $20/month</span></div></section>
    <section className="work-panel work-budget-panel"><PanelHeading title="Six-month non-payroll envelope" meta="Budget release follows evidence" /><div className="work-budget-options"><div><span>Lean first tranche</span><strong>$30k</strong><p>Founder-led validation, evidence, and essential delivery.</p></div><div><span>Base envelope</span><strong>$90k</strong><p>Release only after activation and evaluation gates.</p></div><div><span>Accelerated</span><strong>$180k</strong><p>Consider only after repeatable conversion and supportability.</p></div></div></section>
  </>
}

function SourcePage() {
  return <>
    <SectionHeading eyebrow="Repository source map" title="Follow any work item back to its source." copy="The map uses the committed 6150a88 baseline for stable links. Local working-tree changes are identified separately and must not be mistaken for remotely published content." action={<a className="work-primary-action" href={repositoryUrl} target="_blank" rel="noreferrer">Open repository <ArrowUpRight size={17} aria-hidden="true" /></a>} />
    <section className="work-source-baseline"><div><GitBranch size={23} aria-hidden="true" /><span>Committed baseline</span><strong>{repositoryCommit}</strong></div><div><CircleAlert size={23} aria-hidden="true" /><span>Working-tree position</span><strong>Agent alignment + marketplace onboarding remain local</strong></div></section>
    <div className="work-source-groups">{sourceGroups.map((group) => <section className="work-panel work-source-group" key={group.id}><PanelHeading title={group.title} meta={`${group.items.length} linked items`} /><p className="work-panel-intro">{group.summary}</p><div className="work-source-list">{group.items.map((item) => <a href={sourceItemHref(item.path)} target="_blank" rel="noreferrer" key={item.path}><Package size={17} aria-hidden="true" /><span><strong>{item.name}</strong><small>{item.note}</small><code>{item.path}</code></span><ArrowUpRight size={16} aria-hidden="true" /></a>)}</div></section>)}</div>
    <section className="work-panel work-source-rules"><PanelHeading title="Source interpretation rules" /><ul><li><CheckCircle2 size={17} aria-hidden="true" /><span>Committed architecture establishes a baseline, not current production availability.</span></li><li><CheckCircle2 size={17} aria-hidden="true" /><span>Local tests establish local evidence only; uncommitted changes require review and full verification.</span></li><li><CheckCircle2 size={17} aria-hidden="true" /><span>Catalog discovery, OAuth, installation, activation, execution, and readback remain separate states.</span></li><li><CheckCircle2 size={17} aria-hidden="true" /><span>Planning targets are labeled and never presented as current customer or revenue performance.</span></li></ul></section>
  </>
}

export default function Dashboard() {
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen((value) => !value) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  return <div className="work-dashboard">
    <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    <div className="work-shell">
      <aside className="work-sidebar"><div className="work-sidebar-label"><span>WORK / SPINE PLATFORM</span><small>Delivery control</small></div><nav aria-label="Work dashboard navigation">{dashboardNavigation.map((item) => { const Icon = item.icon; return <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'is-active' : '')}><Icon size={18} strokeWidth={1.7} aria-hidden="true" /><span>{item.label}</span><ChevronRight size={14} aria-hidden="true" /></NavLink> })}</nav><div className="work-sidebar-foot"><p className="work-eyebrow">Operating principle</p><p>Normalize once.<br />Render anywhere.</p><span>Evidence before availability.<br />Approval before execution.</span></div></aside>
      <div className="work-content"><div className="work-toolbar"><div className="work-snapshot"><span className="work-live-dot" aria-hidden="true" /><strong>Workspace snapshot</strong><span>11 Dec 2026</span></div><button type="button" className="work-search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search all project items"><Search size={17} aria-hidden="true" /><span>Search all project items</span><kbd><Command size={12} aria-hidden="true" />K</kbd></button></div>
        <div className="work-content-inner"><Routes><Route index element={<OverviewPage />} /><Route path="goals" element={<GoalsPage />} /><Route path="workstreams" element={<WorkstreamsPage />} /><Route path="deliverables" element={<DeliverablesPage />} /><Route path="gates" element={<GatesPage />} /><Route path="roadmap" element={<RoadmapPage />} /><Route path="commercial" element={<CommercialPage />} /><Route path="source" element={<SourcePage />} /><Route path="*" element={<OverviewPage />} /></Routes></div>
        <footer className="work-footer"><span>SpineWorkspace · Delivery control</span><span><BookOpen size={14} aria-hidden="true" /> Repository-backed snapshot · planning targets labeled</span><Link to="/">Return to site <ArrowRight size={14} aria-hidden="true" /></Link></footer>
      </div>
    </div>
  </div>
}
