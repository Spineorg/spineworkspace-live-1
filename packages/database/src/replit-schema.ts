import { sql } from 'drizzle-orm'
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core'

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
}, table => ({
  scopeHash: uniqueIndex('governed_plan_scope_hash_unique').on(table.tenantId, table.workspaceId, table.planHash),
}))


// Separate governed receipt ownership. The legacy onboarding receipt table is preserved.
export const replitGovernedExecutionReceipts = pgTable('governed_execution_receipts', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }).notNull(),
  provider: varchar('provider', { length: 80 }).notNull(),
  idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull(),
  stage: varchar('stage', { length: 32 }).notNull().default('executing'),
  evidence: varchar('evidence', { length: 32 }).notNull().default('development_sample'),
  providerReceipt: jsonb('provider_receipt'),
  independentReadback: jsonb('independent_readback'),
  canonicalVersion: varchar('canonical_version', { length: 96 }),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, table => ({
  scopePlan: uniqueIndex('governed_receipt_scope_plan_unique').on(table.tenantId, table.workspaceId, table.planHash),
  scopeIdempotency: uniqueIndex('governed_receipt_scope_idempotency_unique').on(table.tenantId, table.workspaceId, table.idempotencyKey),
  planForeignKey: foreignKey({ name: 'governed_receipt_plan_fk',
    columns: [table.tenantId, table.workspaceId, table.planHash],
    foreignColumns: [replitGovernedActionPlans.tenantId, replitGovernedActionPlans.workspaceId, replitGovernedActionPlans.planHash],
  }).onDelete('restrict').onUpdate('restrict'),
}))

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


export const replitMarketplaceListings = pgTable('marketplace_listings', {
  id: varchar('id', { length: 160 }).primaryKey(),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  manifest: jsonb('manifest').notNull(),
  checksum: varchar('checksum', { length: 96 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
})

export const replitTenantInstallations = pgTable('tenant_installations', {
  id: varchar('id', { length: 160 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  listingId: varchar('listing_id', { length: 160 }).notNull(),
  bindingId: varchar('binding_id', { length: 96 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  planHash: varchar('plan_hash', { length: 96 }),
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  tenantListing: uniqueIndex('tenant_listing_unique').on(table.tenantId, table.workspaceId, table.listingId),
}))


export const replitBillingCustomers = pgTable('billing_customers', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  provider: varchar('provider', { length: 32 }).notNull(),
  externalCustomerId: varchar('external_customer_id', { length: 160 }).notNull(),
  email: varchar('email', { length: 160 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  scopeExternal: uniqueIndex('billing_customer_scope_external').on(table.tenantId, table.workspaceId, table.provider, table.externalCustomerId),
  providerExternal: uniqueIndex('billing_customer_provider_external').on(table.provider, table.externalCustomerId),
}))

export const replitBillingSubscriptions = pgTable('billing_subscriptions', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  provider: varchar('provider', { length: 32 }).notNull(),
  externalSubscriptionId: varchar('external_subscription_id', { length: 160 }).notNull(),
  externalCustomerId: varchar('external_customer_id', { length: 160 }).notNull(),
  status: varchar('status', { length: 32 }).notNull(),
  planKey: varchar('plan_key', { length: 96 }),
  priceId: varchar('price_id', { length: 160 }),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  lastEventCreated: bigint('last_event_created', { mode: 'number' }).notNull().default(0),
  lastEventId: varchar('last_event_id', { length: 160 }),
  reconciliationState: varchar('reconciliation_state', { length: 32 }).notNull().default('pending'),
  reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
  readbackHash: varchar('readback_hash', { length: 80 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  providerExternal: uniqueIndex('billing_subscription_provider_external').on(table.provider, table.externalSubscriptionId),
}))

export const replitBillingInvoices = pgTable('billing_invoices', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  provider: varchar('provider', { length: 32 }).notNull(),
  externalInvoiceId: varchar('external_invoice_id', { length: 160 }).notNull(),
  externalCustomerId: varchar('external_customer_id', { length: 160 }).notNull(),
  externalSubscriptionId: varchar('external_subscription_id', { length: 160 }),
  status: varchar('status', { length: 32 }).notNull(),
  collectionState: varchar('collection_state', { length: 32 }).notNull(),
  amountDue: integer('amount_due').notNull(),
  amountPaid: integer('amount_paid').notNull(),
  amountRemaining: integer('amount_remaining').notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  hostedInvoiceUrl: text('hosted_invoice_url'),
  invoicePdf: text('invoice_pdf'),
  periodStart: timestamp('period_start', { withTimezone: true }),
  periodEnd: timestamp('period_end', { withTimezone: true }),
  lastEventCreated: bigint('last_event_created', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  providerExternal: uniqueIndex('billing_invoice_provider_external').on(table.provider, table.externalInvoiceId),
}))

export const replitBillingEntitlements = pgTable('billing_entitlements', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  reason: varchar('reason', { length: 96 }).notNull(),
  planKey: varchar('plan_key', { length: 96 }),
  externalSubscriptionId: varchar('external_subscription_id', { length: 160 }),
  sourceEventId: varchar('source_event_id', { length: 160 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  scope: uniqueIndex('billing_entitlement_scope').on(table.tenantId, table.workspaceId),
}))

export const replitBillingProviderEvents = pgTable('billing_provider_events', {
  id: varchar('id', { length: 192 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  provider: varchar('provider', { length: 32 }).notNull(),
  externalEventId: varchar('external_event_id', { length: 160 }).notNull(),
  eventType: varchar('event_type', { length: 96 }).notNull(),
  eventCreated: bigint('event_created', { mode: 'number' }).notNull(),
  payloadSha256: varchar('payload_sha256', { length: 80 }).notNull(),
  processingState: varchar('processing_state', { length: 32 }).notNull(),
  evidence: jsonb('evidence').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
}, table => ({
  providerExternal: uniqueIndex('billing_event_provider_external').on(table.provider, table.externalEventId),
}))

export const replitBillingAuditEvents = pgTable('billing_audit_events', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  action: varchar('action', { length: 96 }).notNull(),
  actor: varchar('actor', { length: 96 }).notNull(),
  correlationId: varchar('correlation_id', { length: 96 }).notNull(),
  state: varchar('state', { length: 32 }).notNull(),
  evidence: jsonb('evidence').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const replitFabricRecords = pgTable('fabric_records', {
  id: varchar('id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  schemaVersion: varchar('schema_version', { length: 32 }).notNull(),
  entityType: varchar('entity_type', { length: 80 }).notNull(),
  canonicalId: varchar('canonical_id', { length: 96 }).notNull(),
  accountId: varchar('account_id', { length: 96 }),
  providerId: varchar('provider_id', { length: 80 }).notNull(),
  connectionId: varchar('connection_id', { length: 96 }).notNull(),
  externalRecordId: varchar('external_record_id', { length: 160 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  observedAt: timestamp('observed_at', { withTimezone: true }),
  version: integer('version').notNull().default(1),
  syncState: varchar('sync_state', { length: 32 }).notNull(),
  classification: varchar('classification', { length: 32 }).notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantId, table.workspaceId, table.id] }),
  scopeCanonical: uniqueIndex('fabric_records_scope_canonical').on(table.tenantId, table.workspaceId, table.canonicalId),
  scopeExternal: uniqueIndex('fabric_records_scope_external').on(table.tenantId, table.workspaceId, table.providerId, table.externalRecordId),
  scopeList: index('fabric_records_scope_list').on(table.tenantId, table.workspaceId, table.createdAt),
  scopeEntity: index('fabric_records_scope_entity').on(table.tenantId, table.workspaceId, table.entityType),
}))

export const replitFabricArtifacts = pgTable('fabric_artifacts', {
  artifactId: varchar('artifact_id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  canonicalId: varchar('canonical_id', { length: 96 }).notNull(),
  kind: varchar('kind', { length: 24 }).notNull(),
  storageClass: varchar('storage_class', { length: 24 }).notNull(),
  uri: text('uri').notNull(),
  bucketName: varchar('bucket_name', { length: 160 }),
  objectKey: varchar('object_key', { length: 512 }),
  mimeType: varchar('mime_type', { length: 120 }).notNull(),
  byteLength: bigint('byte_length', { mode: 'number' }).notNull().default(0),
  checksum: varchar('checksum', { length: 96 }).notNull(),
  checksumBasis: varchar('checksum_basis', { length: 32 }).notNull(),
  version: integer('version').notNull().default(1),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  availability: varchar('availability', { length: 32 }).notNull(),
  readback: varchar('readback', { length: 32 }).notNull().default('not_observed'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantId, table.workspaceId, table.artifactId] }),
  scopeArtifact: uniqueIndex('fabric_artifacts_scope_artifact').on(table.tenantId, table.workspaceId, table.artifactId),
  scopeList: index('fabric_artifacts_scope_list').on(table.tenantId, table.workspaceId, table.createdAt),
  scopeCanonical: index('fabric_artifacts_scope_canonical').on(table.tenantId, table.workspaceId, table.canonicalId),
}))

export const replitFabricRelationships = pgTable('fabric_relationships', {
  id: varchar('id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  fromCanonicalId: varchar('from_canonical_id', { length: 96 }).notNull(),
  toCanonicalId: varchar('to_canonical_id', { length: 96 }).notNull(),
  relationshipType: varchar('relationship_type', { length: 80 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantId, table.workspaceId, table.id] }),
  scopeRelation: uniqueIndex('fabric_relationships_scope_relation').on(table.tenantId, table.workspaceId, table.fromCanonicalId, table.toCanonicalId, table.relationshipType),
  scopeFrom: index('fabric_relationships_scope_from').on(table.tenantId, table.workspaceId, table.fromCanonicalId),
  scopeTo: index('fabric_relationships_scope_to').on(table.tenantId, table.workspaceId, table.toCanonicalId),
}))

export const replitFabricRevisions = pgTable('fabric_revisions', {
  id: varchar('id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  revision: integer('revision').notNull(),
  eventType: varchar('event_type', { length: 48 }).notNull(),
  evidence: varchar('evidence', { length: 32 }).notNull(),
  providerDispatched: boolean('provider_dispatched').notNull().default(false),
  payload: jsonb('payload'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantId, table.workspaceId, table.id] }),
  scopeRevision: uniqueIndex('fabric_revisions_scope_revision').on(table.tenantId, table.workspaceId, table.revision),
  scopeList: index('fabric_revisions_scope_list').on(table.tenantId, table.workspaceId, table.createdAt),
}))

export const replitFabricProjectionIndexes = pgTable('fabric_projection_indexes', {
  id: varchar('id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  projectionType: varchar('projection_type', { length: 120 }).notNull(),
  projectionKey: varchar('projection_key', { length: 160 }).notNull(),
  revision: integer('revision').notNull(),
  payload: jsonb('payload').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  pk: primaryKey({ columns: [table.tenantId, table.workspaceId, table.id] }),
  scopeProjection: uniqueIndex('fabric_projection_scope').on(table.tenantId, table.workspaceId, table.projectionType, table.projectionKey),
  scopeList: index('fabric_projection_scope_list').on(table.tenantId, table.workspaceId, table.updatedAt),
}))


export const replitAgentRuns = pgTable('agent_runs', {
  id: varchar('id', { length: 96 }).primaryKey(),
  workId: varchar('work_id', { length: 96 }).notNull(),
  agentId: varchar('agent_id', { length: 96 }).notNull(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  modelRouteId: varchar('model_route_id', { length: 96 }),
  contextRevision: integer('context_revision').notNull(),
  autonomy: varchar('autonomy', { length: 24 }).notNull().default('read'),
  state: varchar('state', { length: 32 }).notNull().default('queued'),
  trace: jsonb('trace'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

// Current workspace membership owned by the fortress database. One row binds a
// verified identity subject to one tenant workspace. `role` is the permission
// role that authorizes Platform operations; `business_role` is the person's
// business role used only for Workbench projection. Rows are re-read on every
// authorized call; nothing here is copied from token claims or request headers.
export const replitWorkspaceMemberships = pgTable('workspace_memberships', {
  id: varchar('id', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  principalId: varchar('principal_id', { length: 128 }).notNull(),
  email: varchar('email', { length: 320 }).notNull(),
  role: varchar('role', { length: 16 }).notNull(),
  businessRole: varchar('business_role', { length: 96 }),
  status: varchar('status', { length: 16 }).notNull(),
  policyVersion: varchar('policy_version', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, table => ({
  scopePrincipal: uniqueIndex('workspace_membership_scope_principal_unique').on(table.tenantId, table.workspaceId, table.principalId),
  principalStatus: index('workspace_membership_principal_status').on(table.principalId, table.status),
  roleCheck: check('workspace_membership_role_check', sql`role in ('owner', 'admin', 'manager', 'approver', 'member')`),
  statusCheck: check('workspace_membership_status_check', sql`status in ('active', 'invited', 'suspended', 'revoked')`),
}))

// Frozen onboarding plans, keyed by plan hash. A plan is stored under the
// tenant and workspace of the verified One Auth token that froze it; the
// Platform keeps no tenant or workspace tables, and the organization and
// workspace names inside `plan` are plan data, never a scope.
export const replitOnboardingPlans = pgTable('onboarding_plans', {
  planHash: varchar('plan_hash', { length: 96 }).primaryKey(),
  tenantId: varchar('tenant_id', { length: 64 }).notNull(),
  workspaceId: varchar('workspace_id', { length: 64 }).notNull(),
  state: varchar('state', { length: 32 }).notNull().default('plan_frozen'),
  plan: jsonb('plan').notNull(),
  provisioned: boolean('provisioned').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, table => ({
  scope: index('onboarding_plan_scope').on(table.tenantId, table.workspaceId),
}))
