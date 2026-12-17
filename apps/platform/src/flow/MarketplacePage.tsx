import { useDeferredValue, useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Download, ExternalLink, Lock, Plus, Rocket, Search, ShieldCheck, X } from 'lucide-react'
import { useFlow } from './context'
import { Button, DefinitionList, Field, Modal, Notice, PageHeader, Panel, Pill } from './ui'
import { getSessionToken } from '../providers/auth'
import { workbenchPlatformUrl } from '../workbench/api-origin'
import { toProposal } from './execution'
import type { GovernedActionPlan, MarketplaceListing, TenantInstallation } from '../../../../contracts/governed-execution'
import type { RuntimeProfile } from '../../contracts/platform'

type WorkspaceAccess = { state: 'active' | 'activation_required'; destination: string; installation: TenantInstallation | null }

type CatalogCategory = { id: string; label: string; count: number }

type CatalogItem = {
  id: string
  name: string
  market: string
  kind: string
  kindLabel: string
  availability: string
  routes: string[]
  description?: string
  evidence: { level: number; predicates: string[]; proofs?: string[]; evaluatedAt: string }
  runtimeGate: { requiredLevel: number; requiredPredicates: string[] }
  installable: boolean
  statusLabel: string
  sourceRecordUrl: string
}

type CatalogResponse = {
  state: 'declared'
  profile: RuntimeProfile
  source: { revision: string; liveStatusEvaluatedAt: string }
  checksum: string
  counts: { discoverable: number; installableByCurrentEvidence: number; byKind: Record<string, number> }
  categories: CatalogCategory[]
  filteredTotal: number
  page: number
  pageSize: number
  totalPages: number
  items: CatalogItem[]
  note: string
}

type CatalogDetailResponse = {
  state: 'declared'
  profile: RuntimeProfile
  profiles: RuntimeProfile[]
  item: CatalogItem
  related: { id: string; name: string; kind: string; kindLabel: string; availability: string }[]
  note: string
}

const PROFILE_LABELS: Record<RuntimeProfile, string> = {
  development: 'Developer',
  customer_zero: 'Customer Zero',
  external: 'External customer',
}

function readHashQuery() {
  if (typeof window === 'undefined') return new URLSearchParams()
  const hash = window.location.hash || ''
  const idx = hash.indexOf('?')
  return idx >= 0 ? new URLSearchParams(hash.slice(idx + 1)) : new URLSearchParams()
}

function buildMarketplaceHref(params: { profile: RuntimeProfile; kind: string; item?: string | null; q?: string }) {
  const qs = new URLSearchParams()
  if (params.profile !== 'development') qs.set('profile', params.profile)
  if (params.kind !== 'all') qs.set('kind', params.kind)
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.item) qs.set('item', params.item)
  const query = qs.toString()
  return `#/platform/mcp-marketplace${query ? `?${query}` : ''}`
}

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
  const [activeTab, setActiveTab] = useState<'catalog' | 'tenant'>('catalog')

  const initialQuery = readHashQuery()
  const initialProfile = initialQuery.get('profile')
  const [profile, setProfile] = useState<RuntimeProfile>(
    initialProfile === 'customer_zero' || initialProfile === 'external' ? initialProfile : 'development',
  )
  const [kind, setKind] = useState<string>(initialQuery.get('kind') || 'all')
  const [availability, setAvailability] = useState<string>('all')
  const [searchInput, setSearchInput] = useState<string>(initialQuery.get('q') || '')
  const deferredSearch = useDeferredValue(searchInput)
  const [page, setPage] = useState<number>(1)
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null)
  const [catalogError, setCatalogError] = useState<string>('')
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true)
  const [selectedId, setSelectedId] = useState<string | null>(initialQuery.get('item'))
  const [detail, setDetail] = useState<CatalogDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState<boolean>(false)

  // Tenant publication & activation state
  const [listings, setListings] = useState<MarketplaceListing[]>([])
  const [accessByListing, setAccessByListing] = useState<Record<string, WorkspaceAccess>>({})
  const [publishOpen, setPublishOpen] = useState(false)
  const [providerId, setProviderId] = useState('salesforce')
  const [version, setVersion] = useState('1.1.0')
  const [error, setError] = useState('')

  useEffect(() => {
    const syncFromHash = () => {
      const qs = readHashQuery()
      const p = qs.get('profile')
      if (p === 'development' || p === 'customer_zero' || p === 'external') setProfile(p)
      const k = qs.get('kind')
      if (k) setKind(k)
      const item = qs.get('item')
      setSelectedId(item)
    }
    window.addEventListener('hashchange', syncFromHash)
    return () => window.removeEventListener('hashchange', syncFromHash)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({
      profile,
      kind,
      availability,
      page: String(page),
      pageSize: '24',
    })
    if (deferredSearch.trim()) params.set('q', deferredSearch.trim())
    setCatalogLoading(true)
    fetch(`${workbenchPlatformUrl}/api/marketplace-catalog?${params.toString()}`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async response => {
        if (!response.ok) throw new Error('catalog_unavailable')
        const payload = await response.json() as CatalogResponse
        setCatalog(payload)
        setCatalogError('')
      })
      .catch(err => {
        if ((err as { name?: string })?.name === 'AbortError') return
        setCatalogError('Public marketplace catalogue could not be loaded.')
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false)
      })
    return () => controller.abort()
  }, [profile, kind, availability, deferredSearch, page])

  useEffect(() => {
    if (!selectedId) { setDetail(null); return }
    const controller = new AbortController()
    setDetailLoading(true)
    fetch(`${workbenchPlatformUrl}/api/marketplace-catalog/${encodeURIComponent(selectedId)}?profile=${encodeURIComponent(profile)}`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async response => {
        if (!response.ok) throw new Error('detail_unavailable')
        setDetail(await response.json() as CatalogDetailResponse)
      })
      .catch(err => {
        if ((err as { name?: string })?.name === 'AbortError') return
        setDetail(null)
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false)
      })
    return () => controller.abort()
  }, [selectedId, profile])

  useEffect(() => {
    const loadTenant = async () => {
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
    void loadTenant().catch(() => setError('Marketplace registry or workspace access could not be observed.'))
  }, [])

  const selectItem = (id: string | null) => {
    setSelectedId(id)
    const nextHref = buildMarketplaceHref({ profile, kind, item: id, q: searchInput })
    if (typeof window !== 'undefined' && window.location.hash !== nextHref) {
      window.history.replaceState(null, '', nextHref)
    }
  }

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
  const totalDiscoverable = catalog?.counts.discoverable ?? 1083
  const totalInstallable = catalog?.counts.installableByCurrentEvidence ?? 0
  const rangeStart = catalog && catalog.filteredTotal > 0 ? (catalog.page - 1) * catalog.pageSize + 1 : 0
  const rangeEnd = catalog ? Math.min(catalog.page * catalog.pageSize, catalog.filteredTotal) : 0
  const exportUrl = `${workbenchPlatformUrl}/api/marketplace-catalog/export?profile=${encodeURIComponent(profile)}`

  return (
    <div className="flow-page">
      <PageHeader
        eyebrow="Public catalogue · Spine Platform"
        title="Marketplace"
        description="Explore the MCP registry, connectors, skills, workflows, AI providers, models, Claude plugins, domain packs, and distribution packages. Open any entry to see its source, access profiles, and runtime gate."
        actions={
          <Button variant="primary" onClick={() => setPublishOpen(true)}>
            <Plus size={15} />Publish connector or plugin
          </Button>
        }
      />

      <div className="button-row" role="tablist" aria-label="Marketplace views">
        <Button
          variant={activeTab === 'catalog' ? 'primary' : 'secondary'}
          onClick={() => setActiveTab('catalog')}
        >
          Public Catalogue ({totalDiscoverable.toLocaleString()})
        </Button>
        <Button
          variant={activeTab === 'tenant' ? 'primary' : 'secondary'}
          onClick={() => setActiveTab('tenant')}
        >
          Tenant Publication & Activation ({listings.length})
        </Button>
      </div>

      {activeTab === 'catalog' ? (
        <>
          <section
            style={{
              background: '#13233D',
              color: '#FFFFFF',
              borderRadius: '12px',
              padding: '20px 24px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                {totalDiscoverable.toLocaleString()} listings · {totalInstallable} installable
              </h2>
              <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#D3E1F5' }}>
                Evidence snapshot · {catalog?.source.liveStatusEvaluatedAt ? new Date(catalog.source.liveStatusEvaluatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '2 December 2026'}. A listed route does not grant tenant access.
              </p>
            </div>
            <a
              href={exportUrl}
              download={`spine-marketplace-catalog-${profile}.json`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                background: '#FFFFFF',
                color: '#13233D',
                padding: '9px 16px',
                borderRadius: '8px',
                fontWeight: 600,
                fontSize: '13px',
                textDecoration: 'none',
              }}
            >
              <Download size={14} />Download catalogue JSON
            </a>
          </section>

          {catalogError ? <Notice tone="warning">{catalogError}</Notice> : null}

          <Panel title="Collections" meta={`Profile: ${PROFILE_LABELS[profile]} · 15 Atlas collections · Compile-time discovery projection`}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }} role="tablist" aria-label="Marketplace categories">
              {(catalog?.categories ?? []).map(cat => (
                <Button
                  key={cat.id}
                  role="tab"
                  aria-selected={kind === cat.id}
                  variant={kind === cat.id ? 'primary' : 'secondary'}
                  onClick={() => { setKind(cat.id); setPage(1) }}
                >
                  {cat.label} {cat.count.toLocaleString()}
                </Button>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 2fr) minmax(150px, 1fr) minmax(150px, 1fr) auto', gap: '10px', alignItems: 'center', marginBottom: '14px' }}>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#53657C' }} />
                <input
                  type="search"
                  aria-label="Search this collection"
                  placeholder="Search this collection…"
                  value={searchInput}
                  onChange={e => { setSearchInput(e.target.value); setPage(1) }}
                  style={{ width: '100%', paddingLeft: '32px' }}
                />
              </div>
              <select
                aria-label="Discovery profile"
                value={profile}
                onChange={e => { setProfile(e.target.value as RuntimeProfile); setPage(1) }}
              >
                <option value="development">Developer</option>
                <option value="customer_zero">Customer Zero</option>
                <option value="external">External customer</option>
              </select>
              <select
                aria-label="Availability filter"
                value={availability}
                onChange={e => { setAvailability(e.target.value); setPage(1) }}
              >
                <option value="all">All availability</option>
                <option value="available">Route listed</option>
                <option value="not_available_yet">Not available yet</option>
              </select>
              <Button onClick={() => { setKind('all'); setAvailability('all'); setSearchInput(''); setPage(1); selectItem(null) }}>
                Clear filters
              </Button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', fontSize: '13px', color: '#425466' }}>
              <span>
                {catalogLoading
                  ? 'Loading catalogue…'
                  : catalog && catalog.filteredTotal > 0
                    ? `${rangeStart}–${rangeEnd} of ${catalog.filteredTotal.toLocaleString()}`
                    : 'No matching listings'}
              </span>
              {catalog && catalog.totalPages > 1 ? (
                <div className="button-row">
                  <Button disabled={catalog.page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</Button>
                  <span style={{ alignSelf: 'center' }}>Page {catalog.page} of {catalog.totalPages}</span>
                  <Button disabled={catalog.page >= catalog.totalPages} onClick={() => setPage(p => Math.min(catalog.totalPages, p + 1))}>Next</Button>
                </div>
              ) : null}
            </div>

            <div className="connector-grid">
              {(catalog?.items ?? []).map(item => {
                const itemHref = buildMarketplaceHref({ profile, kind, item: item.id, q: searchInput })
                return (
                  <a
                    key={item.id}
                    href={itemHref}
                    className="connector-card"
                    style={{
                      display: 'block',
                      textDecoration: 'none',
                      color: 'inherit',
                      borderColor: selectedId === item.id ? '#205BDD' : undefined,
                      background: selectedId === item.id ? '#E7F0FF' : undefined,
                    }}
                    onClick={e => { e.preventDefault(); selectItem(item.id) }}
                  >
                    <div className="provider-heading">
                      <div>
                        <h2>{item.name}</h2>
                        <p>{item.market} · {item.availability === 'available' ? 'Route listed' : 'Not available yet'}</p>
                      </div>
                      <Pill>{item.kindLabel}</Pill>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#53657C' }}>
                      <span>{item.routes.length > 0 ? item.routes.join(' · ') : 'No runtime route'}</span>
                      <span>L{item.evidence.level} / L{item.runtimeGate.requiredLevel}</span>
                    </div>
                  </a>
                )
              })}
            </div>
          </Panel>

          {selectedId ? (
            <Panel
              title={detail?.item.name ?? selectedId}
              meta={detail ? `${detail.item.kindLabel} · ${detail.item.statusLabel}` : 'Loading listing details…'}
            >
              {detailLoading ? (
                <p>Loading listing evidence…</p>
              ) : detail ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                    <div className="button-row">
                      <Pill>{detail.item.statusLabel}</Pill>
                      <Button disabled aria-disabled="true" title="Installation requires live evidence and Platform tenant authorization">
                        <Lock size={13} />Installation unavailable
                      </Button>
                    </div>
                    <Button onClick={() => selectItem(null)}><X size={14} />Close detail</Button>
                  </div>
                  {detail.item.description ? <p style={{ margin: '0 0 12px', color: '#425466' }}>{detail.item.description}</p> : null}
                  <DefinitionList
                    items={[
                      ['Listing ID', <code>{detail.item.id}</code>],
                      ['Category', detail.item.kindLabel],
                      ['Market', detail.item.market],
                      ['Profiles', detail.profiles.map(p => PROFILE_LABELS[p]).join(' · ')],
                      ['Availability', detail.item.availability],
                      ['Routes', detail.item.routes.length > 0 ? detail.item.routes.join(' · ') : 'None declared'],
                      ['Evidence level', `Level ${detail.item.evidence.level} (requires Level ${detail.item.runtimeGate.requiredLevel})`],
                      ['Required predicates', detail.item.runtimeGate.requiredPredicates.join(', ') || 'None'],
                      [
                        'Source record',
                        <a key="src" href={detail.item.sourceRecordUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          Spineorg/spine-marketplace <ExternalLink size={12} />
                        </a>,
                      ],
                    ]}
                  />
                  <Notice>{detail.note}</Notice>
                  {detail.related.length > 0 ? (
                    <div style={{ marginTop: '12px' }}>
                      <h3 style={{ fontSize: '13px', margin: '0 0 8px' }}>Related entries</h3>
                      <div className="button-row" style={{ flexWrap: 'wrap' }}>
                        {detail.related.map(rel => (
                          <Button key={rel.id} onClick={() => selectItem(rel.id)}>
                            {rel.name} · {rel.kindLabel}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <Notice tone="warning">Listing detail could not be loaded.</Notice>
              )}
            </Panel>
          ) : null}
        </>
      ) : (
        <>
          <Notice title="Publication is not execution authority">Users onboard from the marketplace. Publication makes the listing discoverable. Activation requires a separate approved plan, authorized binding, and independent readback.</Notice>
          {error ? <Notice tone="warning">{error}</Notice> : null}
          <div className="workspace-context-banner"><div><Rocket size={18} /><span><strong>Onboarding destination</strong><small>{activeCount > 0 ? `${activeCount} active installation${activeCount === 1 ? '' : 's'} · Workbench access is listing-specific` : 'Activation required before Workbench access'}</small></span></div><Pill>{activeCount > 0 ? `${activeCount} active` : 'activation required'}</Pill></div>
          <Panel title="Published registry" meta={`${listings.length} immutable published listings`}><div className="connector-grid">{listings.map(listing => { const access = accessByListing[listing.id]; return <article className="connector-card" key={listing.id}><div className="provider-heading"><div><h2>{listing.providerId}</h2><p>v{listing.version} · {listing.evidence}</p></div><Pill>{listing.state}</Pill></div><DefinitionList items={[["Transport", <code>{String(listing.manifest.transport)}</code>], ['Capabilities', String(listing.manifest.capabilities ?? '')], ['Checksum', <code>{listing.checksum}</code>], ['Readback', String(listing.manifest.readback ?? 'independent')]]} /><div className="button-row"><Button variant="primary" onClick={() => void activate(listing.id)}>Activate for workspace<ArrowRight size={14} /></Button>{access?.state === 'active' ? <Button onClick={() => navigate('workspace-handoff')}>Open Workbench<ArrowRight size={14} /></Button> : null}</div></article>})}</div></Panel>
          <Panel title="Onboarding sequence" meta="Publication → Approval → Registry readback → Tenant activation → Authorized binding → Workbench"><div className="next-step-card"><span>01</span><div><h3>Approve before use</h3><p>Publication makes the connector or plugin discoverable. It does not make it installable, authorized, or executable. Activation happens after independent readback and uses the persisted tenant binding.</p></div></div></Panel>
        </>
      )}

      {publishOpen ? <Modal title="Publish connector or plugin" description="Create an immutable publication proposal. Approval and registry readback are required before tenant activation." onClose={() => setPublishOpen(false)} footer={<><Button onClick={() => setPublishOpen(false)}>Cancel</Button><Button variant="primary" type="submit" form="publish-listing"><ShieldCheck size={14} />Freeze publication</Button></>}><form id="publish-listing" onSubmit={publish}><Field label="Provider ID"><input value={providerId} onChange={event => setProviderId(event.target.value)} required /></Field><Field label="Version"><input value={version} onChange={event => setVersion(event.target.value)} required pattern="[0-9]+\.[0-9]+\.[0-9]+" /></Field><Field label="Manifest"><textarea value={JSON.stringify({ transport: 'mcp', capabilities: ['prepare_action', 'approve_action', 'get_entity_detail'], readback: 'independent' }, null, 2)} readOnly rows={6} /></Field>{error ? <Notice tone="warning">{error}</Notice> : null}<Notice>Checksums bind the manifest. A changed manifest requires a new version and a new approval.</Notice></form></Modal> : null}
    </div>
  )
}
