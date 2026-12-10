import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { developmentOrganizationEvents, developmentOrganizationProfile } from '../../../contracts/organization-memory-seed'
import { replitOrganizationMemoryEvents, replitOrganizationProfiles } from './replit-schema'

export async function seedReplitDatabase() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required for Replit seed')
  const client = postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false })
  const db = drizzle(client)
  try {
    await db.insert(replitOrganizationProfiles).values({
      id: `${developmentOrganizationProfile.tenantId}:${developmentOrganizationProfile.workspaceId}`,
      tenantId: developmentOrganizationProfile.tenantId,
      workspaceId: developmentOrganizationProfile.workspaceId,
      organization: developmentOrganizationProfile.organization,
      businessModel: developmentOrganizationProfile.businessModel,
      industry: developmentOrganizationProfile.industry,
      role: developmentOrganizationProfile.role,
      objectives: developmentOrganizationProfile.objectives,
      applications: developmentOrganizationProfile.applications,
    }).onConflictDoNothing({ target: replitOrganizationProfiles.id })
    for (const event of developmentOrganizationEvents) {
      await db.insert(replitOrganizationMemoryEvents).values({
        id: event.id,
        tenantId: developmentOrganizationProfile.tenantId,
        workspaceId: developmentOrganizationProfile.workspaceId,
        revision: event.revision,
        eventType: event.eventType,
        providerId: event.providerId,
        connectionId: event.connectionId,
        evidence: event.evidence,
        correlationId: event.correlationId,
        planHash: event.planHash,
        payload: event.payload,
        occurredAt: new Date(event.occurredAt),
      }).onConflictDoNothing({ target: replitOrganizationMemoryEvents.id })
    }
    return { seeded: true, engine: 'postgresql', organization: developmentOrganizationProfile.organization, events: developmentOrganizationEvents.length }
  } finally {
    await client.end()
  }
}

if (process.env.RUN_DB_SEED === '1') {
  seedReplitDatabase().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1 })
}
