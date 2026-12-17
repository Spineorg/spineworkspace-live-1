import { Hono } from 'hono'
import { getCompiledIndex, getCompiledProfile, isRuntimeProfile } from '../services/marketplace'
import { workbenchCors } from '../lib/workbench-cors'
import { runtimeProfiles, type CompiledListing, type RuntimeProfile } from '../../contracts/platform'
import companionCollectionsJson from '../../contracts/marketplace-companion-collections.json'

type CompanionEntry = {
  id: string
  name: string
  market: string
  kind: 'claude' | 'domain' | 'setup'
  availability: string
  routes: string[]
  description?: string
  category?: string
  tags?: string[]
  evidence: { level: number; predicates: string[]; evaluatedAt: string }
  runtimeGate: { requiredLevel: number; requiredPredicates: string[] }
  sourceRecordUrl: string
}

type CompanionBundle = {
  version: string
  source: { repository: string; revision: string; liveStatusEvaluatedAt: string; checksums: Record<string, string> }
  counts: { claude: number; domain: number; setup: number }
  collections: { claude: CompanionEntry[]; domain: CompanionEntry[]; setup: CompanionEntry[] }
}

const companions = companionCollectionsJson as CompanionBundle

const CATEGORY_ORDER = [
  'mcp',
  'capability',
  'connector',
  'plugin',
  'skill',
  'workflow',
  'agent',
  'package',
  'service',
  'provider',
  'model',
  'claude',
  'domain',
  'setup',
] as const

const KIND_LABELS: Record<string, string> = {
  all: 'All listings',
  mcp: 'MCP registry',
  capability: 'MCP tools',
  connector: 'Connectors',
  plugin: 'AI hosts & plugins',
  skill: 'Skills',
  workflow: 'Workflows',
  agent: 'Agents',
  package: 'Packages',
  service: 'Services',
  provider: 'AI providers',
  model: 'AI models',
  claude: 'Claude plugins',
  domain: 'Domain packs',
  setup: 'Distribution',
}

const SOURCE_REPO = 'https://github.com/Spineorg/spine-marketplace/blob/main'

function isInstallable(listing: { availability: string; evidence: { level: number; predicates: string[] }; runtimeGate: { requiredLevel: number; requiredPredicates: string[] } }): boolean {
  const levelOk = listing.evidence.level >= listing.runtimeGate.requiredLevel
  const predicates = new Set(listing.evidence.predicates)
  const predicatesOk = listing.runtimeGate.requiredPredicates.every(req => predicates.has(req))
  return listing.availability === 'available' && levelOk && predicatesOk
}

function defaultSourceRecordUrl(listing: Pick<CompiledListing, 'market'>): string {
  const folder = listing.market === 'internal' ? 'marketplace/internal' : 'marketplace/external'
  return `${SOURCE_REPO}/${folder}`
}

function formatCatalogItem(listing: CompiledListing | CompanionEntry) {
  const installable = isInstallable(listing)
  const sourceRecordUrl = 'sourceRecordUrl' in listing ? listing.sourceRecordUrl : defaultSourceRecordUrl(listing)
  return {
    ...listing,
    kindLabel: KIND_LABELS[listing.kind] ?? listing.kind,
    installable,
    statusLabel: installable ? 'Installable (runtime checks required)' : 'Catalogue only · Installation unavailable',
    sourceRecordUrl,
  }
}

function isCompanionKind(kind: string): kind is 'claude' | 'domain' | 'setup' {
  return kind === 'claude' || kind === 'domain' || kind === 'setup'
}

export const marketplaceCatalogRoutes = new Hono()

marketplaceCatalogRoutes.use('*', workbenchCors)

marketplaceCatalogRoutes.get('/', c => {
  const rawProfile = c.req.query('profile') ?? 'development'
  if (!isRuntimeProfile(rawProfile)) {
    return c.json({ state: 'invalid_params', reason: 'invalid_profile', allowed: runtimeProfiles }, 400)
  }
  const compiled = getCompiledProfile(rawProfile)
  const kind = (c.req.query('kind') ?? 'all').trim().toLowerCase()
  const market = (c.req.query('market') ?? 'all').trim().toLowerCase()
  const availability = (c.req.query('availability') ?? 'all').trim().toLowerCase()
  const q = (c.req.query('q') ?? '').trim().toLowerCase()
  const page = Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1)
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(c.req.query('pageSize') ?? '24', 10) || 24))

  const sourceList: (CompiledListing | CompanionEntry)[] = isCompanionKind(kind)
    ? companions.collections[kind]
    : compiled.packages

  const filtered = sourceList.filter(item => {
    if (kind !== 'all' && !isCompanionKind(kind) && item.kind !== kind) return false
    if (market !== 'all' && item.market !== market) return false
    if (availability !== 'all' && item.availability !== availability) return false
    if (q) {
      const desc = 'description' in item && item.description ? item.description : ''
      const tags = 'tags' in item && item.tags ? item.tags.join(' ') : ''
      const haystack = `${item.id} ${item.name} ${item.kind} ${item.market} ${item.routes.join(' ')} ${desc} ${tags}`.toLowerCase()
      if (!haystack.includes(q)) return false
    }
    return true
  })

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const clampedPage = Math.min(page, totalPages)
  const offset = (clampedPage - 1) * pageSize
  const items = filtered.slice(offset, offset + pageSize).map(formatCatalogItem)

  const countsByTab: Record<string, number> = {
    ...compiled.counts.byKind,
    claude: companions.counts.claude,
    domain: companions.counts.domain,
    setup: companions.counts.setup,
  }

  const categories = [
    { id: 'all', label: KIND_LABELS.all, count: compiled.counts.discoverable },
    ...CATEGORY_ORDER.map(id => ({
      id,
      label: KIND_LABELS[id],
      count: countsByTab[id] ?? 0,
    })),
  ]

  return c.json({
    state: 'declared',
    plane: compiled.plane,
    profile: rawProfile,
    source: compiled.source,
    checksum: compiled.checksum,
    authority: compiled.authority,
    counts: {
      ...compiled.counts,
      byKind: countsByTab,
    },
    categories,
    filteredTotal: filtered.length,
    page: clampedPage,
    pageSize,
    totalPages,
    items,
    index: getCompiledIndex(),
    note: 'A listed route does not grant tenant access. A published catalog is not a live MCP connection or tenant activation.',
  })
})

marketplaceCatalogRoutes.get('/export', c => {
  const rawProfile = c.req.query('profile') ?? 'development'
  if (!isRuntimeProfile(rawProfile)) {
    return c.json({ state: 'invalid_params', reason: 'invalid_profile', allowed: runtimeProfiles }, 400)
  }
  const compiled = getCompiledProfile(rawProfile)
  c.header('content-disposition', `attachment; filename="spine-marketplace-catalog-${rawProfile}.json"`)
  c.header('cache-control', 'no-store')
  return c.json({
    ...compiled,
    companions: {
      version: companions.version,
      source: companions.source,
      counts: companions.counts,
    },
  })
})

marketplaceCatalogRoutes.get('/:id', c => {
  const id = c.req.param('id')
  const rawProfile = c.req.query('profile') ?? 'development'
  if (!isRuntimeProfile(rawProfile)) {
    return c.json({ state: 'invalid_params', reason: 'invalid_profile', allowed: runtimeProfiles }, 400)
  }

  const matchingProfiles: RuntimeProfile[] = []
  let primary: CompiledListing | CompanionEntry | null = null
  for (const profile of runtimeProfiles) {
    const found = getCompiledProfile(profile).packages.find(entry => entry.id === id)
    if (found) {
      matchingProfiles.push(profile)
      if (profile === rawProfile || !primary) primary = found
    }
  }

  if (!primary) {
    for (const key of ['claude', 'domain', 'setup'] as const) {
      const found = companions.collections[key].find(entry => entry.id === id)
      if (found) {
        primary = found
        matchingProfiles.push(...runtimeProfiles)
        break
      }
    }
  }

  if (!primary) {
    return c.json({ state: 'not_found', reason: 'listing_not_found' }, 404)
  }

  const formatted = formatCatalogItem(primary)
  const routeSet = new Set(primary.routes)
  const searchPool: (CompiledListing | CompanionEntry)[] = isCompanionKind(primary.kind)
    ? companions.collections[primary.kind]
    : getCompiledProfile(rawProfile).packages

  const related = searchPool
    .filter(entry => entry.id !== primary!.id && (entry.kind === primary!.kind || entry.routes.some(r => routeSet.has(r))))
    .slice(0, 8)
    .map(entry => ({
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      kindLabel: KIND_LABELS[entry.kind] ?? entry.kind,
      availability: entry.availability,
    }))

  return c.json({
    state: 'declared',
    profile: rawProfile,
    profiles: matchingProfiles,
    item: formatted,
    related,
    authority: { installationGranted: false, executionGranted: false },
    note: 'Catalogue listing only. Installation unavailable. A published catalog is not a live MCP connection or tenant activation.',
  })
})
