import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Plus, Rocket, ShieldCheck } from 'lucide-react'
import { useFlow } from './context'
import { Button, DefinitionList, Field, Modal, Notice, PageHeader, Panel, Pill } from './ui'
import { getSessionToken } from '../providers/auth'
import { workbenchPlatformUrl } from '../workbench/api-origin'
import { toProposal } from './execution'
import type { GovernedActionPlan, MarketplaceListing, TenantInstallation } from '../../../../contracts/governed-execution'

type WorkspaceAccess = { state: 'active' | 'activation_required'; destination: string; installation: TenantInstallation | null }

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return `sha256:${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

async function api(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  headers.set('accept', 'application/json')
  if (init?.body) headers.set('content-type', 'application/json')
  const token = await getSessionToken()
  if (token) headers.set('authorization', `Bearer ${token}`)
  return fetch(`${workbenchPlatformUrl}${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store' })
}

export function MarketplacePage() {
  const { navigate, notify, setSelectedProposalId, setProposals } = useFlow()
  const [listings, setListings] = useState<MarketplaceListing[]>([])
  const [accessByListing, setAccessByListing] = useState<Record<string, WorkspaceAccess>>({})
  const [publishOpen, setPublishOpen] = useState(false)
  const [providerId, setProviderId] = useState('salesforce')
  const [version, setVersion] = useState('1.1.0')
  const [error, setError] = useState('')

  const load = async () => {
    const listingResponse = await api('/api/marketplace-onboarding/listings')
    if (!listingResponse.ok) {
      setError('Marketplace registry is not configured. Publication and activation cannot be marked ready.')
      return
    }
    const published = (await listingResponse.json() as { listings: MarketplaceListing[] }).listings
    setListings(published)
    const accessEntries = await Promise.all(published.map(async listing => {
      const response = await api(`/api/marketplace-onboarding/workspace-access?listingId=${encodeURIComponent(listing.id)}`)
      if (!response.ok) throw new Error('workspace_access_unavailable')
      return [listing.id, await response.json() as WorkspaceAccess] as const
    }))
    setAccessByListing(Object.fromEntries(accessEntries))
    setError('')
  }
  useEffect(() => { void load().catch(() => setError('Marketplace registry or workspace access could not be observed.')) }, [])

  const activate = async (listingId: string) => {
    const response = await api('/api/marketplace-onboarding/activations', {
      method: 'POST', body: JSON.stringify({ listingId }),
    })
    const payload = await response.json() as { plan?: GovernedActionPlan; state?: string; reason?: string }
    if (!response.ok) { notify(payload.reason || 'Activation could not be prepared'); return }
    if (payload.state === 'active') {
      setAccessByListing(current => ({ ...current, [listingId]: { state: 'active', destination: 'workspace-handoff', installation: null } }))
      notify('Listing is already active for this workspace')
      return
    }
    if (payload.plan) {
      setProposals(current => [toProposal(payload.plan!), ...current.filter(item => item.id !== payload.plan!.planHash)])
      setSelectedProposalId(payload.plan.planHash)
      notify('Tenant activation proposal frozen · approval required')
      navigate('approvals')
    }
  }

  const publish = async (event: FormEvent) => {
    event.preventDefault()
    const manifest = { transport: 'mcp', capabilities: ['prepare_action', 'approve_action', 'get_entity_detail'], readback: 'independent' }
    const checksum = await sha256(JSON.stringify(manifest))
    const listing: MarketplaceListing = { id: `${providerId}@${version}`, providerId, version, manifest, checksum, state: 'published', evidence: 'development_sample', publishedAt: new Date().toISOString() }
    const response = await api('/api/marketplace-onboarding/publications', { method: 'POST', body: JSON.stringify(listing) })
    const payload = await response.json() as { plan?: GovernedActionPlan; reason?: string }
    if (!response.ok) { setError(payload.reason || 'Publication failed'); return }
    if (payload.plan) {
      setProposals(current => [toProposal(payload.plan!), ...current.filter(item => item.id !== payload.plan!.planHash)])
      setSelectedProposalId(payload.plan.planHash)
      setPublishOpen(false)
      notify('Manifest publication proposal frozen · registry readback required')
      navigate('approvals')
    }
  }

  const activeCount = Object.values(accessByListing).filter(access => access.state === 'active').length

  return <div className="flow-page"><PageHeader eyebrow="Marketplace onboarding" title="Publish, activate, and open Workbench" description="Publish an immutable connector or plugin manifest, approve it, activate it for a tenant, and use the authorized binding in production." actions={<Button variant="primary" onClick={() => setPublishOpen(true)}><Plus size={15} />Publish connector or plugin</Button>} />
    <Notice title="Publication is not execution authority">Users onboard from the marketplace. Publication makes the listing discoverable. Activation requires a separate approved plan, authorized binding, and independent readback.</Notice>
    {error && <Notice tone="warning">{error}</Notice>}
    <div className="workspace-context-banner"><div><Rocket size={18} /><span><strong>Onboarding destination</strong><small>{activeCount > 0 ? `${activeCount} active installation${activeCount === 1 ? '' : 's'} · Workbench access is listing-specific` : 'Activation required before Workbench access'}</small></span></div><Pill>{activeCount > 0 ? `${activeCount} active` : 'activation required'}</Pill></div>
    <Panel title="Published registry" meta={`${listings.length} immutable published listings`}><div className="connector-grid">{listings.map(listing => { const access = accessByListing[listing.id]; return <article className="connector-card" key={listing.id}><div className="provider-heading"><div><h2>{listing.providerId}</h2><p>v{listing.version} · {listing.evidence}</p></div><Pill>{listing.state}</Pill></div><DefinitionList items={[["Transport", <code>{String(listing.manifest.transport)}</code>], ['Capabilities', String(listing.manifest.capabilities ?? '')], ['Checksum', <code>{listing.checksum}</code>], ['Readback', String(listing.manifest.readback ?? 'independent')]]} /><div className="button-row"><Button variant="primary" onClick={() => void activate(listing.id)}>Activate for workspace<ArrowRight size={14} /></Button>{access?.state === 'active' && <Button onClick={() => navigate('workspace-handoff')}>Open Workbench<ArrowRight size={14} /></Button>}</div></article>})}</div></Panel>
    <Panel title="Onboarding sequence" meta="Publication → Approval → Registry readback → Tenant activation → Authorized binding → Workbench"><div className="next-step-card"><span>01</span><div><h3>Approve before use</h3><p>Publication makes the connector or plugin discoverable. It does not make it installable, authorized, or executable. Activation happens after independent readback and uses the persisted tenant binding.</p></div></div></Panel>
    {publishOpen && <Modal title="Publish connector or plugin" description="Create an immutable publication proposal. Approval and registry readback are required before tenant activation." onClose={() => setPublishOpen(false)} footer={<><Button onClick={() => setPublishOpen(false)}>Cancel</Button><Button variant="primary" type="submit" form="publish-listing"><ShieldCheck size={14} />Freeze publication</Button></>}><form id="publish-listing" onSubmit={publish}><Field label="Provider ID"><input value={providerId} onChange={event => setProviderId(event.target.value)} required /></Field><Field label="Version"><input value={version} onChange={event => setVersion(event.target.value)} required pattern="[0-9]+\.[0-9]+\.[0-9]+" /></Field><Field label="Manifest"><textarea value={JSON.stringify({ transport: 'mcp', capabilities: ['prepare_action', 'approve_action', 'get_entity_detail'], readback: 'independent' }, null, 2)} readOnly rows={6} /></Field>{error && <Notice tone="warning">{error}</Notice>}<Notice>Checksums bind the manifest. A changed manifest requires a new version and a new approval.</Notice></form></Modal>}
  </div>
}
