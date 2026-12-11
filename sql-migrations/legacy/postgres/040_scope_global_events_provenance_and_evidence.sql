-- ============================================================================
-- Scope Global Spine Events, Provenance and Evidence
-- ============================================================================
-- Date: 2026-07-28
-- Depends on: 039_tenant_network_scope_and_promotion_flow.sql
--
-- The original generic event/provenance/evidence envelopes can describe
-- tenant material but did not carry a tenant/account/network envelope on the
-- row itself. Add it so logs are traceable without relying on a user action or
-- an application-specific payload field.
-- ============================================================================

ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS tenant_account_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS spine_network_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS source_flow TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS actor_type TEXT;
ALTER TABLE spine_events ADD COLUMN IF NOT EXISTS actor_id TEXT;

ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS tenant_account_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS spine_network_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_provenance ADD COLUMN IF NOT EXISTS source_flow TEXT;

ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS tenant_account_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS spine_network_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_evidence_links ADD COLUMN IF NOT EXISTS source_flow TEXT;

ALTER TABLE spine_events
  ADD CONSTRAINT spine_events_source_flow_check
  CHECK (source_flow IS NULL OR source_flow IN ('A', 'B', 'C', 'D')) NOT VALID;
ALTER TABLE spine_provenance
  ADD CONSTRAINT spine_provenance_source_flow_check
  CHECK (source_flow IS NULL OR source_flow IN ('A', 'B', 'C', 'D')) NOT VALID;
ALTER TABLE spine_evidence_links
  ADD CONSTRAINT spine_evidence_links_source_flow_check
  CHECK (source_flow IS NULL OR source_flow IN ('A', 'B', 'C', 'D')) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_spine_events_scope_time
  ON spine_events(tenant_id, tenant_account_id, spine_network_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_events_connector
  ON spine_events(connector_binding_id, spine_connection_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_events_subject_scope
  ON spine_events(tenant_id, spine_network_id, correlation_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_provenance_scope_subject
  ON spine_provenance(tenant_id, tenant_account_id, spine_network_id, subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_spine_evidence_scope_subject
  ON spine_evidence_links(tenant_id, tenant_account_id, spine_network_id, subject_type, subject_id);

COMMENT ON COLUMN spine_events.spine_network_id IS
  'Tenant Spine Network for the event. Required by the Gateway/Pipeline scope envelope for new tenant events.';
COMMENT ON COLUMN spine_provenance.spine_network_id IS
  'Tenant Spine Network for the evidence provenance record.';
COMMENT ON COLUMN spine_evidence_links.spine_network_id IS
  'Tenant Spine Network for the evidence-to-subject relationship.';
