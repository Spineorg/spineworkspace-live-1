-- TEST LANE ONLY — context-fetch read-path alignment for test D1
-- `a57dcbee-1fe6-4e10-bad7-f2a1283ca2a1` (integratewise-spine-test /
-- wrangler alias spineworkspace-spine-test).
--
-- NOT part of `migrations_dir`: do not move into services/context-fetch/migrations.
-- The test D1 has no d1_migrations table and was built from the legacy gateway
-- schema (tenants.id, workspaces.id). `wrangler d1 migrations apply` would try
-- to replay 0001–0003 against it. Apply statement-by-statement per
-- docs/operations/d1-context-fetch-test-read-path-align.md.
--
-- Why: context-fetch on test D1 fails for every tenant before it reaches
-- entity_spine:
--   * resolveActiveTenant selects tenants.tenant_slug  → "no such column"
--   * loadExternalIdentities / loadSourceLinks read tables that do not exist
--   * relationships / memory scopes read spine_relationships / memory_entries
--
-- Purely additive. No existing row is modified (tenant_slug is added NULL for
-- every existing row, including Customer Zero). Foreign keys to
-- tenants(tenant_id), workspaces(workspace_id) and approvals(approval_id) are
-- omitted because those parents do not exist in this shape on test D1; D1
-- enforces foreign keys, and a dangling REFERENCES would reject every insert.
-- Shapes otherwise match services/context-fetch/migrations/0001.

-- 1. tenants alias column read by resolveActiveTenant (ignore "duplicate column name").
ALTER TABLE tenants ADD COLUMN tenant_slug TEXT;

-- 2. external identities (provenance section)
CREATE TABLE IF NOT EXISTS external_identities (
  external_identity_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  object_type TEXT NOT NULL,
  external_id TEXT NOT NULL,
  projection_id TEXT,
  source_priority INTEGER NOT NULL DEFAULT 100,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  observed_at TEXT NOT NULL,
  UNIQUE (tenant_id, provider, object_type, external_id)
);

-- 3. relationships (relationships scope)
CREATE TABLE IF NOT EXISTS spine_relationships (
  relationship_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  target_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  directionality TEXT NOT NULL DEFAULT 'directed',
  strength REAL,
  relationship_data_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(relationship_data_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, source_spine_id, relationship_type, target_spine_id, valid_from)
);
CREATE INDEX IF NOT EXISTS idx_spine_rel_source
  ON spine_relationships (tenant_id, source_spine_id, relationship_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_spine_rel_target
  ON spine_relationships (tenant_id, target_spine_id, relationship_type, valid_to);

-- 4. memory entries (memory scope)
CREATE TABLE IF NOT EXISTS memory_entries (
  memory_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT,
  user_id TEXT,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  memory_scope TEXT NOT NULL,
  memory_kind TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  summary TEXT,
  source_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_refs_json)),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json)),
  confidence REAL,
  write_authority TEXT NOT NULL,
  approval_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  vector_collection TEXT,
  vector_id TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_fetch
  ON memory_entries (tenant_id, memory_scope, user_id, workspace_id, subject_spine_id, status, updated_at DESC);

-- 5. source links (evidence section)
CREATE TABLE IF NOT EXISTS source_links (
  source_link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  parent_source_link_id TEXT REFERENCES source_links(source_link_id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_layer TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  source_chunk_ref TEXT,
  source_page_ref TEXT,
  source_timestamp_ref TEXT,
  link_reason TEXT NOT NULL,
  relevance_confidence REAL,
  linked_by TEXT NOT NULL,
  linked_by_user_id TEXT,
  approved_by_user_id TEXT,
  approval_id TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  display_label TEXT NOT NULL,
  thumbnail_url TEXT,
  preview_text TEXT,
  source_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_metadata_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_links_entity
  ON source_links (tenant_id, entity_spine_id, is_primary DESC, relevance_confidence DESC);
