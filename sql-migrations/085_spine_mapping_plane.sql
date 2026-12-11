-- =============================================================================
-- 085_spine_mapping_plane.sql
--
-- G-18: Durable, versioned, per-tenant field-mapping plane (Canon 6.1 §11.1).
--
-- The mapping plane is the *only* path that may turn a connector contribution
-- into a canonical Spine value. The plane is versioned and immutable once
-- activated: corrections require a new MappingVersion. A sample-test gate
-- (Connector Specification §3 step 9) blocks activation of drafts that cannot
-- resolve a representative record set.
--
-- Tables:
--   spine.mapping_versions    — immutable, append-only versions
--   spine.mapping_activations — one active row per
--                                (tenant_id, provider, provider_object_class,
--                                 provider_object_name); enforced via the
--                                partial unique index below.
--   spine.mapping_field_resolutions — per-record, per-field canonical state
--                                       (resolved | source_conflict | stale
--                                       | unverified | missing | invalid |
--                                       pending_promotion)
--   spine.mapping_activation_audit — append-only audit of activate / retire
--                                     transitions
--
-- Read path: the spine-schema `MappingActivationStore` resolves through this
-- family and is back-stopped by the `spine.mapping_activations` table.
--
-- Three-plane memory rule (Founder Canon): this plane is *organizational*
-- truth only. It is never where personal or AI continuity records live.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS spine;
SET search_path TO spine, public;

-- ─── 1. MAPPING VERSIONS ───────────────────────────────────────────────────
-- Immutable, append-only mapping definitions. A mapping is identified by
-- (tenant_id, provider, provider_object_class, provider_object_name, version).
-- The content hash lets us detect equivalent drafts and supports dedup.

CREATE TABLE IF NOT EXISTS spine.mapping_versions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL,
  provider_object_class    TEXT NOT NULL CHECK (provider_object_class IN (
                             'IDENTITY','BUSINESS_ENTITY','ACTIVITY','COMMUNICATION',
                             'DOCUMENT','TRANSACTION','FINANCIAL','WORK_ITEM',
                             'PRODUCT','ENGINEERING','ANALYTICS','PLATFORM'
                           )),
  provider_object_name     TEXT NOT NULL,
  version                  INTEGER NOT NULL CHECK (version >= 1),
  hash                     TEXT NOT NULL,
  canonical_object         TEXT NOT NULL,
  canonical_object_table   TEXT NOT NULL,
  source_precedence        TEXT NOT NULL CHECK (source_precedence IN (
                             'tenant_authoritative','category_weighted','explicit_priority'
                           )),
  conflict_policy          TEXT NOT NULL CHECK (conflict_policy IN (
                             'first_wins','last_wins','tenant_authoritative',
                             'highest_confidence','most_recent','weighted_average',
                             'consensus','require_human_review'
                           )),
  write_mode               TEXT NOT NULL CHECK (write_mode IN (
                             'governed_canonical','staging_only','read_only','evidence_only'
                           )),
  sync_direction           TEXT NOT NULL CHECK (sync_direction IN (
                             'inbound_only','outbound_only','bidirectional'
                           )),
  field_mappings           JSONB NOT NULL,
  identity                 JSONB NOT NULL,
  relationships            JSONB NOT NULL DEFAULT '[]'::jsonb,
  sample_test_required     BOOLEAN NOT NULL DEFAULT TRUE,
  sample_test_passed       BOOLEAN NOT NULL DEFAULT FALSE,
  sample_test_at           TIMESTAMPTZ,
  sample_test_record_count INTEGER,
  status                   TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
                             'draft','sample_passed','active','retired'
                           )),
  activated_at             TIMESTAMPTZ,
  activated_by             TEXT,
  retired_at               TIMESTAMPTZ,
  retired_by               TEXT,
  retirement_reason        TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider, provider_object_class, provider_object_name, version)
);

CREATE INDEX IF NOT EXISTS mapping_versions_tenant_provider_idx
  ON spine.mapping_versions (tenant_id, provider, status);
CREATE INDEX IF NOT EXISTS mapping_versions_active_idx
  ON spine.mapping_versions (tenant_id, provider, provider_object_class, provider_object_name)
  WHERE status = 'active';

-- ─── 2. MAPPING ACTIVATIONS ────────────────────────────────────────────────
-- One active row per (tenant, provider, object). The partial unique index
-- enforces the canon invariant: a tenant may not have two active mappings
-- for the same provider + object. Retired versions are kept out of the
-- active view by the status filter and the partial index.

CREATE TABLE IF NOT EXISTS spine.mapping_activations (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL,
  provider_object_class    TEXT NOT NULL CHECK (provider_object_class IN (
                             'IDENTITY','BUSINESS_ENTITY','ACTIVITY','COMMUNICATION',
                             'DOCUMENT','TRANSACTION','FINANCIAL','WORK_ITEM',
                             'PRODUCT','ENGINEERING','ANALYTICS','PLATFORM'
                           )),
  provider_object_name     TEXT NOT NULL,
  mapping_version_id       UUID NOT NULL REFERENCES spine.mapping_versions(id) ON DELETE RESTRICT,
  mapping_version_hash     TEXT NOT NULL,
  mapping_version_number   INTEGER NOT NULL,
  activated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_by             TEXT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  retired_at               TIMESTAMPTZ,
  retired_by               TEXT,
  retirement_reason        TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One active mapping per (tenant, provider, object). Retired rows do not
-- collide with this index because they are filtered out.
CREATE UNIQUE INDEX IF NOT EXISTS mapping_activations_one_active_per_key
  ON spine.mapping_activations (tenant_id, provider, provider_object_class, provider_object_name)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS mapping_activations_lookup_idx
  ON spine.mapping_activations (tenant_id, provider, provider_object_class, provider_object_name, status);

-- ─── 3. MAPPING FIELD RESOLUTIONS ──────────────────────────────────────────
-- Per-record, per-field canonical state. The mapping plane emits one of
-- these per canonical field per ingested record. The state is never
-- silently chosen — the resolution carries the contributing providers and
-- a state_reason when the state is not `resolved`.

CREATE TABLE IF NOT EXISTS spine.mapping_field_resolutions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  mapping_version_id       UUID NOT NULL REFERENCES spine.mapping_versions(id) ON DELETE RESTRICT,
  mapping_version_hash     TEXT NOT NULL,
  canonical_entity_id      TEXT NOT NULL,
  canonical_entity_type    TEXT NOT NULL,
  canonical_field          TEXT NOT NULL,
  state                    TEXT NOT NULL CHECK (state IN (
                             'resolved','source_conflict','stale',
                             'unverified','missing','invalid','pending_promotion'
                           )),
  value                    JSONB,
  contributions            JSONB NOT NULL DEFAULT '[]'::jsonb,
  state_reason             TEXT,
  resolved_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  stale_at                 TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mapping_field_resolutions_entity_idx
  ON spine.mapping_field_resolutions (tenant_id, canonical_entity_id, canonical_field, resolved_at DESC);
CREATE INDEX IF NOT EXISTS mapping_field_resolutions_state_idx
  ON spine.mapping_field_resolutions (tenant_id, state, resolved_at DESC)
  WHERE state <> 'resolved';

-- ─── 4. ACTIVATION AUDIT ───────────────────────────────────────────────────
-- Append-only audit of every activate / retire transition. Every change to
-- the active mapping for a (tenant, provider, object) tuple is recorded here
-- so the activation history is reviewable and reversible.

CREATE TABLE IF NOT EXISTS spine.mapping_activation_audit (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL,
  provider_object_class    TEXT NOT NULL,
  provider_object_name     TEXT NOT NULL,
  mapping_version_id       UUID NOT NULL,
  action                   TEXT NOT NULL CHECK (action IN ('activate','retire','reject_sample_test')),
  actor                    TEXT NOT NULL,
  reason                   TEXT,
  metadata                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mapping_activation_audit_lookup_idx
  ON spine.mapping_activation_audit (tenant_id, provider, provider_object_class, provider_object_name, created_at DESC);

-- ─── 5. UPDATED-AT TRIGGERS ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION spine.touch_mapping_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS mapping_versions_touch ON spine.mapping_versions;
CREATE TRIGGER mapping_versions_touch
  BEFORE UPDATE ON spine.mapping_versions
  FOR EACH ROW EXECUTE FUNCTION spine.touch_mapping_updated_at();

DROP TRIGGER IF EXISTS mapping_activations_touch ON spine.mapping_activations;
CREATE TRIGGER mapping_activations_touch
  BEFORE UPDATE ON spine.mapping_activations
  FOR EACH ROW EXECUTE FUNCTION spine.touch_mapping_updated_at();

-- ─── 6. ACTIVATION INVARIANT GUARDS ────────────────────────────────────────
-- Two triggers enforce the canon invariants at the database boundary so
-- that even direct-SQL bypasses cannot violate them.

CREATE OR REPLACE FUNCTION spine.reject_overwrite_active_mapping()
RETURNS TRIGGER AS $$
DECLARE
  existing_id UUID;
BEGIN
  IF NEW.status = 'active' THEN
    SELECT id INTO existing_id
    FROM spine.mapping_versions
    WHERE tenant_id = NEW.tenant_id
      AND provider = NEW.provider
      AND provider_object_class = NEW.provider_object_class
      AND provider_object_name = NEW.provider_object_name
      AND status = 'active'
      AND id <> NEW.id
    LIMIT 1;
    IF existing_id IS NOT NULL THEN
      RAISE EXCEPTION 'mapping_plane_violation: another active mapping (% ) exists for the same (tenant, provider, object) key', existing_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS mapping_versions_reject_overwrite ON spine.mapping_versions;
CREATE TRIGGER mapping_versions_reject_overwrite
  BEFORE INSERT OR UPDATE OF status ON spine.mapping_versions
  FOR EACH ROW EXECUTE FUNCTION spine.reject_overwrite_active_mapping();

CREATE OR REPLACE FUNCTION spine.reject_skip_sample_test()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IN ('sample_passed','active') AND NEW.sample_test_required AND NOT NEW.sample_test_passed THEN
    RAISE EXCEPTION 'mapping_plane_violation: sample_test_required is true but sample_test_passed is false'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'active' AND (NEW.hash IS NULL OR NEW.hash = '') THEN
    RAISE EXCEPTION 'mapping_plane_violation: active mapping_versions must have a non-empty hash'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS mapping_versions_reject_skip_sample ON spine.mapping_versions;
CREATE TRIGGER mapping_versions_reject_skip_sample
  BEFORE INSERT OR UPDATE OF status, sample_test_passed, hash ON spine.mapping_versions
  FOR EACH ROW EXECUTE FUNCTION spine.reject_skip_sample_test();
