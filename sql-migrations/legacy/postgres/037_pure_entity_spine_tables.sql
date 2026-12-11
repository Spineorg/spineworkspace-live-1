-- ============================================================================
-- SpineWorkspace Pure Entity Spine Tables
-- ============================================================================
-- Date: 2026-07-28
-- Purpose:
--   Introduce typed canonical entity tables so each durable entity family
--   lives in its own table, while the legacy generic `spine_entities` table
--   remains available as a compatibility read/write path during cutover.
--
-- Notes:
--   - Shared public schema; tenant isolation remains row-scoped via tenant_id.
--   - These tables are additive and do not remove the existing generic model.
--   - Projections remain RBAC-scoped read models and never become truth tables.
-- ============================================================================

-- ============================================================================
-- Root concept tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_persons (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  person_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  email                        TEXT,
  phone                        TEXT,
  title                        TEXT,
  department                   TEXT,
  seniority                    TEXT,
  timezone                     TEXT,
  preferred_language           TEXT,
  first_seen_at                TIMESTAMPTZ,
  last_seen_at                 TIMESTAMPTZ,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_teams (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id                      TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  team_type                    TEXT,
  department                   TEXT,
  manager_person_id            TEXT,
  description                  TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_processes (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  process_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  process_type                 TEXT,
  phase                        TEXT,
  owner_person_id              TEXT,
  owner_team_id                TEXT,
  description                  TEXT,
  start_date                   TIMESTAMPTZ,
  target_end_date              TIMESTAMPTZ,
  actual_end_date              TIMESTAMPTZ,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_projects (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  name                         TEXT NOT NULL,
  description                  TEXT,
  project_type                 TEXT,
  phase                        TEXT,
  priority                     TEXT,
  health_status                TEXT,
  percent_complete             INTEGER,
  start_date                   TIMESTAMPTZ,
  target_end_date              TIMESTAMPTZ,
  actual_end_date              TIMESTAMPTZ,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_objectives (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  objective_id                 TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  description                  TEXT,
  objective_type               TEXT,
  owner_person_id              TEXT,
  owner_team_id                TEXT,
  target_metric                TEXT,
  target_value                 NUMERIC(18,4),
  current_value                NUMERIC(18,4),
  unit                         TEXT,
  target_date                  TIMESTAMPTZ,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_outcomes (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  outcome_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'observed',
  name                         TEXT NOT NULL,
  description                  TEXT,
  outcome_type                 TEXT,
  owner_person_id              TEXT,
  owner_team_id                TEXT,
  outcome_date                 TIMESTAMPTZ,
  measured_value               NUMERIC(18,4),
  unit                         TEXT,
  source_event_id              TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_assets (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  asset_id                     TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  asset_type                   TEXT,
  asset_subtype                TEXT,
  owner_person_id              TEXT,
  owner_team_id                TEXT,
  external_uri                 TEXT,
  mime_type                    TEXT,
  checksum                     TEXT,
  size_bytes                   BIGINT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_signals (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  signal_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  name                         TEXT NOT NULL,
  signal_type                  TEXT,
  severity                     TEXT,
  score                        NUMERIC(8,4),
  entity_type                  TEXT,
  entity_id                    TEXT,
  detected_at                  TIMESTAMPTZ,
  expires_at                   TIMESTAMPTZ,
  summary                      TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'spine_conversations'
  ) THEN
    CREATE TABLE spine_conversations (
      id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      conversation_id              TEXT NOT NULL UNIQUE,
      tenant_id                    TEXT NOT NULL,
      workspace_id                 TEXT,
      canonical_id                 TEXT NOT NULL,
      version                      BIGINT NOT NULL DEFAULT 1,
      status                       TEXT NOT NULL DEFAULT 'active',
      subject                      TEXT,
      conversation_type            TEXT,
      channel                      TEXT,
      owner_person_id              TEXT,
      owner_team_id                TEXT,
      started_at                   TIMESTAMPTZ,
      ended_at                     TIMESTAMPTZ,
      last_activity_at             TIMESTAMPTZ,
      source_class                 TEXT,
      confidence                   NUMERIC(5,4) DEFAULT 1.0,
      provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
      metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, canonical_id, version)
    );
  ELSE
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS conversation_id TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'legacy';
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS canonical_id TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS subject TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS conversation_type TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS channel TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS owner_team_id TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS source_class TEXT;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE spine_conversations ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

    UPDATE spine_conversations
    SET conversation_id = COALESCE(conversation_id, 'conv_' || replace(id::text, '-', '')),
        canonical_id = COALESCE(canonical_id, source_id, 'conv_' || replace(id::text, '-', '')),
        subject = COALESCE(subject, summary),
        channel = COALESCE(channel, channel_name),
        last_activity_at = COALESCE(last_activity_at, updated_at, created_at),
        source_class = COALESCE(source_class, source_type::text),
        metadata_jsonb = CASE
          WHEN metadata_jsonb = '{}'::jsonb AND metadata IS NOT NULL THEN metadata
          ELSE metadata_jsonb
        END
    WHERE conversation_id IS NULL
       OR canonical_id IS NULL
       OR subject IS NULL
       OR channel IS NULL
       OR last_activity_at IS NULL
       OR source_class IS NULL
       OR metadata_jsonb = '{}'::jsonb;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS spine_activities (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  activity_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'pending',
  name                         TEXT NOT NULL,
  activity_type                TEXT,
  state                        TEXT,
  actor_person_id              TEXT,
  related_entity_type          TEXT,
  related_entity_id            TEXT,
  due_at                       TIMESTAMPTZ,
  started_at                   TIMESTAMPTZ,
  completed_at                 TIMESTAMPTZ,
  summary                      TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_timelines (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  timeline_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'open',
  name                         TEXT NOT NULL,
  timeline_type                TEXT,
  subject_entity_type          TEXT,
  subject_entity_id            TEXT,
  opened_at                    TIMESTAMPTZ,
  closed_at                    TIMESTAMPTZ,
  current_state                TEXT,
  summary                      TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

-- ============================================================================
-- Durable day-to-day entity tables
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'spine_tasks'
  ) THEN
    CREATE TABLE spine_tasks (
      id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      task_id                      TEXT NOT NULL UNIQUE,
      tenant_id                    TEXT NOT NULL,
      workspace_id                 TEXT,
      canonical_id                 TEXT NOT NULL,
      version                      BIGINT NOT NULL DEFAULT 1,
      status                       TEXT NOT NULL DEFAULT 'open',
      title                        TEXT NOT NULL,
      description                  TEXT,
      priority                     TEXT,
      task_type                    TEXT,
      assigned_to_person_id        TEXT,
      owner_team_id                TEXT,
      related_entity_type          TEXT,
      related_entity_id            TEXT,
      due_date                     TIMESTAMPTZ,
      completed_at                 TIMESTAMPTZ,
      source_system                TEXT,
      external_id                  TEXT,
      source_class                 TEXT,
      confidence                   NUMERIC(5,4) DEFAULT 1.0,
      provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
      metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, canonical_id, version)
    );
  ELSE
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS task_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'legacy';
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS canonical_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS task_type TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS assigned_to_person_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS owner_team_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS related_entity_type TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS related_entity_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS source_system TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS external_id TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS source_class TEXT;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE spine_tasks ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

    UPDATE spine_tasks
    SET task_id = COALESCE(task_id, 'task_' || replace(id::text, '-', '')),
        canonical_id = COALESCE(canonical_id, source_id, 'task_' || replace(id::text, '-', '')),
        assigned_to_person_id = COALESCE(assigned_to_person_id, assignee_id::text),
        source_system = COALESCE(source_system, source_type::text),
        external_id = COALESCE(external_id, source_id),
        source_class = COALESCE(source_class, source_type::text),
        metadata_jsonb = CASE
          WHEN metadata_jsonb = '{}'::jsonb AND metadata IS NOT NULL THEN metadata
          ELSE metadata_jsonb
        END
    WHERE task_id IS NULL
       OR canonical_id IS NULL
       OR assigned_to_person_id IS NULL
       OR source_system IS NULL
       OR external_id IS NULL
       OR source_class IS NULL
       OR metadata_jsonb = '{}'::jsonb;
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'spine_meetings'
  ) THEN
    CREATE TABLE spine_meetings (
      id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      meeting_id                   TEXT NOT NULL UNIQUE,
      tenant_id                    TEXT NOT NULL,
      workspace_id                 TEXT,
      canonical_id                 TEXT NOT NULL,
      version                      BIGINT NOT NULL DEFAULT 1,
      status                       TEXT NOT NULL DEFAULT 'scheduled',
      title                        TEXT NOT NULL,
      description                  TEXT,
      meeting_type                 TEXT,
      channel                      TEXT,
      organizer_person_id          TEXT,
      related_entity_type          TEXT,
      related_entity_id            TEXT,
      scheduled_start_at           TIMESTAMPTZ,
      scheduled_end_at             TIMESTAMPTZ,
      actual_start_at              TIMESTAMPTZ,
      actual_end_at                TIMESTAMPTZ,
      source_system                TEXT,
      external_id                  TEXT,
      source_class                 TEXT,
      confidence                   NUMERIC(5,4) DEFAULT 1.0,
      provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
      metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, canonical_id, version)
    );
  ELSE
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS workspace_id TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS canonical_id TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'scheduled';
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS title TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS description TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS meeting_type TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS channel TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS organizer_person_id TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS related_entity_type TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS related_entity_id TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS actual_start_at TIMESTAMPTZ;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS actual_end_at TIMESTAMPTZ;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS source_system TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS external_id TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS source_class TEXT;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE spine_meetings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

    UPDATE spine_meetings
    SET canonical_id = COALESCE(canonical_id, meeting_id, 'meeting_' || replace(id::text, '-', '')),
        status = COALESCE(status, state::text, 'scheduled'),
        title = COALESCE(title, meeting_id, 'Meeting'),
        source_system = COALESCE(source_system, 'calendar'),
        external_id = COALESCE(external_id, calendar_event_id),
        source_class = COALESCE(source_class, 'meeting'),
        metadata_jsonb = CASE
          WHEN metadata_jsonb = '{}'::jsonb THEN jsonb_build_object(
            'calendar_event_id', calendar_event_id,
            'notes_document_id', notes_document_id,
            'transcript_blob_id', transcript_blob_id,
            'action_items_extracted', action_items_extracted
          )
          ELSE metadata_jsonb
        END
    WHERE canonical_id IS NULL
       OR title IS NULL
       OR source_system IS NULL
       OR source_class IS NULL
       OR metadata_jsonb = '{}'::jsonb;
  END IF;
END
$$;

-- ============================================================================
-- Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_spine_persons_tenant_canonical ON spine_persons(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_persons_tenant_status ON spine_persons(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_persons_tenant_email ON spine_persons(tenant_id, email);

CREATE INDEX IF NOT EXISTS idx_spine_teams_tenant_canonical ON spine_teams(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_teams_tenant_status ON spine_teams(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_processes_tenant_canonical ON spine_processes(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_processes_tenant_status ON spine_processes(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_projects_tenant_canonical ON spine_projects(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_projects_tenant_status ON spine_projects(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_objectives_tenant_canonical ON spine_objectives(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_objectives_tenant_status ON spine_objectives(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_outcomes_tenant_canonical ON spine_outcomes(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_outcomes_tenant_status ON spine_outcomes(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_assets_tenant_canonical ON spine_assets(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_assets_tenant_status ON spine_assets(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_signals_tenant_canonical ON spine_signals(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_signals_tenant_status ON spine_signals(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_signals_tenant_entity ON spine_signals(tenant_id, entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_spine_conversations_tenant_canonical ON spine_conversations(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_conversations_tenant_status ON spine_conversations(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_activities_tenant_canonical ON spine_activities(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_activities_tenant_status ON spine_activities(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_activities_tenant_related ON spine_activities(tenant_id, related_entity_type, related_entity_id);

CREATE INDEX IF NOT EXISTS idx_spine_timelines_tenant_canonical ON spine_timelines(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_timelines_tenant_status ON spine_timelines(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_timelines_tenant_subject ON spine_timelines(tenant_id, subject_entity_type, subject_entity_id);

CREATE INDEX IF NOT EXISTS idx_spine_tasks_tenant_canonical ON spine_tasks(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_tasks_tenant_status ON spine_tasks(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_tasks_tenant_due_date ON spine_tasks(tenant_id, due_date);
CREATE INDEX IF NOT EXISTS idx_spine_tasks_tenant_assigned ON spine_tasks(tenant_id, assigned_to_person_id);

CREATE INDEX IF NOT EXISTS idx_spine_meetings_tenant_canonical ON spine_meetings(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_meetings_tenant_status ON spine_meetings(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_meetings_tenant_schedule ON spine_meetings(tenant_id, scheduled_start_at);
