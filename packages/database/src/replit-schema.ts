import { integer, jsonb, pgTable, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core'

export const replitOrganizationProfiles = pgTable('organization_profiles', {
  id: varchar('id', { length: 160 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  organization: varchar('organization', { length: 160 }).notNull(),
  businessModel: varchar('business_model', { length: 16 }).notNull(),
  industry: varchar('industry', { length: 120 }).notNull(),
  role: varchar('role', { length: 96 }).notNull(),
  objectives: jsonb('objectives').notNull(),
  applications: jsonb('applications').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const replitOrganizationMemoryEvents = pgTable('organization_memory_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  revision: integer('revision').notNull(),
  eventType: varchar('event_type', { length: 48 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  connectionId: varchar('connection_id', { length: 96 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }).notNull(),
  payload: jsonb('payload').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  scopeRevision: uniqueIndex('organization_memory_scope_revision').on(table.tenantId, table.workspaceId, table.revision),
  scopeProvider: uniqueIndex('organization_memory_scope_provider').on(table.tenantId, table.workspaceId, table.providerId, table.revision),
}))
