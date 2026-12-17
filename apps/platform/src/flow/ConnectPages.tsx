import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Plus, RefreshCw, Rocket, ShieldCheck } from 'lucide-react'
import { trpc } from '../providers/trpc'
import { profileLabels, type RuntimeProfile } from '../../contracts/platform'
import { useFlow } from './context'
import { aiHosts, connectorFixtures } from './data'
import { readOnboardingInput } from './business'
import { BrandLogo } from './BrandLogo'
import { Button, DataTable, DefinitionList, Evidence, Field, Metric, Modal, Notice, PageHeader, Panel, Pill, SearchField, ServiceReadNotice, Tabs } from './ui'
import { copyText, downloadText } from './utils'
import { authorizeConnection } from './execution'

export function HomePage() {
  const { navigate, connections, connectionRead, connectionEvidence, proposals, proposalRead, gatewayObservation, setGatewayObservation } = useFlow()
  const business = readOnboardingInput()
  const gateway = trpc.platform.marketplace.gateway.useQuery()
  useEffect(() => { if (gateway.data) setGatewayObservation(gateway.data) }, [gateway.data, setGatewayObservation])
  const pending = proposals.filter(item => item.status === 'Pending').length
  const flows = [
    ['Start here', 'Onboarding', 'Organization → Focus → Profile → Frozen plan', 'onboarding'],
    ['Connect & Activate', 'Provider readiness', 'Discover → Connect → Activate → Bind', 'connectors'],
    ['Context & Twin', 'Scoped working context', 'Knowledge → Bundle → Twin', 'memory'],
    ['Govern & Verify', 'Human-approved outcome', 'Approval → Execution → Readback → Audit', 'approvals'],
    ['Operate & Administer', 'Platform operations', 'Access → Applications → Usage', 'access'],
  ]
  return <div className="flow-page"><PageHeader eyebrow="Overview" title="Platform Overview" description="Inspect integrations, readiness and the evidence behind your next action." actions={<><Button onClick={() => navigate('module-index')}>Module Index</Button><Button variant="primary" onClick={() => navigate('onboarding')}><Rocket size={15} />Start Onboarding</Button></>} />
    <Notice title="Check readiness before activation">Marketplace visibility, a provider binding, and permission to execute are separate states.</Notice>
    <div className="business-context-strip"><div><span>Local onboarding draft · {business.businessModel}</span><strong>{business.organization}</strong><small>{business.industry} · {business.role}</small></div><div className="business-kpis">{business.objectives.map(item => <span key={item.id}><strong>{item.target}</strong><small>{item.label} target</small></span>)}</div></div>
    <div className="metric-grid">
      <Metric label="Connection records" value={connectionRead.state === 'ready' ? String(connections.length) : '—'} note={connectionRead.state === 'ready' ? connectionEvidence === 'development_sample' ? 'Development preview' : 'Scope-checked records' : connectionRead.state} source="Binding registry" onClick={() => navigate('integrations')} />
      <Metric label="Catalog apps" value={String(gatewayObservation?.counts?.apps ?? '—')} note="Independent public observation" source="Gateway" onClick={() => navigate('connectors')} />
      <Metric label="Runtime binding" value="Check access" note="Resolve against the current principal" source="One Auth" onClick={() => navigate('bindings')} />
      <Metric label="Pending approvals" value={proposalRead.state === 'ready' ? String(pending) : '—'} note={proposalRead.state === 'ready' ? 'Human decision required' : proposalRead.state} source="Proposal registry" onClick={() => navigate('approvals')} />
    </div>
    <Panel title="Guided workflows" meta="The shell follows your evidence, not a flat feature list"><div className="journey-cards">{flows.map(([title, subtitle, detail, route], index) => <button key={title} onClick={() => navigate(route)}><span className="journey-number">{index + 1}</span><div><h2>{title}</h2><strong>{subtitle}</strong><p>{detail}</p></div><ArrowRight size={16} /></button>)}</div></Panel>
    <div className="home-grid"><Panel title="Continue the current flow" meta="Connect & Activate · Step 1 of 4"><div className="next-step-card"><span>01</span><div><h3>Discover the right connector</h3><p>Inspect requirements and evidence before creating a provider connection.</p><Button onClick={() => navigate('connectors')}>Open Connector Marketplace<ArrowRight size={14} /></Button></div></div></Panel><Panel title="Public Gateway observation" meta="Independent public evidence · not a tenant connection" state={gatewayObservation?.state === 'observed' ? 'observed' : 'unavailable'}><DefinitionList items={[["HTTP status", gatewayObservation?.status ?? 'Not observed'], ['Catalog apps', String(gatewayObservation?.counts?.apps ?? 'Not observed')], ['Available routes', String(gatewayObservation?.counts?.available ?? 'Not observed')], ['AI hosts', String(gatewayObservation?.counts?.aiHosts ?? 'Not observed')], ['Observed at', gatewayObservation?.observedAt ?? 'Not observed']]} /><Button onClick={() => { void gateway.refetch() }}><RefreshCw size={14} />Refresh observation</Button></Panel></div>
  </div>
}

export function ConnectorsPage() {
  const { navigate, connections, setSelectedConnectionId, setGatewayObservation } = useFlow()
  const gateway = trpc.platform.marketplace.gateway.useQuery()
  useEffect(() => { if (gateway.data) setGatewayObservation(gateway.data) }, [gateway.data, setGatewayObservation])
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All categories')
  const [selected, setSelected] = useState<string | null>(null)
  const filtered = connectorFixtures.filter(item => item.name.toLowerCase().includes(query.toLowerCase()) && (category === 'All categories' || item.category === category))
  const current = connectorFixtures.find(item => item.id === selected)
  const connect = (id: string) => {
    const fixture = connectorFixtures.find(item => item.id === id)!
    const existing = connections.find(item => item.provider === fixture.id)
    setSelectedConnectionId(existing?.id ?? `new:${fixture.id}`)
    setSelected(null)
    navigate('integrations')
  }
  return <div className="flow-page"><PageHeader eyebrow="Connect & Activate · Step 1 of 4" title="Connector Marketplace" description="Inspect provider requirements before connecting a tool. Catalog entries never grant tenant access." actions={<Button variant="primary" disabled={gateway.isFetching} onClick={() => void gateway.refetch()}><RefreshCw size={15} />Refresh Gateway observation</Button>} />
    <div className="catalog-source">
      <span><strong>Connector cards</strong> · Curated sample registry</span><Evidence />
      <span><strong>Public Gateway</strong> · {gateway.isFetching ? 'Loading' : gateway.data?.state === 'observed' ? `Observed ${gateway.data.observedAt}` : 'Not observed'}</span>
    </div>
    <Notice title="Catalog visibility never implies execution permission">A listing can be visible while remaining uninstalled, unauthorized, and non-executable. Review the lifecycle before continuing.</Notice>
    <div className="catalog-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Search connector catalogue" /><select value={category} onChange={event => setCategory(event.target.value)} aria-label="Connector category"><option>All categories</option>{[...new Set(connectorFixtures.map(item => item.category))].map(item => <option key={item}>{item}</option>)}</select></div>
    <div className="connector-grid">{filtered.map(item => <article className="connector-card" key={item.id}><button className="connector-main" onClick={() => setSelected(item.id)} aria-label={`Inspect ${item.name} requirements`}><div className="provider-heading"><BrandLogo id={item.id} name={item.name} /><div><h2>{item.name}</h2><p>{item.category} · v{item.version}</p></div><ArrowRight size={15} /></div><p>{item.description}</p><div className="route-chips">{item.routes.map(route => <span key={route}>{route}</span>)}</div></button><footer><Pill>Sample listing</Pill></footer></article>)}</div>
    {filtered.length === 0 && <div className="inline-empty">No catalog entries match the filters.</div>}
    {current && <Modal title={`${current.name} requirements`} description={`${current.category} connector · sample v${current.version}`} onClose={() => setSelected(null)} drawer footer={<Button variant="primary" onClick={() => connect(current.id)}>Open Integration Manager<ArrowRight size={14} /></Button>}>
      <div className="drawer-brand"><BrandLogo id={current.id} name={current.name} size="lg" /></div>
      <DefinitionList items={[
        ['Package', <code>connector.{current.id}@{current.version}</code>],
        ['Source', 'Curated sample registry'], ['Declared routes', current.routes.join(' · ')],
        ['Provider scopes', 'Not reported'], ['Tenant consent', 'Check the binding and authorization evidence in Integration Manager'],
        ['Tool access', 'Not granted by this listing'],
      ]} />
    </Modal>}
  </div>
}

export function IntegrationsPage() {
  const { connections, connectionRead, connectionEvidence, scope, setConnections, selectedConnectionId, setSelectedConnectionId, navigate, notify, createProposal } = useFlow()
  const [addOpen, setAddOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [provider, setProvider] = useState(selectedConnectionId.startsWith('new:') ? selectedConnectionId.slice(4) : 'salesforce')
  const selected = connections.find(item => item.id === selectedConnectionId)
  const preview = connectionEvidence === 'development_sample'
  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!preview || !scope || saving) return
    const data = new FormData(event.currentTarget)
    const subjectType = data.get('subject') === 'User' ? 'user' : 'organization'
    setSaving(true)
    try {
      const connection = await authorizeConnection({
        providerId: provider as Parameters<typeof authorizeConnection>[0]['providerId'],
        subjectType,
        subjectId: subjectType === 'user' ? 'preview-user' : scope.tenantId,
        oauthCustody: String(data.get('custody')) as 'Spine Broker' | 'AI Host',
      })
      setConnections(current => [...current.filter(item => item.id !== connection.id), connection])
      setSelectedConnectionId(connection.id)
      setAddOpen(false)
      notify('Development binding saved. Provider OAuth was not contacted.')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Binding authorization failed')
    } finally {
      setSaving(false)
    }
  }
  return <div className="flow-page">
    <PageHeader eyebrow="Connect & Activate · Step 2 of 4" title="Integration Manager" description="Inspect connection ownership, consent evidence and provider readback before validating configuration." actions={<>
      <Button onClick={() => navigate('metadata-discovery')}>Discovery & mapping<ArrowRight size={14} /></Button>
      <Button variant="primary" onClick={() => navigate('activation')}>Open Activation Hub<ArrowRight size={14} /></Button>
    </>} />
    <Notice>A binding record alone does not establish granted OAuth scopes or provider health.</Notice>
    <Panel title="Provider bindings" meta={connectionRead.state === 'ready' ? `Binding registry · retrieved ${new Date(connectionRead.fetchedAt).toLocaleString()}` : 'Binding registry'} state={connectionRead.state === 'ready' ? preview ? 'sample' : 'observed' : 'unavailable'} actions={preview && scope && <Button size="sm" onClick={() => setAddOpen(true)}><Plus size={15} />Add preview binding</Button>}>
      <ServiceReadNotice source="Binding registry" read={connectionRead} />
      {connectionRead.state === 'ready' && (connections.length > 0
        ? <DataTable label="Provider bindings" headers={['Connection', 'Subject', 'OAuth custody', 'Readback', 'Lifecycle']} rows={connections.map(item => [
          <span className="primary-cell primary-cell-brand"><BrandLogo id={item.provider} size="sm" /><span><strong>{item.name}</strong><code>{item.id}</code></span></span>,
          item.scope, item.custody, <Pill>{item.readback}</Pill>, <Pill>{item.health}</Pill>,
        ])} onRow={index => { setSelectedConnectionId(connections[index].id); setDetailOpen(true) }} />
        : <div className="inline-empty">No provider bindings in the current workspace.</div>)}
    </Panel>
    {selected && detailOpen && <Modal title={selected.name} description={`${selected.tenantId} / ${selected.workspaceId}`} onClose={() => setDetailOpen(false)} drawer footer={
      <Button variant="danger" onClick={() => void createProposal({
        bindingId: selected.id, title: `Suspend ${selected.name}`, risk: 'High',
        capability: 'connector.connection.suspend', summary: `Suspend binding ${selected.id}, subject to approval and independent readback.`,
      })}>Propose suspension</Button>
    }>
      <DefinitionList items={[
        ['Binding', <code>{selected.id}</code>], ['Subject', selected.scope], ['Transport', selected.transport],
        ['OAuth custody', selected.custody], ['Granted scopes', 'Not reported by the binding registry'],
        ['Lifecycle', <Pill>{selected.health}</Pill>], ['Readback', <Pill>{selected.readback}</Pill>],
      ]} />
      <Button onClick={() => navigate('metadata-discovery')}>Open discovery & mapping<ArrowRight size={14} /></Button>
    </Modal>}
    {addOpen && preview && <Modal title="Add preview binding" description="Save a development binding for the current workspace. This does not contact provider OAuth." onClose={() => setAddOpen(false)} footer={<Button variant="primary" type="submit" form="add-connection" disabled={saving}>{saving ? 'Saving…' : 'Save preview binding'}</Button>}>
      <form id="add-connection" className="form-stack" onSubmit={add}>
        <Field label="Provider"><select value={provider} onChange={event => setProvider(event.target.value)}>{connectorFixtures.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
        <Field label="Subject"><select name="subject"><option>Organization</option><option>User</option></select></Field>
        <Field label="OAuth custody"><select name="custody"><option>Spine Broker</option><option>AI Host</option></select></Field>
      </form>
    </Modal>}
  </div>
}

export function ActivationPage() {
  const { proposals, proposalRead, executions, receiptRead, navigate, setSelectedProposalId } = useFlow()
  const plans = proposals.filter(plan => plan.operation === 'connector.binding.activate')
  const receipts = new Map(executions.map(receipt => [receipt.planHash, receipt]))
  return <div className="flow-page">
    <PageHeader eyebrow="Connect & Activate · Step 3 of 4" title="Activation Hub" description="Review frozen activation plans and follow their execution and readback." actions={<Button variant="primary" onClick={() => navigate('mcp-marketplace')}>Open published registry<ArrowRight size={14} /></Button>} />
    <Notice title="Activation requires a frozen plan">Choose a published listing with a workspace binding, then review the exact scope and expected result before approval.</Notice>
    <Panel title="Activation plans" meta="Governed plans and execution receipts" state={proposalRead.state === 'ready' ? 'observed' : 'unavailable'}>
      <ServiceReadNotice source="Activation plans" read={proposalRead} />
      {proposalRead.state === 'ready' && (plans.length > 0
        ? <DataTable label="Frozen activation plans" headers={['Plan', 'Decision', 'Execution', 'Plan hash']} rows={plans.map(plan => [
          plan.title, <Pill>{plan.status}</Pill>,
          receipts.get(plan.planHash)?.stage ?? (receiptRead.state === 'ready' ? 'No receipt' : `Receipts: ${receiptRead.state}`),
          <code>{plan.planHash}</code>,
        ])} onRow={index => { setSelectedProposalId(plans[index].id); navigate('approvals') }} />
        : <div className="inline-empty">No activation plans recorded in the current workspace.</div>)}
    </Panel>
    <Button onClick={() => navigate('executions')}>Open execution receipts<ArrowRight size={14} /></Button>
  </div>
}

export function BindingsPage() {
  const { navigate, setGatewayObservation, profile, setProfile } = useFlow()
  const [listingId, setListingId] = useState('salesforce')
  const index = trpc.platform.bindings.index.useQuery()
  const compiled = trpc.platform.bindings.profile.useQuery({ profile })
  const gateway = trpc.platform.marketplace.gateway.useQuery()
  const preview = trpc.platform.bindings.preview.useQuery({ profile, listingId })
  const resolve = trpc.platform.bindings.resolve.useQuery({ listingId }, { enabled: false })
  useEffect(() => { if (gateway.data) setGatewayObservation(gateway.data) }, [gateway.data, setGatewayObservation])
  const evaluation = preview.data && 'evaluation' in preview.data ? preview.data.evaluation : null
  const profiles: RuntimeProfile[] = ['development', 'customer_zero', 'external']
  return <div className="flow-page"><PageHeader eyebrow="Connect & Activate · Step 4 of 4" title="Resolve profile and runtime bindings" description="Compile-time discovery stays revision-pinned. Runtime binding requires authenticated scope, evidence, and policy." actions={<Button variant="primary" onClick={() => navigate('memory')}>Continue to Context & Twin<ArrowRight size={15} /></Button>} />
    <Tabs items={profiles.map(item => profileLabels[item])} active={profileLabels[profile]} onChange={value => setProfile(profiles.find(item => profileLabels[item] === value) ?? 'development')} />
    <div className="binding-profile-grid">{profiles.map(item => <button key={item} className={profile === item ? 'active' : ''} onClick={() => setProfile(item)}><div><strong>{profileLabels[item]}</strong><Pill>{item === profile ? 'Selected' : 'Profile'}</Pill></div><p>{item === 'development' ? 'Development · Engineering' : item === 'customer_zero' ? 'Production · Internal business' : 'Production · Customer'}</p><small>{index.data?.profiles.find(row => row.profile === item)?.discoverable ?? '—'} discoverable · {index.data?.profiles.find(row => row.profile === item)?.installableByCurrentEvidence ?? '—'} installable by current evidence</small></button>)}</div>
    <div className="two-column-grid"><Panel title="Compile-time binding" meta={`${profileLabels[profile]} · discovery and runtime requirements`}><DefinitionList items={[["Source revision", <code>{compiled.data?.source.revision ?? '—'}</code>], ['Discoverable', String(compiled.data?.counts.discoverable ?? '—')], ['Installable by current evidence', String(compiled.data?.counts.installableByCurrentEvidence ?? '—')], ['Checksum', <code>{compiled.data?.checksum ?? '—'}</code>], ['Installation granted', <Pill>False</Pill>], ['Execution granted', <Pill>False</Pill>]]} /><Notice>The selected tab changes the preview, never the authenticated runtime profile.</Notice></Panel><Panel title="Live Gateway observation" meta="Independent runtime evidence" state={gateway.data?.state === 'observed' ? 'observed' : 'unavailable'}><DefinitionList items={[["HTTP status", gateway.data?.status ?? 'Not observed'], ['Catalog apps', String(gateway.data?.counts?.apps ?? 'Not observed')], ['Available routes', String(gateway.data?.counts?.available ?? 'Not observed')], ['AI hosts', String(gateway.data?.counts?.aiHosts ?? 'Not observed')], ['Observed at', gateway.data?.observedAt ?? 'Not observed']]} /><Button onClick={() => { void gateway.refetch() }}><RefreshCw size={14} />Refresh Observation</Button></Panel></div>
    <div className="two-column-grid"><Panel title="Runtime binding preview" meta="Explicit simulation · preview principal only"><div className="binding-selector"><label>Catalog listing<select value={listingId} onChange={event => setListingId(event.target.value)}><option value="salesforce">salesforce · connector</option><option value="spine-tools-mcp">spine-tools-mcp · MCP</option>{profile === 'development' && <option value="tenant-mcp-pool">tenant-mcp-pool · Development only</option>}</select></label><Pill>Simulated</Pill></div>{evaluation ? <DefinitionList items={[["State", <Pill>{evaluation.state}</Pill>], ['Required level', String(evaluation.runtimeGate.requiredLevel)], ['Observed level', String(evaluation.evidence?.level ?? 1)], ["Missing level", String(evaluation.missingEvidence?.level ?? 0)], ['Missing predicates', evaluation.missingEvidence?.predicates.join(' · ') || 'None'], ['Bound', <Pill>{evaluation.bound ? 'Bound' : 'Not bound'}</Pill>], ['Execution', <Pill>{evaluation.execution.state}</Pill>]]} /> : <div className="inline-empty">This listing is outside the selected profile’s discovery scope.</div>}<Notice>Current evidence leaves every profile at zero installable listings. A preview cannot upgrade that evidence.</Notice></Panel><Panel title="Authenticated runtime resolution" meta="One Auth verified principal required" state="required"><div className="auth-resolution"><ShieldCheck size={23} /><strong>Resolve from the server, not the selected tab</strong><p>Platform verifies bearer token, issuer, audience, profile membership, tenant, workspace, and binding subject before evaluating the listing.</p><Button variant="primary" onClick={() => { void resolve.refetch() }}><ShieldCheck size={14} />Resolve with One Auth</Button></div>{resolve.data && <div className="resolution-result"><DefinitionList items={[["State", resolve.data.state], ["Reason", 'reason' in resolve.data ? resolve.data.reason ?? 'Unavailable' : 'Resolved']]} /><Notice>{resolve.data.reason === 'one_auth_not_configured' ? 'One Auth is not configured in this preview. No runtime grant was issued.' : 'Runtime resolution returned without expanding authority.'}</Notice></div>}</Panel></div>
  </div>
}

export function HostsPage() {
  const { navigate, notify } = useFlow()
  const [selected, setSelected] = useState<string | null>(null)
  const host = aiHosts.find(item => item[0] === selected)
  const config = selected ? JSON.stringify({ mcpServers: { spine: { type: 'http', url: 'https://mcp.spineworkspace.com/mcp', authorization: 'oauth' } } }, null, 2) : ''
  return <div className="flow-page"><PageHeader eyebrow="AI host first · External ecosystem" title="Connect your existing AI environment" description="Discover Spine Network MCP through a supported host. Account linking, organization context, and governed execution flow through One Auth and the tenant MCP Pool." /><Notice>A listed host has no access until independently authorized. You do not need to leave Kimi, ChatGPT, Claude, Cursor, or another supported host to use Spine.</Notice><div className="host-grid">{aiHosts.map(([name, setup, verification]) => <button key={name} onClick={() => setSelected(name)}><div><BrandLogo id={name} name={name} /><Pill>{verification}</Pill></div><h2>{name}</h2><code>host.{name.toLowerCase().replaceAll(' ', '-')}</code><dl><dt>Setup</dt><dd>{setup}</dd><dt>Execution</dt><dd>Not authorized by listing</dd></dl><span className="inspect-label">Configure host<ArrowRight size={12} /></span></button>)}</div>{host && <Modal title={`Connect ${host[0]}`} description="Host setup and One Auth account linking · preview" onClose={() => setSelected(null)} drawer footer={<><Button onClick={() => setSelected(null)}>Close</Button><Button variant="primary" onClick={() => { setSelected(null); navigate('capabilities') }}>Continue to Tenant MCP Pool<ArrowRight size={14} /></Button></>}><div className="drawer-brand"><BrandLogo id={host[0]} name={host[0]} size="lg" /></div><DefinitionList items={[["Host surface", host[0]], ['Setup mode', host[1]], ['Host verification', <Pill>{host[2]}</Pill>], ['Canonical endpoint', <code>https://mcp.spineworkspace.com/mcp</code>], ['Authorization', 'One Auth OAuth · account linking required'], ['Execution', <Pill>Not granted by listing</Pill>]]} /><h3 className="drawer-section-title">Configuration artifact</h3><pre className="json-viewer">{config}</pre><Button className="full-width" onClick={() => { void (async () => { const copied = await copyText(config); if (copied) notify('Host configuration copied · authorization still required'); else { downloadText('spine-mcp.json', config); notify('Configuration downloaded · clipboard permission unavailable') } })() }}>Copy configuration</Button><Notice>Merge this configuration into the selected host, then complete One Auth. Host identity and account linking use the host’s supported federation and authorization mechanism.</Notice></Modal>}</div>
}
