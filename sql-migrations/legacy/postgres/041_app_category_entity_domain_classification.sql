-- ============================================================================
-- App Category, Entity Domain and Lifecycle Classification
-- ============================================================================
-- Date: 2026-07-28
-- Depends on: 039_tenant_network_scope_and_promotion_flow.sql
--
-- Canonical entity classification is tenant-level, entity-first and RBAC-safe.
-- It adds no department schemas or department-owned truth tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_business_domain_registry (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_domain_id           TEXT NOT NULL UNIQUE,
  key                          TEXT NOT NULL UNIQUE,
  name                         TEXT NOT NULL,
  sensitivity                  TEXT NOT NULL DEFAULT 'internal',
  description                  TEXT,
  status                       TEXT NOT NULL DEFAULT 'active',
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_app_category_registry (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  app_category_id              TEXT NOT NULL UNIQUE,
  key                          TEXT NOT NULL UNIQUE,
  name                         TEXT NOT NULL,
  description                  TEXT,
  status                       TEXT NOT NULL DEFAULT 'active',
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_app_category_entity_routes (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  route_id                     TEXT NOT NULL UNIQUE,
  app_category_id              TEXT NOT NULL REFERENCES spine_app_category_registry(app_category_id),
  business_domain_id           TEXT NOT NULL REFERENCES spine_business_domain_registry(business_domain_id),
  entity_type                  TEXT NOT NULL,
  canonical_table              TEXT NOT NULL,
  default_lifecycle_stage      TEXT NOT NULL,
  event_types_jsonb            JSONB NOT NULL DEFAULT '[]'::jsonb,
  mapping_version              BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_category_id, entity_type, canonical_table, mapping_version)
);

CREATE TABLE IF NOT EXISTS spine_entity_classifications (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  classification_id            TEXT NOT NULL UNIQUE,
  entity_scope_binding_id      TEXT NOT NULL REFERENCES spine_entity_scope_bindings(entity_scope_binding_id),
  app_category_id              TEXT NOT NULL REFERENCES spine_app_category_registry(app_category_id),
  business_domain_id           TEXT NOT NULL REFERENCES spine_business_domain_registry(business_domain_id),
  lifecycle_stage              TEXT NOT NULL,
  lifecycle_detail             TEXT,
  classification_source        TEXT NOT NULL CHECK (classification_source IN ('connector_route', 'normalizer', 'human', 'governed_promotion', 'platform')),
  classification_confidence    NUMERIC(5,4),
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  effective_from               TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to                 TIMESTAMPTZ,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity_scope_binding_id, version)
);

CREATE TABLE IF NOT EXISTS spine_entity_classification_versions (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  classification_version_id    TEXT NOT NULL UNIQUE,
  classification_id            TEXT NOT NULL REFERENCES spine_entity_classifications(classification_id),
  version                      BIGINT NOT NULL,
  app_category_id              TEXT NOT NULL REFERENCES spine_app_category_registry(app_category_id),
  business_domain_id           TEXT NOT NULL REFERENCES spine_business_domain_registry(business_domain_id),
  lifecycle_stage              TEXT NOT NULL,
  lifecycle_detail             TEXT,
  change_reason                TEXT,
  changed_by_type              TEXT,
  changed_by_id                TEXT,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (classification_id, version)
);

INSERT INTO spine_business_domain_registry
  (business_domain_id, key, name, sensitivity, description)
VALUES
  ('bd_revenue', 'revenue', 'Revenue', 'restricted', 'Customer acquisition, pipeline, retention and expansion.'),
  ('bd_people', 'people', 'People', 'confidential', 'Workforce, talent, capacity and employment information.'),
  ('bd_product', 'product', 'Product', 'internal', 'Product discovery, delivery, adoption and reliability.'),
  ('bd_operations', 'operations', 'Operations', 'internal', 'Company operating system, service delivery and internal systems.'),
  ('bd_finance', 'finance', 'Finance', 'confidential', 'Collection, spend, planning and financial health.'),
  ('bd_legal', 'legal', 'Legal', 'confidential', 'Agreements, obligations, policy and compliance.'),
  ('bd_communications', 'communications', 'Communications', 'restricted', 'Recorded human interactions and their evidence.'),
  ('bd_knowledge', 'knowledge', 'Knowledge', 'internal', 'Governed organizational knowledge and narrative context.'),
  ('bd_platform', 'platform', 'Platform', 'restricted', 'Connection, capability and runtime control records.')
ON CONFLICT (key) DO UPDATE
SET name = EXCLUDED.name,
    sensitivity = EXCLUDED.sensitivity,
    description = EXCLUDED.description,
    updated_at = now();

INSERT INTO spine_app_category_registry
  (app_category_id, key, name, description)
VALUES
  ('ac_crm', 'crm', 'CRM', 'Customer relationship and sales system of record.'),
  ('ac_marketing_automation', 'marketing_automation', 'Marketing Automation', 'Campaign, audience and attribution source.'),
  ('ac_revenue_operations', 'revenue_operations', 'Revenue Operations', 'Forecast, routing, territory and sales-intelligence source.'),
  ('ac_support_helpdesk', 'support_helpdesk', 'Support / Helpdesk', 'Support case, service and SLA source.'),
  ('ac_finance_billing', 'finance_billing', 'Finance / Billing', 'Invoice, payment, subscription and spend source.'),
  ('ac_hris_people', 'hris_people', 'HRIS / People', 'Workforce and people-operations source.'),
  ('ac_recruiting_ats', 'recruiting_ats', 'Recruiting / ATS', 'Recruiting and hiring source.'),
  ('ac_product_analytics', 'product_analytics', 'Product Analytics', 'Product-usage and adoption source.'),
  ('ac_project_issue_tracking', 'project_issue_tracking', 'Project / Issue Tracking', 'Planning, delivery and issue source.'),
  ('ac_devops_cicd', 'devops_cicd', 'DevOps / CI-CD', 'Code, build, deployment and release source.'),
  ('ac_observability_monitoring', 'observability_monitoring', 'Observability / Monitoring', 'Alert, incident and reliability source.'),
  ('ac_legal_contract', 'legal_contract', 'Legal / Contract', 'Agreement and compliance source.'),
  ('ac_it_identity', 'it_identity', 'IT / Identity', 'Identity, device, access and security-control source.'),
  ('ac_communications_email', 'communications_email', 'Communications - Email', 'Email communication source.'),
  ('ac_communications_chat', 'communications_chat', 'Communications - Chat', 'Chat communication source.'),
  ('ac_communications_video', 'communications_video', 'Communications - Video', 'Meeting, call and recording source.'),
  ('ac_knowledge_docs', 'knowledge_docs', 'Knowledge / Docs', 'Document, note and knowledge source.'),
  ('ac_executive_board', 'executive_board', 'Executive / Board', 'Board, investor and company-planning source.'),
  ('ac_marketplace_platform', 'marketplace_platform', 'Marketplace / Platform', 'Integration and platform-runtime source.'),
  ('ac_spineworkspace_native', 'spineworkspace_native', 'SpineWorkspace Native', 'Human-created or governed SpineWorkspace record.')
ON CONFLICT (key) DO UPDATE
SET name = EXCLUDED.name,
    description = EXCLUDED.description,
    updated_at = now();

INSERT INTO spine_app_category_entity_routes
  (route_id, app_category_id, business_domain_id, entity_type, canonical_table, default_lifecycle_stage, event_types_jsonb)
VALUES
  ('acr_crm_account', 'ac_crm', 'bd_revenue', 'account', 'spine_accounts', 'operate', '["account.created", "account.updated"]'),
  ('acr_crm_lead', 'ac_crm', 'bd_revenue', 'lead', 'spine_leads', 'sense', '["lead.created", "lead.qualified"]'),
  ('acr_crm_opportunity', 'ac_crm', 'bd_revenue', 'opportunity', 'spine_opportunities', 'decide', '["opportunity.stage_changed", "deal.won", "deal.lost"]'),
  ('acr_marketing_campaign', 'ac_marketing_automation', 'bd_revenue', 'campaign', 'spine_campaigns', 'build', '["campaign.launched", "lead.scored", "attribution.recorded"]'),
  ('acr_revops_workflow', 'ac_revenue_operations', 'bd_revenue', 'workflow', 'spine_workflows', 'operate', '["forecast.published", "territory.assigned", "quota.set"]'),
  ('acr_support_ticket', 'ac_support_helpdesk', 'bd_operations', 'ticket', 'spine_tickets', 'operate', '["ticket.created", "ticket.escalated", "ticket.resolved", "sla.breached"]'),
  ('acr_finance_invoice', 'ac_finance_billing', 'bd_finance', 'invoice', 'spine_invoices', 'operate', '["invoice.created", "payment.received", "payment.failed"]'),
  ('acr_finance_subscription', 'ac_finance_billing', 'bd_finance', 'subscription', 'spine_subscriptions', 'operate', '["subscription.renewed"]'),
  ('acr_people_person', 'ac_hris_people', 'bd_people', 'person', 'spine_persons', 'operate', '["employee.hired", "employee.departed"]'),
  ('acr_people_team', 'ac_hris_people', 'bd_people', 'team', 'spine_teams', 'operate', '["employee.onboarded", "review.completed", "leave.approved"]'),
  ('acr_ats_person', 'ac_recruiting_ats', 'bd_people', 'person', 'spine_persons', 'sense', '["candidate.applied", "interview.scheduled", "offer.extended", "hire.completed"]'),
  ('acr_product_feature', 'ac_project_issue_tracking', 'bd_product', 'feature', 'spine_features', 'build', '["issue.created", "feature.shipped", "bug.resolved"]'),
  ('acr_product_sprint', 'ac_project_issue_tracking', 'bd_product', 'sprint', 'spine_sprints', 'build', '["sprint.started", "milestone.hit"]'),
  ('acr_analytics_signal', 'ac_product_analytics', 'bd_product', 'signal', 'spine_signals', 'learn', '["feature.used", "session.started", "adoption_tier.changed"]'),
  ('acr_devops_release', 'ac_devops_cicd', 'bd_product', 'release', 'spine_releases', 'release', '["commit.pushed", "pr.merged", "build.passed", "deployment.succeeded"]'),
  ('acr_observability_incident', 'ac_observability_monitoring', 'bd_product', 'incident', 'spine_incidents', 'operate', '["alert.fired", "incident.declared", "slo.breached", "rca.completed"]'),
  ('acr_legal_contract', 'ac_legal_contract', 'bd_legal', 'contract', 'spine_contracts', 'decide', '["contract.drafted", "contract.sent", "contract.signed", "obligation.due"]'),
  ('acr_identity_asset', 'ac_it_identity', 'bd_operations', 'asset', 'spine_assets', 'operate', '["user.provisioned", "access.granted", "certificate.expiring", "vulnerability.detected"]'),
  ('acr_email_conversation', 'ac_communications_email', 'bd_communications', 'conversation', 'spine_conversations', 'sense', '["email.received", "email.sent", "thread.classified", "action.extracted"]'),
  ('acr_chat_conversation', 'ac_communications_chat', 'bd_communications', 'conversation', 'spine_conversations', 'sense', '["message.sent", "mention.detected", "sentiment.scored"]'),
  ('acr_video_meeting', 'ac_communications_video', 'bd_communications', 'meeting', 'spine_meetings', 'operate', '["meeting.held", "recording.processed", "transcript.ready", "action_items.extracted"]'),
  ('acr_knowledge_document', 'ac_knowledge_docs', 'bd_knowledge', 'document', 'knowledge_documents', 'learn', '["document.created", "article.published", "document.shared", "chunk.embedded"]'),
  ('acr_board_objective', 'ac_executive_board', 'bd_operations', 'objective', 'spine_objectives', 'decide', '["goal.set", "board_item.added", "update.sent", "funding_round.opened"]'),
  ('acr_platform_connector', 'ac_marketplace_platform', 'bd_platform', 'connector', 'spine_connector_catalog', 'operate', '["connector.installed", "capability.invoked", "automation.triggered", "mcp_tool.called"]')
ON CONFLICT (route_id) DO UPDATE
SET business_domain_id = EXCLUDED.business_domain_id,
    entity_type = EXCLUDED.entity_type,
    canonical_table = EXCLUDED.canonical_table,
    default_lifecycle_stage = EXCLUDED.default_lifecycle_stage,
    event_types_jsonb = EXCLUDED.event_types_jsonb,
    updated_at = now();

ALTER TABLE spine_connector_catalog ADD COLUMN IF NOT EXISTS app_category_id TEXT;
ALTER TABLE integration_connections ADD COLUMN IF NOT EXISTS app_category_id TEXT;
ALTER TABLE spine_entity_scope_bindings ADD COLUMN IF NOT EXISTS app_category_id TEXT;
ALTER TABLE spine_entity_scope_bindings ADD COLUMN IF NOT EXISTS business_domain_id TEXT;
ALTER TABLE spine_entity_scope_bindings ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS memory_item_id TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS memory_scope TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS memory_type TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS origin TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS canonical_domain_id TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS committed_at TIMESTAMPTZ;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS canonical_record_id TEXT;
ALTER TABLE spine_promotion_queue ADD COLUMN IF NOT EXISTS canonical_version BIGINT;

CREATE INDEX IF NOT EXISTS idx_spine_category_routes_lookup
  ON spine_app_category_entity_routes(app_category_id, entity_type, status);
CREATE INDEX IF NOT EXISTS idx_spine_entity_classifications_domain_lifecycle
  ON spine_entity_classifications(business_domain_id, lifecycle_stage, status);
CREATE INDEX IF NOT EXISTS idx_spine_entity_classifications_scope
  ON spine_entity_classifications(entity_scope_binding_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_connector_catalog_app_category
  ON spine_connector_catalog(app_category_id);
CREATE INDEX IF NOT EXISTS idx_integration_connections_app_category
  ON integration_connections(tenant_id, app_category_id);
CREATE INDEX IF NOT EXISTS idx_spine_promotion_queue_memory_route
  ON spine_promotion_queue(tenant_id, memory_scope, memory_type, canonical_domain_id, state);

COMMENT ON TABLE spine_entity_classifications IS
  'Versioned app-category source, RBAC business-domain and lifecycle-routing classification for every tenant entity scope binding.';
COMMENT ON TABLE spine_app_category_entity_routes IS
  'Provider-neutral route registry from one app category to typed canonical entity table, business domain, lifecycle stage and events.';
