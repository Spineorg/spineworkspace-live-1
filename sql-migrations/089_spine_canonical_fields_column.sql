-- =============================================================================
-- 089_spine_canonical_fields_column.sql
--
-- G-18 Pipeline Integration: Adds a canonical_fields column to spine_entities
-- to store resolved business fields separately from the raw source payload.
--
-- Before this migration:
--   payload = raw provider data (everything)
--   name, status, domain, industry, role, department = only 6 extracted fields
--
-- After this migration:
--   canonical_fields = resolved canonical business fields (queryable, structured)
--   payload = raw source data (provenance, unchanged)
--   name, status, domain, industry, role, department = unchanged (backward compat)
--
-- The canonical_fields column is populated by the pipeline when an active
-- MappingVersion exists for the (tenant, provider, object) tuple. When no
-- mapping exists, canonical_fields stores the legacy extracted fields for
-- backward compatibility.
-- =============================================================================

-- Add canonical_fields column to spine_entities
ALTER TABLE spine_entities
  ADD COLUMN IF NOT EXISTS canonical_fields JSONB DEFAULT '{}'::jsonb;

-- Add field_resolutions column for per-field provenance and conflict state
ALTER TABLE spine_entities
  ADD COLUMN IF NOT EXISTS field_resolutions JSONB DEFAULT '[]'::jsonb;

-- Add mapping_version_id for traceability
ALTER TABLE spine_entities
  ADD COLUMN IF NOT EXISTS mapping_version_id TEXT;

-- Add mapping_version_hash for version pinning
ALTER TABLE spine_entities
  ADD COLUMN IF NOT EXISTS mapping_version_hash TEXT;

-- Index on canonical_fields for JSONB queries
CREATE INDEX IF NOT EXISTS spine_entities_canonical_fields_idx
  ON spine_entities USING gin (canonical_fields);

-- Comment for documentation
COMMENT ON COLUMN spine_entities.canonical_fields IS
  'Resolved canonical business fields from the mapping plane. '
  'When an active MappingVersion exists, this contains the transformed, '
  'conflict-resolved canonical field values. When no mapping exists, '
  'this contains the legacy extracted fields (name, status, domain, etc.).';

COMMENT ON COLUMN spine_entities.field_resolutions IS
  'Per-field resolution metadata including provenance, conflict state, '
  'and source contributions. Populated when the mapping plane resolves '
  'fields through an active MappingVersion.';

COMMENT ON COLUMN spine_entities.mapping_version_id IS
  'The MappingVersion ID used to resolve canonical_fields. '
  'NULL when legacy entity-type-map was used (no active mapping).';

COMMENT ON COLUMN spine_entities.mapping_version_hash IS
  'The content hash of the MappingVersion used. '
  'Enables detection of stale resolutions when mappings are updated.';
