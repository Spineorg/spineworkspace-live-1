import { useMemo, useState } from 'react'
import { AppWindow, ArrowRight, FileText, LayoutDashboard, LockKeyhole, Sparkles } from 'lucide-react'
import { domainViews, objectives, roleDomains, roles, type BusinessModel } from './data'

export default function App() {
  const [role, setRole] = useState('Customer Success Manager')
  const [businessModel, setBusinessModel] = useState<BusinessModel>('product')
  const domains = useMemo(() => roleDomains[role] || roleDomains['Team Member'], [role])
  const [domainId, setDomainId] = useState(domains[0])
  const [viewIndex, setViewIndex] = useState(0)
  const [mode, setMode] = useState<'Application' | 'Canvas'>('Application')
  const [draft, setDraft] = useState('Summarize the current evidence, owner, and next verified action for this domain view.')
  const views = useMemo(() => domainViews[domainId] || [], [domainId])
  const view = views[viewIndex] || views[0]
  const kpis = objectives[businessModel]
  const selectRole = (value: string) => { setRole(value); setDomainId(roleDomains[value][0]); setViewIndex(0) }
  const selectDomain = (value: string) => { setDomainId(value); setViewIndex(0) }

  return <div className="wb-app">
    <header className="wb-topbar"><div className="wb-brand"><span className="wb-mark"><i /><i /><i /></span><div><strong>Spine Workbench</strong><small>Role-aware operational work</small></div></div><div className="wb-scope"><LockKeyhole size={14} /><span>One Auth · shared Platform context</span></div><label>Role<select aria-label="Onboarding role" value={role} onChange={event => selectRole(event.target.value)}>{roles.map(item => <option key={item}>{item}</option>)}</select></label><label>Business model<select aria-label="Business model" value={businessModel} onChange={event => setBusinessModel(event.target.value as BusinessModel)}><option value="product">Product-based</option><option value="service">Service-based</option><option value="hybrid">Hybrid</option></select></label></header>
    <div className="wb-context"><div><span>Organization</span><strong>Example Technologies</strong><small>Revenue · Production · {role}</small></div><div className="wb-kpis">{kpis.map(item => <span key={item.id}><strong>{item.target}</strong><small>{item.label}</small></span>)}</div></div>
    <nav className="wb-domain-tabs" aria-label="Authorized workbench domains">{domains.map(id => <button key={id} className={domainId === id ? 'active' : ''} onClick={() => selectDomain(id)}>{domainViews[id][0].domainLabel}</button>)}</nav>
    <div className="wb-modebar"><div><button className={mode === 'Application' ? 'active' : ''} onClick={() => setMode('Application')}><LayoutDashboard size={14} />Application Mode</button><button className={mode === 'Canvas' ? 'active' : ''} onClick={() => setMode('Canvas')}><FileText size={14} />Canvas Mode</button></div><span>{domains.length} authorized domains · same records in both modes</span></div>
    <main className="wb-main">
      {mode === 'Application' ? <div className="wb-view-grid">{views.map((item, index) => <section key={item.title}><header><span>0{index + 1}</span><div><small>{item.domainLabel}</small><h2>{item.title}</h2><p>{item.description}</p></div></header><div className="wb-view-metric">{item.metric}</div><div className="wb-records">{item.sample.map(row => <div key={row[0]}><strong>{row[0]}</strong><span>{row[1]}</span><small>{row[2]}</small></div>)}</div><button className="wb-preview" onClick={() => { setViewIndex(index); setMode('Canvas') }}>Preview {item.title}<ArrowRight size={14} /></button></section>)}</div> : <div className="wb-canvas"><aside>{views.map((item, index) => <button key={item.title} className={viewIndex === index ? 'active' : ''} onClick={() => setViewIndex(index)}><span>0{index + 1}</span><strong>{item.title}</strong><small>{item.metric}</small></button>)}</aside><section className="wb-document"><header><div><span>{view.domainLabel} · Live business context</span><h1>{view.title}</h1><p>{view.description}</p></div><span className="wb-pill">{view.metric}</span></header><div className="wb-document-kpis">{kpis.map(item => <div key={item.id}><strong>{item.target}</strong><span>{item.label}</span><small>Onboarding objective</small></div>)}</div><div className="wb-document-records"><span>Connected records</span>{view.sample.map(row => <div key={row[0]}><strong>{row[0]}</strong><p>{row[1]} · {row[2]}</p></div>)}</div><label className="wb-editor"><span>Working note</span><textarea value={draft} onChange={event => setDraft(event.target.value)} rows={5} /></label><footer><button onClick={() => { localStorage.setItem('spine-workbench-draft', draft); alert('Draft saved locally. No canonical write occurred.') }}>Save local draft</button><button className="wb-primary" onClick={() => alert(`Related Platform evidence: ${view.nextModule}. No cross-app navigation is configured in this preview.`)}>Open related Platform evidence<ArrowRight size={14} /></button></footer></section></div>}
    </main>
    <footer className="wb-boundary"><div><AppWindow size={16} /><span><strong>Separate Workbench application</strong><small>Shared identity, context, role configuration, and governance—not the Platform shell.</small></span></div><div><Sparkles size={16} /><span><strong>AI Workbench</strong><small>Role-aware Twin and governed proposals.</small></span></div><button onClick={() => alert('Platform opens separately. No production destination is configured in this preview.')}>Open Platform<ArrowRight size={14} /></button></footer>
  </div>
}
