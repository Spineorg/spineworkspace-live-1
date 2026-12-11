import { useMemo, useState, type FormEvent } from 'react'
import { ArrowRight, Copy, Download, Maximize2, Minimize2, Network, PanelBottom, PanelRight, ShieldCheck, X } from 'lucide-react'
import { useFlow } from './context'
import { entityRecords, type EntityRecord } from './entity-data'
import { Button, DataTable, DefinitionList, Evidence, Field, Modal, Notice, PageHeader, Panel, Pill, Tabs } from './ui'
import { copyText, downloadText } from './utils'

export function Entity360Page() {
  const { createProposal, navigate, notify } = useFlow()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState(entityRecords[0].id)
  const [tab, setTab] = useState('Overview')
  const [dockTab, setDockTab] = useState('Records')
  const [dockOpen, setDockOpen] = useState(true)
  const [correctionOpen, setCorrectionOpen] = useState(false)
  const [correction, setCorrection] = useState('')
  const entity = entityRecords.find(item => item.id === selectedId) ?? entityRecords[0]
  const filtered = useMemo(() => entityRecords.filter(item => `${item.name} ${item.id} ${item.type}`.toLowerCase().includes(query.toLowerCase())), [query])
  const selectEntity = (id: string) => { setSelectedId(id); setTab('Overview') }
  const inspectEvidence = () => { setDockTab('Receipts'); setDockOpen(true) }
  const submitCorrection = (event: FormEvent) => {
    event.preventDefault()
    if (!correction.trim()) return
    createProposal({ title: `Correct ${entity.name}`, capability: 'entity.record.correct', risk: 'Medium', summary: `${correction.trim()} Target ${entity.id}@${entity.version}. No record changes before approval and independent readback.` })
  }

  return <div className="flow-page entity-page">
    <PageHeader eyebrow="Develop & Consume · Entity intelligence" title="Entity360" description="One authorized view of business records, their relationships, and the source evidence behind every revision." actions={<><Button onClick={() => setCorrectionOpen(true)}><ShieldCheck size={15} />Propose correction</Button><Button onClick={() => downloadText(`${entity.id}.sample.json`, JSON.stringify({ evidence: 'sample', entity }, null, 2))}><Download size={15} />Export sample</Button><Button variant="primary" onClick={() => setDockOpen(true)}>Open evidence inspector<ArrowRight size={15} /></Button></>} />
    <Notice title="Sample entity workspace">Relationships and readback states shown here are fixture evidence. A source response, execution receipt, and independent readback remain separate.</Notice>
    <div className="entity-workspace">
      <aside className="entity-directory" aria-label="Entity directory">
        <label className="entity-search"><span>Find an entity</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, type, or record ID" /></label>
        <div className="entity-directory-count">{filtered.length} of {entityRecords.length} sample records</div>
        <div className="entity-directory-list">{filtered.map(item => <button key={item.id} className={item.id === entity.id ? 'active' : ''} onClick={() => selectEntity(item.id)}><span>{item.type}</span><strong>{item.name}</strong><code>{item.id}</code><small>{item.version} · {item.state}</small></button>)}{!filtered.length && <div className="inline-empty">No entities match this search.</div>}</div>
        <Button className="full-width" onClick={() => navigate('schema-registry')}>Browse related schemas<ArrowRight size={14} /></Button>
      </aside>
      <div className="entity-detail">
        <header className="entity-identity"><div><span>{entity.type} · {entity.version}</span><h2>{entity.name}</h2><button onClick={async () => { if (await copyText(entity.id)) notify('Entity ID copied') }}><code>{entity.id}</code><Copy size={13} /></button><p>{entity.summary}</p></div><div><Pill>{entity.state}</Pill><small>Owner · {entity.owner}</small></div></header>
        <Tabs items={['Overview', 'Relationships', 'Source Evidence', 'Timeline']} active={tab} onChange={setTab} />
        {tab === 'Overview' && <>
          <div className="entity-kpi-grid">{entity.kpis.map(kpi => <div key={kpi.label}><span>{kpi.label}</span><strong>{kpi.value}</strong><small>{kpi.window}</small></div>)}</div>
          <Panel title="Record attributes" meta={`${entity.id} · ${entity.version}`}><DefinitionList items={entity.attributes} /></Panel>
          <Panel title="Relationship map" meta="Select a related record to move through the authorized graph"><div className="entity-map"><div className="entity-map-root"><Network size={18} /><strong>{entity.name}</strong><code>{entity.id}</code></div><div className="entity-map-links">{entity.relationships.map(relation => <button key={relation.id} onClick={() => entityRecords.some(item => item.id === relation.targetId) ? selectEntity(relation.targetId) : notify(`${relation.targetName} is available as linked knowledge evidence`)}><span>{relation.type}</span><strong>{relation.targetName}</strong><code>{relation.targetId}</code><small>{relation.evidence}</small></button>)}</div></div></Panel>
        </>}
        {tab === 'Relationships' && <Panel title="Relationships and provenance" meta={`${entity.relationships.length} authorized sample links`}><DataTable headers={['Relationship', 'Target', 'State', 'Evidence', 'Open']} rows={entity.relationships.map(relation => [relation.type, <span className="primary-cell"><strong>{relation.targetName}</strong><code>{relation.targetId}</code></span>, <Pill>{relation.state}</Pill>, relation.evidence, <Button size="sm" onClick={() => entityRecords.some(item => item.id === relation.targetId) ? selectEntity(relation.targetId) : notify(`${relation.targetName} is linked as external knowledge`)}>Inspect</Button>])} /></Panel>}
        {tab === 'Source Evidence' && <Panel title="Source evidence" meta="Provider observations are labeled independently of record state"><DataTable headers={['Source', 'Provider record', 'Observation', 'Checksum', 'Scope', 'Evidence']} rows={entity.sources.map(source => [<span className="primary-cell"><strong>{source.provider}</strong><small>{source.fields}</small></span>, <code>{source.record}</code>, source.observed, <code>{source.checksum}</code>, source.scope, <Button size="sm" onClick={inspectEvidence}>Inspect receipt</Button>])} /></Panel>}
        {tab === 'Timeline' && <Panel title="Entity timeline" meta="Revision, evidence, and approval events"><div className="entity-timeline">{entity.timeline.map(event => <article key={event.id}><i /><div><span>{event.at}</span><h3>{event.title}</h3><p>{event.detail}</p></div><Pill>{event.state}</Pill></article>)}</div></Panel>}
      </div>
    </div>
    {dockOpen && <EvidenceDock entity={entity} tab={dockTab} onTab={setDockTab} onClose={() => setDockOpen(false)} />}
    {correctionOpen && <Modal title={`Propose correction · ${entity.name}`} description="A governed proposal only. The entity record is not edited by this form." onClose={() => setCorrectionOpen(false)} footer={<><Button onClick={() => setCorrectionOpen(false)}>Cancel</Button><Button variant="primary" type="submit" form="entity-correction" disabled={!correction.trim()}>Create proposal</Button></>}><form id="entity-correction" onSubmit={submitCorrection}><Field label="Correction and evidence rationale" hint="Include the field, requested correction, and supporting source reference."><textarea rows={5} value={correction} onChange={event => setCorrection(event.target.value)} required placeholder="Example: Update the executive sponsor based on Salesforce record 0018A00042 and the Q3 review decision." /></Field><Notice>Target: <code>{entity.id}@{entity.version}</code>. Approval, execution, and independent readback are still required.</Notice></form></Modal>}
  </div>
}

function EvidenceDock({ entity, tab, onTab, onClose }: { entity: EntityRecord; tab: string; onTab: (tab: string) => void; onClose: () => void }) {
  const [minimized, setMinimized] = useState(() => window.innerWidth <= 680)
  const [position, setPosition] = useState<'bottom' | 'right'>('bottom')
  return <section className={`evidence-dock dock-${position} ${minimized ? 'minimized' : ''}`} aria-label="Entity evidence inspector">
    <header><div><Evidence state="sample">Sample inspector</Evidence><strong>{entity.name}</strong></div><div className="evidence-dock-actions"><button onClick={() => setPosition(current => current === 'bottom' ? 'right' : 'bottom')} aria-label={position === 'bottom' ? 'Dock inspector right' : 'Dock inspector bottom'}>{position === 'bottom' ? <PanelRight size={15} /> : <PanelBottom size={15} />}</button><button onClick={() => setMinimized(current => !current)} aria-label={minimized ? 'Expand evidence inspector' : 'Minimize evidence inspector'}>{minimized ? <Maximize2 size={15} /> : <Minimize2 size={15} />}</button><button onClick={onClose} aria-label="Close evidence inspector"><X size={15} /></button></div></header>
    {!minimized && <div className="evidence-dock-body"><Tabs items={['Records', 'Relationships', 'Receipts']} active={tab} onChange={onTab} />
      {tab === 'Records' && <DefinitionList items={[["Record", <code>{entity.id}</code>], ['Revision', entity.version], ['Owner', entity.owner], ['State', <Pill>{entity.state}</Pill>], ['Attributes', String(entity.attributes.length)], ['Sources', String(entity.sources.length)]]} />}
      {tab === 'Relationships' && <div className="dock-relation-list">{entity.relationships.map(relation => <div key={relation.id}><span>{relation.type}</span><strong>{relation.targetName}</strong><code>{relation.targetId}</code><small>{relation.evidence}</small></div>)}</div>}
      {tab === 'Receipts' && <div className="dock-receipts">{entity.sources.map(source => <article key={source.id}><div><strong>{source.provider}</strong><Pill>{source.observed}</Pill></div><code>{source.record}</code><dl><dt>Checksum</dt><dd>{source.checksum}</dd><dt>Scope</dt><dd>{source.scope}</dd><dt>Readback</dt><dd>{source.observed === 'Not observed' ? 'Not observed' : 'Sample observation only'}</dd></dl></article>)}</div>}
    </div>}
  </section>
}
