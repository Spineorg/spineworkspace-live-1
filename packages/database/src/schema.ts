import { boolean, int, json, mysqlTable, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'

export const tenants = mysqlTable('tenants', {
  id: varchar('id', { length: 64 }).primaryKey(),
  slug: varchar('slug', { length: 80 }).notNull().unique(),
  name: varchar('name', { length: 160 }).notNull(),
  profile: varchar('profile', { length: 32 }).notNull(),
  environment: varchar('environment', { length: 16 }).notNull(),
  region: varchar('region', { length: 32 }).notNull().default('us'),
  residency: varchar('residency', { length: 32 }).notNull().default('default'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const workspaces = mysqlTable('workspaces', {
  id: varchar('id', { length: 64 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  slug: varchar('slug', { length: 80 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  environment: varchar('environment', { length: 16 }).notNull(),
  operatingProfile: varchar('operating_profile', { length: 80 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const principals = mysqlTable('principals', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  subjectType: varchar('subject_type', { length: 16 }).notNull(),
  subjectId: varchar('subject_id', { length: 96 }).notNull(),
  runtimeProfile: varchar('runtime_profile', { length: 32 }).notNull(),
  profileVerified: boolean('profile_verified').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const connectionRecords = mysqlTable('connection_records', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  subjectType: varchar('subject_type', { length: 16 }).notNull(),
  subjectId: varchar('subject_id', { length: 96 }).notNull(),
  lifecycleStage: varchar('lifecycle_stage', { length: 24 }).notNull().default('available'),
  oauthCustody: varchar('oauth_custody', { length: 32 }),
  readbackState: varchar('readback_state', { length: 32 }).notNull().default('not_observed'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const runtimeBindings = mysqlTable('runtime_bindings', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  principalId: varchar('principal_id', { length: 96 }).notNull(),
  listingId: varchar('listing_id', { length: 120 }).notNull(),
  state: varchar('state', { length: 32 }).notNull().default('evidence_required'),
  bound: boolean('bound').notNull().default(false),
  planHash: varchar('plan_hash', { length: 96 }),
  evidence: json('evidence'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const evidenceProofs = mysqlTable('evidence_proofs', {
  id: varchar('id', { length: 96 }).primaryKey(),
  listingId: varchar('listing_id', { length: 120 }).notNull(),
  level: int('level').notNull().default(1),
  predicates: json('predicates'),
  source: text('source'),
  observedAt: timestamp('observed_at'),
  expiresAt: timestamp('expires_at'),
  contractDrift: boolean('contract_drift').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const onboardingPlans = mysqlTable('onboarding_plans', {
  planHash: varchar('plan_hash', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  requestedProfile: varchar('requested_profile', { length: 32 }).notNull(),
  runtimeProfileVerified: boolean('runtime_profile_verified').notNull().default(false),
  state: varchar('state', { length: 32 }).notNull().default('plan_frozen'),
  plan: json('plan').notNull(),
  provisioned: boolean('provisioned').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const executionReceipts = mysqlTable('execution_receipts', {
  id: varchar('id', { length: 96 }).primaryKey(),
  planHash: varchar('plan_hash', { length: 96 }).notNull(),
  provider: varchar('provider', { length: 80 }).notNull(),
  idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull().unique(),
  stage: varchar('stage', { length: 32 }).notNull().default('executing'),
  providerReceipt: json('provider_receipt'),
  independentReadback: json('independent_readback'),
  canonicalVersion: varchar('canonical_version', { length: 96 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const auditEvents = mysqlTable('audit_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }),
  actor: varchar('actor', { length: 96 }).notNull(),
  action: varchar('action', { length: 120 }).notNull(),
  resource: varchar('resource', { length: 160 }).notNull(),
  outcome: varchar('outcome', { length: 120 }).notNull(),
  policyVersion: varchar('policy_version', { length: 64 }),
  retentionLock: boolean('retention_lock').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const modelRoutes = mysqlTable('model_routes', {
  id: varchar('id', { length: 96 }).primaryKey(),
  profile: varchar('profile', { length: 32 }).notNull(),
  taskClass: varchar('task_class', { length: 80 }).notNull(),
  primaryModel: varchar('primary_model', { length: 120 }).notNull(),
  fallbackModel: varchar('fallback_model', { length: 120 }),
  state: varchar('state', { length: 32 }).notNull().default('declared'),
  budgetMicros: int('budget_micros'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const agentRuns = mysqlTable('agent_runs', {
  id: varchar('id', { length: 96 }).primaryKey(),
  workId: varchar('work_id', { length: 96 }).notNull(),
  agentId: varchar('agent_id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  modelRouteId: varchar('model_route_id', { length: 96 }),
  contextRevision: int('context_revision').notNull(),
  autonomy: varchar('autonomy', { length: 24 }).notNull().default('read'),
  state: varchar('state', { length: 32 }).notNull().default('queued'),
  trace: json('trace'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})


export const organizationProfiles = mysqlTable('organization_profiles', {
  id: varchar('id', { length: 160 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  organization: varchar('organization', { length: 160 }).notNull(),
  businessModel: varchar('business_model', { length: 16 }).notNull(),
  industry: varchar('industry', { length: 120 }).notNull(),
  role: varchar('role', { length: 96 }).notNull(),
  objectives: json('objectives').notNull(),
  applications: json('applications').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const organizationMemoryEvents = mysqlTable('organization_memory_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  revision: int('revision').notNull(),
  eventType: varchar('event_type', { length: 48 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  connectionId: varchar('connection_id', { length: 96 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }).notNull(),
  payload: json('payload').notNull(),
  occurredAt: timestamp('occurred_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, table => ({
  scopeRevision: uniqueIndex('organization_memory_scope_revision').on(table.tenantId, table.workspaceId, table.revision),
  scopeProvider: uniqueIndex('organization_memory_scope_provider').on(table.tenantId, table.workspaceId, table.providerId, table.revision),
}))


export const tenantConnectorBindings = mysqlTable('tenant_connector_bindings', {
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
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const governedActionPlans = mysqlTable('governed_action_plans', {
  planHash: varchar('plan_hash', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  bindingId: varchar('binding_id', { length: 96 }).notNull(),
  capabilityId: varchar('capability_id', { length: 120 }).notNull(),
  operation: varchar('operation', { length: 120 }).notNull(),
  payload: json('payload').notNull(),
  expectedState: json('expected_state').notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  createdBy: varchar('created_by', { length: 96 }).notNull(),
  approvedBy: varchar('approved_by', { length: 96 }),
  auditReason: text('audit_reason'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
})

export const syncJournalEvents = mysqlTable('sync_journal_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  originEventId: varchar('origin_event_id', { length: 160 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  connectionId: varchar('connection_id', { length: 96 }).notNull(),
  direction: varchar('direction', { length: 16 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, table => ({
  originUnique: uniqueIndex('sync_journal_origin_unique').on(table.tenantId, table.workspaceId, table.providerId, table.connectionId, table.originEventId),
}))
