-- =============================================================================
-- 081_neon_workbench_spine_v1.sql
--
-- SpineWorkspace canonical PostgreSQL implementation for the Spine database.
--
-- The database is intentionally organised by the frozen product contracts:
--   platform   configuration, connections, capabilities, governance, outbox
--   spine      canonical truth, relationships, evidence, events, activities
--   knowledge  documents, chunks, embedding state, hybrid retrieval
--   continuity sessions and governed operational memory
--   product    role-aware Workbench definitions and derived read projections
--
-- This migration does not modify the pre-existing public tables. Those tables
-- are legacy, point-solution stores and are not the canonical Spine v1 path.
-- The browser must access these records only through the authenticated Gateway.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS spine;
CREATE SCHEMA IF NOT EXISTS knowledge;
CREATE SCHEMA IF NOT EXISTS continuity;
CREATE SCHEMA IF NOT EXISTS product;

-- ─── Platform: tenant, activation, capability, governance ──────────────────

CREATE TABLE IF NOT EXISTS platform.tenants (
  id                    TEXT PRIMARY KEY,
  canonical_id          TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  slug                  TEXT NOT NULL UNIQUE,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('draft', 'active', 'suspended', 'archived')),
  settings              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.tenant_config (
  tenant_id             TEXT PRIMARY KEY REFERENCES platform.tenants(id) ON DELETE CASCADE,
  role                  TEXT NOT NULL,
  department            TEXT NOT NULL,
  industry              TEXT,
  organization_type     TEXT,
  schema_version        TEXT NOT NULL DEFAULT 'spine-v1',
  active_domains        TEXT[] NOT NULL DEFAULT '{}',
  depth_matrix          JSONB NOT NULL DEFAULT '{}'::jsonb,
  capability_policy     JSONB NOT NULL DEFAULT '{}'::jsonb,
  onboarding_state      TEXT NOT NULL DEFAULT 'active'
                        CHECK (onboarding_state IN ('draft', 'activating', 'active', 'blocked')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.connector_connections (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  provider              TEXT NOT NULL,
  connection_ref        TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'connected', 'syncing', 'healthy', 'degraded', 'paused', 'failed')),
  scopes                TEXT[] NOT NULL DEFAULT '{}',
  supported_capabilities TEXT[] NOT NULL DEFAULT '{}',
  sync_cursor           JSONB NOT NULL DEFAULT '{}'::jsonb,
  health                JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at        TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider, connection_ref)
);

CREATE INDEX IF NOT EXISTS connector_connections_tenant_status_idx
  ON platform.connector_connections (tenant_id, status);

CREATE TABLE IF NOT EXISTS platform.capabilities (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  capability_key        TEXT NOT NULL,
  provider              TEXT NOT NULL,
  version               TEXT NOT NULL DEFAULT '1.0.0',
  operation             TEXT NOT NULL,
  input_schema          JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema         JSONB NOT NULL DEFAULT '{}'::jsonb,
  governance_mode       TEXT NOT NULL DEFAULT 'approval_required'
                        CHECK (governance_mode IN ('read_only', 'approval_required', 'policy_controlled')),
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('draft', 'active', 'disabled')),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, capability_key, version)
);

CREATE INDEX IF NOT EXISTS capabilities_tenant_status_idx
  ON platform.capabilities (tenant_id, status);

CREATE TABLE IF NOT EXISTS platform.governance_requests (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  capability_key        TEXT NOT NULL,
  subject_kind          TEXT NOT NULL,
  subject_id            TEXT NOT NULL,
  requested_by          TEXT NOT NULL,
  request_payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  decision              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (decision IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  decided_by            TEXT,
  decision_reason       TEXT,
  approval_token        TEXT UNIQUE,
  expires_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at            TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS governance_requests_tenant_pending_idx
  ON platform.governance_requests (tenant_id, created_at DESC)
  WHERE decision = 'pending';

CREATE TABLE IF NOT EXISTS platform.outbox_events (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  event_type            TEXT NOT NULL,
  subject_kind          TEXT NOT NULL,
  subject_id            TEXT NOT NULL,
  destination_provider  TEXT,
  capability_key        TEXT,
  payload               JSONB NOT NULL DEFAULT '{}'::jsonb,
  governance_request_id UUID REFERENCES platform.governance_requests(id) ON DELETE SET NULL,
  status                TEXT NOT NULL DEFAULT 'awaiting_approval'
                        CHECK (status IN ('awaiting_approval', 'queued', 'processing', 'delivered', 'failed', 'dead_letter', 'cancelled')),
  attempts              INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at       TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  last_error            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS outbox_events_ready_idx
  ON platform.outbox_events (status, next_attempt_at, created_at)
  WHERE status IN ('queued', 'failed');

-- ─── Spine: immutable canonical entity history and operational truth ────────

CREATE TABLE IF NOT EXISTS spine.entities (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  canonical_id          TEXT NOT NULL,
  entity_type           TEXT NOT NULL CHECK (entity_type IN (
                          'Organization', 'Workspace', 'Person', 'Team', 'Process', 'Project',
                          'Objective', 'Outcome', 'Asset', 'Knowledge', 'Decision', 'Policy',
                          'Capability', 'Signal', 'Memory', 'Conversation')),
  version               INTEGER NOT NULL CHECK (version > 0),
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('draft', 'active', 'archived', 'suppressed')),
  name                  TEXT,
  domain                TEXT,
  industry              TEXT,
  scope                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  data                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  provenance            JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_from            TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            TEXT,
  search_document       TSVECTOR GENERATED ALWAYS AS (
                          to_tsvector('simple', coalesce(name, '') || ' ' ||
                                      coalesce(data ->> 'summary', '') || ' ' ||
                                      coalesce(data ->> 'description', ''))
                        ) STORED,
  UNIQUE (tenant_id, canonical_id, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx
  ON spine.entities (tenant_id, canonical_id) WHERE valid_until IS NULL;
CREATE INDEX IF NOT EXISTS entities_tenant_type_current_idx
  ON spine.entities (tenant_id, entity_type, updated_at DESC) WHERE valid_until IS NULL;
CREATE INDEX IF NOT EXISTS entities_tenant_status_current_idx
  ON spine.entities (tenant_id, status) WHERE valid_until IS NULL;
CREATE INDEX IF NOT EXISTS entities_data_gin_idx ON spine.entities USING GIN (data);
CREATE INDEX IF NOT EXISTS entities_search_gin_idx ON spine.entities USING GIN (search_document);

CREATE TABLE IF NOT EXISTS spine.relationships (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  source_canonical_id   TEXT NOT NULL,
  source_type           TEXT NOT NULL,
  target_canonical_id   TEXT NOT NULL,
  target_type           TEXT NOT NULL,
  relationship_type     TEXT NOT NULL,
  confidence            NUMERIC(4,3) NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_from            TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            TEXT,
  CHECK (source_canonical_id <> target_canonical_id)
);

CREATE INDEX IF NOT EXISTS relationships_from_current_idx
  ON spine.relationships (tenant_id, source_canonical_id, relationship_type) WHERE valid_until IS NULL;
CREATE INDEX IF NOT EXISTS relationships_to_current_idx
  ON spine.relationships (tenant_id, target_canonical_id, relationship_type) WHERE valid_until IS NULL;

CREATE TABLE IF NOT EXISTS spine.evidence (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  canonical_id          TEXT,
  evidence_type         TEXT NOT NULL CHECK (evidence_type IN (
                          'document', 'attachment', 'image', 'email', 'calendar_event',
                          'message', 'invoice', 'receipt', 'api_record', 'webhook')),
  title                 TEXT NOT NULL,
  excerpt               TEXT,
  source_provider       TEXT,
  source_reference      TEXT,
  storage_provider      TEXT,
  storage_key           TEXT,
  mime_type             TEXT,
  content_hash          TEXT,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  captured_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS evidence_tenant_entity_idx
  ON spine.evidence (tenant_id, canonical_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS evidence_tenant_type_idx
  ON spine.evidence (tenant_id, evidence_type, captured_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS evidence_source_reference_unique_idx
  ON spine.evidence (tenant_id, source_provider, source_reference)
  WHERE source_provider IS NOT NULL AND source_reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS spine.events (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  subject_kind          TEXT NOT NULL,
  subject_id            TEXT NOT NULL,
  canonical_id          TEXT,
  event_type            TEXT NOT NULL CHECK (event_type IN (
                          'created', 'updated', 'status_changed', 'linked', 'unlinked',
                          'promoted', 'governed', 'approved', 'rejected', 'suppressed')),
  actor_type            TEXT NOT NULL CHECK (actor_type IN ('user', 'pipeline', 'connector', 'twin', 'system')),
  actor_id              TEXT,
  correlation_id        TEXT,
  evidence_ids          UUID[] NOT NULL DEFAULT '{}',
  payload               JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_tenant_subject_idx
  ON spine.events (tenant_id, subject_kind, subject_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS events_tenant_occurred_idx
  ON spine.events (tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS events_correlation_idx
  ON spine.events (tenant_id, correlation_id) WHERE correlation_id IS NOT NULL;

-- Activity is an operational primitive, not a seventeenth canonical root concept.
-- Tasks, inbox items, approvals and routine work are represented here and link
-- back to canonical entities through related_canonical_id.
CREATE TABLE IF NOT EXISTS spine.activities (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  activity_type         TEXT NOT NULL DEFAULT 'task'
                        CHECK (activity_type IN ('task', 'message', 'meeting', 'call', 'notification', 'approval')),
  title                 TEXT NOT NULL,
  description           TEXT,
  status                TEXT NOT NULL DEFAULT 'todo'
                        CHECK (status IN ('todo', 'in_progress', 'review', 'done', 'cancelled')),
  priority              TEXT NOT NULL DEFAULT 'medium'
                        CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  due_at                TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  assigned_to           TEXT,
  related_canonical_id  TEXT,
  source_provider       TEXT NOT NULL DEFAULT 'spineworkspace',
  source_reference      TEXT,
  sync_state            TEXT NOT NULL DEFAULT 'local_only'
                        CHECK (sync_state IN ('local_only', 'synced', 'pending_sync', 'conflict', 'failed')),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activities_tenant_status_due_idx
  ON spine.activities (tenant_id, status, due_at NULLS LAST, updated_at DESC);
CREATE INDEX IF NOT EXISTS activities_tenant_related_idx
  ON spine.activities (tenant_id, related_canonical_id) WHERE related_canonical_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS spine.field_definitions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT REFERENCES platform.tenants(id) ON DELETE CASCADE,
  entity_type           TEXT NOT NULL,
  field_key             TEXT NOT NULL,
  semantics             JSONB NOT NULL,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('observed', 'active', 'deprecated')),
  source                TEXT NOT NULL DEFAULT 'base_schema',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, entity_type, field_key)
);

-- ─── Knowledge: evidence extensions and semantic retrieval ─────────────────

CREATE TABLE IF NOT EXISTS knowledge.documents (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  canonical_id          TEXT,
  evidence_id           UUID REFERENCES spine.evidence(id) ON DELETE SET NULL,
  title                 TEXT NOT NULL,
  document_type         TEXT NOT NULL DEFAULT 'document',
  source_provider       TEXT,
  source_reference      TEXT,
  storage_provider      TEXT,
  storage_key           TEXT,
  mime_type             TEXT,
  content_text          TEXT,
  content_hash          TEXT,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('draft', 'active', 'deprecated', 'archived')),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, source_provider, source_reference)
);

CREATE INDEX IF NOT EXISTS documents_tenant_canonical_idx
  ON knowledge.documents (tenant_id, canonical_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS knowledge.document_chunks (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  document_id           UUID NOT NULL REFERENCES knowledge.documents(id) ON DELETE CASCADE,
  chunk_index           INTEGER NOT NULL CHECK (chunk_index >= 0),
  chunk_type            TEXT NOT NULL DEFAULT 'text',
  content               TEXT NOT NULL,
  content_hash          TEXT NOT NULL,
  token_count           INTEGER,
  char_start            INTEGER,
  char_end              INTEGER,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_document       TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, chunk_index),
  UNIQUE (tenant_id, content_hash)
);

CREATE INDEX IF NOT EXISTS document_chunks_tenant_document_idx
  ON knowledge.document_chunks (tenant_id, document_id, chunk_index);
CREATE INDEX IF NOT EXISTS document_chunks_search_gin_idx
  ON knowledge.document_chunks USING GIN (search_document);

CREATE TABLE IF NOT EXISTS knowledge.embedding_models (
  model_key             TEXT PRIMARY KEY,
  dimensions            INTEGER NOT NULL CHECK (dimensions > 0),
  provider              TEXT NOT NULL,
  purpose               TEXT NOT NULL,
  active                BOOLEAN NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge.embeddings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  resource_kind         TEXT NOT NULL CHECK (resource_kind IN ('entity', 'evidence', 'document', 'chunk', 'memory', 'conversation')),
  resource_id           TEXT NOT NULL,
  canonical_id          TEXT,
  model_key             TEXT NOT NULL REFERENCES knowledge.embedding_models(model_key),
  content_hash          TEXT NOT NULL,
  embedding             VECTOR(1536),
  vector_store          TEXT NOT NULL DEFAULT 'pgvector'
                        CHECK (vector_store IN ('pgvector', 'vectorize', 'dual')),
  vector_reference      TEXT,
  status                TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'ready', 'failed', 'stale', 'disabled')),
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedded_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, resource_kind, resource_id, model_key, content_hash)
);

CREATE INDEX IF NOT EXISTS embeddings_tenant_resource_idx
  ON knowledge.embeddings (tenant_id, resource_kind, resource_id, status);
CREATE INDEX IF NOT EXISTS embeddings_vector_hnsw_idx
  ON knowledge.embeddings USING hnsw (embedding vector_cosine_ops) WHERE embedding IS NOT NULL;

CREATE TABLE IF NOT EXISTS knowledge.embedding_jobs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  resource_kind         TEXT NOT NULL,
  resource_id           TEXT NOT NULL,
  canonical_id          TEXT,
  model_key             TEXT NOT NULL REFERENCES knowledge.embedding_models(model_key),
  content_hash          TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'queued'
                        CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempts              INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error                 TEXT,
  requested_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ,
  UNIQUE (tenant_id, resource_kind, resource_id, model_key, content_hash)
);

CREATE INDEX IF NOT EXISTS embedding_jobs_ready_idx
  ON knowledge.embedding_jobs (status, requested_at) WHERE status IN ('queued', 'failed');

-- ─── Continuity: bounded context and governed memory ────────────────────────

CREATE TABLE IF NOT EXISTS continuity.sessions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  actor_id              TEXT NOT NULL,
  conversation_canonical_id TEXT,
  current_context       JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at              TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_tenant_actor_idx
  ON continuity.sessions (tenant_id, actor_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS continuity.messages (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  session_id            UUID NOT NULL REFERENCES continuity.sessions(id) ON DELETE CASCADE,
  role                  TEXT NOT NULL CHECK (role IN ('user', 'twin', 'system', 'tool')),
  content               TEXT NOT NULL,
  evidence_ids          UUID[] NOT NULL DEFAULT '{}',
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_session_created_idx
  ON continuity.messages (session_id, created_at);

CREATE TABLE IF NOT EXISTS continuity.memories (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  canonical_id          TEXT NOT NULL,
  memory_type           TEXT NOT NULL CHECK (memory_type IN ('observation', 'preference', 'commitment', 'decision', 'relationship', 'risk', 'fact')),
  scope                 TEXT NOT NULL CHECK (scope IN ('personal', 'team', 'organization', 'tenant')),
  lifecycle             TEXT NOT NULL DEFAULT 'triaged'
                        CHECK (lifecycle IN ('captured', 'triaged', 'promoted', 'suppressed', 'expired', 'archived')),
  content               TEXT NOT NULL,
  confidence            NUMERIC(4,3) NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
  relevance             NUMERIC(4,3) NOT NULL DEFAULT 0.5 CHECK (relevance BETWEEN 0 AND 1),
  related_canonical_ids TEXT[] NOT NULL DEFAULT '{}',
  evidence_ids          UUID[] NOT NULL DEFAULT '{}',
  expires_at            TIMESTAMPTZ,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, canonical_id)
);

CREATE INDEX IF NOT EXISTS memories_tenant_lifecycle_idx
  ON continuity.memories (tenant_id, lifecycle, updated_at DESC);
CREATE INDEX IF NOT EXISTS memories_related_entities_gin_idx
  ON continuity.memories USING GIN (related_canonical_ids);

-- ─── Product: definitions and workbench-sized derived truth ─────────────────

CREATE TABLE IF NOT EXISTS product.workbench_definitions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workbench_key         TEXT NOT NULL,
  role                  TEXT NOT NULL,
  department            TEXT NOT NULL,
  industry              TEXT,
  modules               JSONB NOT NULL DEFAULT '[]'::jsonb,
  entity_types          TEXT[] NOT NULL DEFAULT '{}',
  capability_keys       TEXT[] NOT NULL DEFAULT '{}',
  kpi_definitions       JSONB NOT NULL DEFAULT '[]'::jsonb,
  field_visibility      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('draft', 'active', 'archived')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, workbench_key)
);

CREATE INDEX IF NOT EXISTS workbench_definitions_lookup_idx
  ON product.workbench_definitions (role, department, status);

CREATE TABLE IF NOT EXISTS product.active_context (
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  actor_id              TEXT NOT NULL,
  workbench_key         TEXT NOT NULL,
  route                 TEXT NOT NULL,
  focused_canonical_id  TEXT,
  context               JSONB NOT NULL DEFAULT '{}'::jsonb,
  observed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at            TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, actor_id)
);

-- Current entity/relationship views are the only relational truth consumers
-- should need for a role-specific Workbench projection.
CREATE OR REPLACE VIEW spine.current_entities AS
  SELECT * FROM spine.entities WHERE valid_until IS NULL;

CREATE OR REPLACE VIEW spine.current_relationships AS
  SELECT * FROM spine.relationships WHERE valid_until IS NULL;

CREATE OR REPLACE VIEW product.workbench_overview AS
SELECT
  t.id AS tenant_id,
  (SELECT count(*) FROM spine.current_entities e WHERE e.tenant_id = t.id AND e.status = 'active') AS active_entities,
  (SELECT count(*) FROM spine.activities a WHERE a.tenant_id = t.id AND a.status NOT IN ('done', 'cancelled')) AS open_work_items,
  (SELECT count(*) FROM spine.activities a WHERE a.tenant_id = t.id AND a.due_at < now() AND a.status NOT IN ('done', 'cancelled')) AS overdue_work_items,
  (SELECT count(*) FROM platform.governance_requests g WHERE g.tenant_id = t.id AND g.decision = 'pending') AS pending_approvals,
  (SELECT count(*) FROM spine.current_entities e WHERE e.tenant_id = t.id AND e.entity_type = 'Signal' AND e.status = 'active') AS active_signals,
  (SELECT count(*) FROM knowledge.documents d WHERE d.tenant_id = t.id AND d.status = 'active') AS active_documents,
  (SELECT count(*) FROM continuity.memories m WHERE m.tenant_id = t.id AND m.lifecycle IN ('triaged', 'promoted')) AS available_memories,
  (SELECT max(e.valid_from) FROM spine.current_entities e WHERE e.tenant_id = t.id) AS spine_fresh_at
FROM platform.tenants t;

-- ─── Safe canonical write functions ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION spine.record_event(
  p_tenant_id TEXT,
  p_subject_kind TEXT,
  p_subject_id TEXT,
  p_canonical_id TEXT,
  p_event_type TEXT,
  p_actor_type TEXT,
  p_actor_id TEXT DEFAULT NULL,
  p_correlation_id TEXT DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::jsonb
) RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE v_event_id UUID;
BEGIN
  INSERT INTO spine.events (
    tenant_id, subject_kind, subject_id, canonical_id, event_type,
    actor_type, actor_id, correlation_id, payload
  ) VALUES (
    p_tenant_id, p_subject_kind, p_subject_id, p_canonical_id, p_event_type,
    p_actor_type, p_actor_id, p_correlation_id, p_payload
  ) RETURNING id INTO v_event_id;
  RETURN v_event_id;
END;
$$;

CREATE OR REPLACE FUNCTION spine.write_entity(
  p_tenant_id TEXT,
  p_canonical_id TEXT,
  p_entity_type TEXT,
  p_name TEXT,
  p_status TEXT DEFAULT 'active',
  p_domain TEXT DEFAULT NULL,
  p_industry TEXT DEFAULT NULL,
  p_scope JSONB DEFAULT '{}'::jsonb,
  p_data JSONB DEFAULT '{}'::jsonb,
  p_metadata JSONB DEFAULT '{}'::jsonb,
  p_provenance JSONB DEFAULT '{}'::jsonb,
  p_actor_type TEXT DEFAULT 'system',
  p_actor_id TEXT DEFAULT NULL,
  p_correlation_id TEXT DEFAULT NULL
) RETURNS spine.entities
LANGUAGE plpgsql
AS $$
DECLARE
  v_current spine.entities;
  v_written spine.entities;
  v_event_type TEXT;
BEGIN
  SELECT * INTO v_current
  FROM spine.entities
  WHERE tenant_id = p_tenant_id AND canonical_id = p_canonical_id AND valid_until IS NULL
  FOR UPDATE;

  IF FOUND THEN
    IF v_current.entity_type = p_entity_type
      AND v_current.status = p_status
      AND v_current.name IS NOT DISTINCT FROM p_name
      AND v_current.domain IS NOT DISTINCT FROM p_domain
      AND v_current.industry IS NOT DISTINCT FROM p_industry
      AND v_current.scope = p_scope
      AND v_current.data = p_data
      AND v_current.metadata = p_metadata
      AND v_current.provenance = p_provenance THEN
      RETURN v_current;
    END IF;
    UPDATE spine.entities SET valid_until = now()
    WHERE id = v_current.id;
    v_event_type := CASE WHEN v_current.status IS DISTINCT FROM p_status THEN 'status_changed' ELSE 'updated' END;
  ELSE
    v_event_type := 'created';
  END IF;

  INSERT INTO spine.entities (
    tenant_id, canonical_id, entity_type, version, status, name, domain, industry,
    scope, data, metadata, provenance, created_by
  ) VALUES (
    p_tenant_id, p_canonical_id, p_entity_type,
    COALESCE(v_current.version, 0) + 1, p_status, p_name, p_domain, p_industry,
    p_scope, p_data, p_metadata, p_provenance, p_actor_id
  ) RETURNING * INTO v_written;

  PERFORM spine.record_event(
    p_tenant_id, 'entity', v_written.id::text, p_canonical_id, v_event_type,
    p_actor_type, p_actor_id, p_correlation_id,
    jsonb_build_object('version', v_written.version, 'entity_type', p_entity_type)
  );
  RETURN v_written;
END;
$$;

CREATE OR REPLACE FUNCTION spine.update_activity(
  p_tenant_id TEXT,
  p_activity_id UUID,
  p_patch JSONB,
  p_actor_id TEXT DEFAULT NULL,
  p_correlation_id TEXT DEFAULT NULL
) RETURNS spine.activities
LANGUAGE plpgsql
AS $$
DECLARE
  v_before spine.activities;
  v_after spine.activities;
BEGIN
  SELECT * INTO v_before FROM spine.activities
  WHERE id = p_activity_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'activity not found';
  END IF;

  UPDATE spine.activities
  SET
    title = COALESCE(p_patch ->> 'title', title),
    description = COALESCE(p_patch ->> 'description', description),
    status = COALESCE(p_patch ->> 'status', status),
    priority = COALESCE(p_patch ->> 'priority', priority),
    due_at = CASE WHEN p_patch ? 'due_at' THEN NULLIF(p_patch ->> 'due_at', '')::timestamptz ELSE due_at END,
    assigned_to = CASE WHEN p_patch ? 'assigned_to' THEN NULLIF(p_patch ->> 'assigned_to', '') ELSE assigned_to END,
    related_canonical_id = CASE WHEN p_patch ? 'related_canonical_id' THEN NULLIF(p_patch ->> 'related_canonical_id', '') ELSE related_canonical_id END,
    metadata = metadata || COALESCE(p_patch -> 'metadata', '{}'::jsonb),
    completed_at = CASE
      WHEN COALESCE(p_patch ->> 'status', status) = 'done' AND completed_at IS NULL THEN now()
      WHEN COALESCE(p_patch ->> 'status', status) <> 'done' THEN NULL
      ELSE completed_at
    END,
    sync_state = CASE WHEN source_provider <> 'spineworkspace' THEN 'pending_sync' ELSE sync_state END,
    updated_at = now()
  WHERE id = p_activity_id AND tenant_id = p_tenant_id
  RETURNING * INTO v_after;

  PERFORM spine.record_event(
    p_tenant_id, 'activity', v_after.id::text, v_after.related_canonical_id,
    CASE WHEN v_before.status IS DISTINCT FROM v_after.status THEN 'status_changed' ELSE 'updated' END,
    'user', p_actor_id, p_correlation_id,
    jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after))
  );

  IF v_after.source_provider <> 'spineworkspace' THEN
    INSERT INTO platform.outbox_events (
      tenant_id, event_type, subject_kind, subject_id, destination_provider, payload, status
    ) VALUES (
      p_tenant_id, 'activity.updated', 'activity', v_after.id::text, v_after.source_provider,
      jsonb_build_object('activity_id', v_after.id, 'patch', p_patch), 'awaiting_approval'
    );
  END IF;
  RETURN v_after;
END;
$$;

CREATE OR REPLACE FUNCTION knowledge.hybrid_search(
  p_tenant_id TEXT,
  p_query_embedding VECTOR,
  p_query_text TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 10
) RETURNS TABLE (
  resource_kind TEXT,
  resource_id TEXT,
  canonical_id TEXT,
  content TEXT,
  similarity NUMERIC,
  keyword_rank NUMERIC,
  combined_score NUMERIC,
  metadata JSONB
)
LANGUAGE sql
STABLE
AS $$
  WITH candidates AS (
    SELECT
      e.resource_kind,
      e.resource_id,
      e.canonical_id,
      c.content,
      e.embedding,
      e.metadata,
      CASE WHEN p_query_embedding IS NULL THEN 0
           ELSE 1 - (e.embedding <=> p_query_embedding) END AS similarity,
      CASE WHEN p_query_text IS NULL THEN 0
           ELSE ts_rank(c.search_document, websearch_to_tsquery('simple', p_query_text)) END AS keyword_rank
    FROM knowledge.embeddings e
    JOIN knowledge.document_chunks c ON e.resource_kind = 'chunk' AND e.resource_id = c.id::text
    WHERE e.tenant_id = p_tenant_id AND e.status = 'ready'
      AND (p_query_embedding IS NULL OR e.embedding IS NOT NULL)
  )
  SELECT
    resource_kind, resource_id, canonical_id, content,
    similarity::numeric, keyword_rank::numeric,
    (similarity * 0.7 + keyword_rank * 0.3)::numeric AS combined_score,
    metadata
  FROM candidates
  ORDER BY (similarity * 0.7 + keyword_rank * 0.3) DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
$$;

COMMENT ON SCHEMA spine IS 'Canonical connected model of operational truth; append-only entity versions, relationships, evidence and events.';
COMMENT ON SCHEMA knowledge IS 'Derived evidence and semantic retrieval. It informs truth but is never truth by itself.';
COMMENT ON SCHEMA continuity IS 'Bounded session context and governed memory. Memory informs the Spine; it does not replace it.';
COMMENT ON SCHEMA product IS 'Role-specific Workbench projections. The browser receives these only through the authenticated Gateway.';
