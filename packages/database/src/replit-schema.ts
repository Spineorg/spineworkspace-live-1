import { integer, jsonb, pgTable, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core'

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


export const replitTenantConnectorBindings = pgTable('tenant_connector_bindings', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  subjectType: varchar('subject_type', { length: 16 }).notNull(),
  subjectId: varchar('subject_id', { length: 96 }).notNull(),
  transport: varchar('transport', { length: 32 }).notNull(),
  capabilityId: varchar('capability_id', { length: 120 }).notNull(),
  lifecycleStage: varchar('lifecycle_stage', { length: 32 }).notNull(),
  oauthCustody: varchar('oauth_custody', { length: 48 }).notNull(),
  credentialRef: varchar('credential_ref', { length: 240 }).notNull(),
  readbackState: varchar('readback_state', { length: 32 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const replitGovernedActionPlans = pgTable('governed_action_plans', {
  planHash: varchar('plan_hash', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  bindingId: varchar('binding_id', { length: 96 }).notNull(),
  capabilityId: varchar('capability_id', { length: 120 }).notNull(),
  operation: varchar('operation', { length: 120 }).notNull(),
  payload: jsonb('payload').notNull(),
  expectedState: jsonb('expected_state').notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  createdBy: varchar('created_by', { length: 96 }).notNull(),
  approvedBy: varchar('approved_by', { length: 96 }),
  auditReason: text('audit_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const replitSyncJournalEvents = pgTable('sync_journal_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  originEventId: varchar('origin_event_id', { length: 160 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  connectionId: varchar('connection_id', { length: 96 }).notNull(),
  direction: varchar('direction', { length: 16 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  originUnique: uniqueIndex('sync_journal_origin_unique').on(table.tenantId, table.workspaceId, table.providerId, table.connectionId, table.originEventId),
}))


export const replitExecutionReceipts = pgTable('execution_receipts', {
  id: varchar('id', { length: 96 }).primaryKey(),
  planHash: varchar('plan_hash', { length: 96 }).notNull(),
  provider: varchar('provider', { length: 80 }).notNull(),
  idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull().unique(),
  stage: varchar('stage', { length: 32 }).notNull().default('executing'),
  evidence: varchar('evidence', { length: 32 }).notNull().default('development_sample'),
  providerReceipt: jsonb('provider_receipt'),
  independentReadback: jsonb('independent_readback'),
  canonicalVersion: varchar('canonical_version', { length: 96 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
