import { and, asc, eq } from 'drizzle-orm'
import { drizzle as drizzleMysql, type MySql2Database } from 'drizzle-orm/mysql2'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { createPool, type Pool } from 'mysql2/promise'
import postgres from 'postgres'
import { marketplaceListings, tenantInstallations } from './schema'
import { replitMarketplaceListings, replitTenantInstallations } from './replit-schema'
import type { MarketplaceListing, TenantInstallation } from '../../../contracts/governed-execution'

export type MarketplaceRegistryStore = {
  kind: 'memory' | 'mysql' | 'postgres'
  publishListing: (listing: MarketplaceListing) => Promise<MarketplaceListing>
  getListing: (id: string) => Promise<MarketplaceListing | null>
  listListings: () => Promise<MarketplaceListing[]>
  putInstallation: (installation: TenantInstallation) => Promise<TenantInstallation>
  getInstallation: (tenantId: string, workspaceId: string, listingId: string) => Promise<TenantInstallation | null>
  listInstallations: (tenantId: string, workspaceId: string) => Promise<TenantInstallation[]>
}

const previewListing: MarketplaceListing = {
  id: 'salesforce', providerId: 'salesforce', version: '1.0.0',
  manifest: { transport: 'mcp', capabilities: ['prepare_action', 'approve_action', 'get_entity_detail'], readback: 'independent' },
  checksum: 'sha256:marketplace-salesforce-v1', state: 'published', evidence: 'development_sample', publishedAt: '2026-12-10T00:00:00Z',
}
const previewInstallation: TenantInstallation = {
  id: 'tenant-development:workspace-development:salesforce', tenantId: 'tenant-development', workspaceId: 'workspace-development', listingId: 'salesforce', bindingId: 'conn_salesforce_revenue', state: 'activation_required', planHash: null, activatedAt: null,
}
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : String(value)
const samePublication = (left: MarketplaceListing, right: MarketplaceListing) => left.providerId === right.providerId && left.version === right.version && left.checksum === right.checksum && JSON.stringify(left.manifest) === JSON.stringify(right.manifest)
type ListingRow = Omit<MarketplaceListing, 'manifest' | 'publishedAt' | 'state' | 'evidence'> & { manifest: unknown; publishedAt: unknown; state: string; evidence: string }
type InstallationRow = Omit<TenantInstallation, 'state' | 'activatedAt'> & { state: string; activatedAt: unknown }
function listingFromRow(row: ListingRow): MarketplaceListing {
  if (!row.manifest || typeof row.manifest !== 'object' || Array.isArray(row.manifest)) throw new Error('marketplace_manifest_invalid')
  return { ...row, manifest: row.manifest as Record<string, unknown>, state: row.state as MarketplaceListing['state'], evidence: row.evidence as MarketplaceListing['evidence'], publishedAt: iso(row.publishedAt) }
}
function installationFromRow(row: InstallationRow): TenantInstallation {
  return { ...row, state: row.state as TenantInstallation['state'], activatedAt: row.activatedAt ? iso(row.activatedAt) : null }
}

class MemoryMarketplaceRegistryStore implements MarketplaceRegistryStore {
  readonly kind = 'memory' as const
  private readonly listings = new Map<string, MarketplaceListing>([[previewListing.id, { ...previewListing }]])
  private readonly installations = new Map<string, TenantInstallation>([[previewInstallation.id, { ...previewInstallation }]])

  reset() {
    this.listings.clear()
    this.listings.set(previewListing.id, { ...previewListing })
    this.installations.clear()
    this.installations.set(previewInstallation.id, { ...previewInstallation })
  }

  async publishListing(listing: MarketplaceListing) {
    const existing = this.listings.get(listing.id)
    if (existing) {
      if (!samePublication(existing, listing)) throw new Error('listing_version_exists')
      return { ...existing }
    }
    this.listings.set(listing.id, { ...listing })
    return { ...listing }
  }
  async getListing(id: string) { return this.listings.get(id) ? { ...this.listings.get(id)! } : null }
  async listListings() { return [...this.listings.values()].map(listing => ({ ...listing })) }
  async putInstallation(installation: TenantInstallation) {
    this.installations.set(installation.id, { ...installation })
    return { ...installation }
  }
  async getInstallation(tenantId: string, workspaceId: string, listingId: string) {
    const id = `${tenantId}:${workspaceId}:${listingId}`
    return this.installations.get(id) ? { ...this.installations.get(id)! } : null
  }
  async listInstallations(tenantId: string, workspaceId: string) {
    return [...this.installations.values()].filter(item => item.tenantId === tenantId && item.workspaceId === workspaceId).map(item => ({ ...item }))
  }
}

const previewStore = new MemoryMarketplaceRegistryStore()
export function resetMarketplacePreview() { previewStore.reset() }

class MysqlMarketplaceRegistryStore implements MarketplaceRegistryStore {
  readonly kind = 'mysql' as const
  private readonly db: MySql2Database
  constructor(pool: Pool) { this.db = drizzleMysql(pool) }

  async publishListing(listing: MarketplaceListing) {
    const existing = await this.getListing(listing.id)
    if (existing) {
      if (!samePublication(existing, listing)) throw new Error('listing_version_exists')
      return existing
    }
    await this.db.insert(marketplaceListings).values({ ...listing, publishedAt: new Date(listing.publishedAt) })
    return listing
  }
  async getListing(id: string) {
    const rows = await this.db.select().from(marketplaceListings).where(eq(marketplaceListings.id, id)).limit(1)
    return rows[0] ? listingFromRow(rows[0]) : null
  }
  async listListings() {
    const rows = await this.db.select().from(marketplaceListings).orderBy(asc(marketplaceListings.id))
    return rows.map(row => listingFromRow(row))
  }
  async putInstallation(installation: TenantInstallation) {
    await this.db.insert(tenantInstallations).values({ ...installation, activatedAt: installation.activatedAt ? new Date(installation.activatedAt) : null }).onDuplicateKeyUpdate({ set: { state: installation.state, planHash: installation.planHash, activatedAt: installation.activatedAt ? new Date(installation.activatedAt) : null, updatedAt: new Date() } })
    return installation
  }
  async getInstallation(tenantId: string, workspaceId: string, listingId: string) {
    const id = `${tenantId}:${workspaceId}:${listingId}`
    const rows = await this.db.select().from(tenantInstallations).where(and(eq(tenantInstallations.id, id), eq(tenantInstallations.tenantId, tenantId), eq(tenantInstallations.workspaceId, workspaceId))).limit(1)
    return rows[0] ? installationFromRow(rows[0]) : null
  }
  async listInstallations(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(tenantInstallations).where(and(eq(tenantInstallations.tenantId, tenantId), eq(tenantInstallations.workspaceId, workspaceId))).orderBy(asc(tenantInstallations.id))
    return rows.map(row => installationFromRow(row))
  }
}

class ReplitMarketplaceRegistryStore implements MarketplaceRegistryStore {
  readonly kind = 'postgres' as const
  private readonly db: PostgresJsDatabase
  constructor(client: postgres.Sql) { this.db = drizzlePostgres(client) }

  async publishListing(listing: MarketplaceListing) {
    const existing = await this.getListing(listing.id)
    if (existing) {
      if (!samePublication(existing, listing)) throw new Error('listing_version_exists')
      return existing
    }
    await this.db.insert(replitMarketplaceListings).values({ ...listing, publishedAt: new Date(listing.publishedAt) })
    return listing
  }
  async getListing(id: string) {
    const rows = await this.db.select().from(replitMarketplaceListings).where(eq(replitMarketplaceListings.id, id)).limit(1)
    return rows[0] ? listingFromRow(rows[0]) : null
  }
  async listListings() {
    const rows = await this.db.select().from(replitMarketplaceListings).orderBy(asc(replitMarketplaceListings.id))
    return rows.map(row => listingFromRow(row))
  }
  async putInstallation(installation: TenantInstallation) {
    await this.db.insert(replitTenantInstallations).values({ ...installation, activatedAt: installation.activatedAt ? new Date(installation.activatedAt) : null }).onConflictDoUpdate({ target: replitTenantInstallations.id, set: { state: installation.state, planHash: installation.planHash, activatedAt: installation.activatedAt ? new Date(installation.activatedAt) : null, updatedAt: new Date() } })
    return installation
  }
  async getInstallation(tenantId: string, workspaceId: string, listingId: string) {
    const id = `${tenantId}:${workspaceId}:${listingId}`
    const rows = await this.db.select().from(replitTenantInstallations).where(and(eq(replitTenantInstallations.id, id), eq(replitTenantInstallations.tenantId, tenantId), eq(replitTenantInstallations.workspaceId, workspaceId))).limit(1)
    return rows[0] ? installationFromRow(rows[0]) : null
  }
  async listInstallations(tenantId: string, workspaceId: string) {
    const rows = await this.db.select().from(replitTenantInstallations).where(and(eq(replitTenantInstallations.tenantId, tenantId), eq(replitTenantInstallations.workspaceId, workspaceId))).orderBy(asc(replitTenantInstallations.id))
    return rows.map(row => installationFromRow(row))
  }
}

const persistentStores = new Map<string, MarketplaceRegistryStore>()

export function createMarketplaceRegistryStore(): MarketplaceRegistryStore {
  const persistence = process.env.MARKETPLACE_REGISTRY_PERSISTENCE || 'auto'
  const url = process.env.DATABASE_URL || process.env.DEV_DATABASE_URL || ''
  if (persistence === 'memory' || (!url && process.env.NODE_ENV !== 'production')) {
    if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') throw new Error('marketplace_registry_persistent_store_required')
    return previewStore
  }
  if (!url) throw new Error('DATABASE_URL is required for marketplace registry persistence')
  const key = `${persistence}:${url}`
  const existing = persistentStores.get(key)
  if (existing) return existing
  let store: MarketplaceRegistryStore
  if (persistence === 'postgres' || url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    store = new ReplitMarketplaceRegistryStore(postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false }))
  } else {
    store = new MysqlMarketplaceRegistryStore(createPool({ uri: url, connectionLimit: 5, enableKeepAlive: true }))
  }
  persistentStores.set(key, store)
  return store
}
