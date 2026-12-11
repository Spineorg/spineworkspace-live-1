-- 019_ecosystem_graph.sql — resolved Connected Ecosystem graph in the Spine
-- entity store (docs/canonical/28, 29).
--
-- Resolved objects persist as spine_entities rows with entity_type:
--   ecosystem.provider           — canonical provider (github, vercel, …)
--   ecosystem.external_account   — resolved real-world account (fingerprint)
--   ecosystem.auth_binding       — credential relationship (canon 29 §3)
--   ecosystem.connection_route   — physical executable path
-- Hierarchy lives in spine_entity_links + payload refs so the read path works
-- even before links exist.
--
-- Idempotent: entities upsert on UNIQUE(tenant_id, source, source_id) where
-- source = 'ecosystem-resolver'. No credentials are ever persisted — secret
-- references and evidence metadata only.

CREATE TABLE IF NOT EXISTS spine_entity_links (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  from_entity_id    TEXT NOT NULL REFERENCES spine_entities(id) ON DELETE CASCADE,
  to_entity_id      TEXT NOT NULL REFERENCES spine_entities(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  metadata          TEXT NOT NULL DEFAULT '{}',
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_spine_links_uniq
  ON spine_entity_links(tenant_id, from_entity_id, to_entity_id, relationship_type);

CREATE INDEX IF NOT EXISTS idx_spine_links_tenant
  ON spine_entity_links(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_links_from
  ON spine_entity_links(from_entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_links_to
  ON spine_entity_links(to_entity_id);
