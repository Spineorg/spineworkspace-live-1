-- =============================================================================
-- 084_spine_memory_continuity_reconciliation.sql
--
-- G-23: the Memory & Continuity surface contracts bind to a table family that
-- no migration created. This adds the canonical persistence for:
--   spine.memory_items            (surface id: spine_memory_items)
--   spine.memory_candidates       (surface id: spine_memory_candidates)
--   spine.memory_promotions       (surface id: spine_memory_promotions)
--   spine.continuity_runs         (surface id: spine_continuity_runs — Canon 6.1 §19)
--   spine.continuity_checkpoints  (surface id: spine_continuity_checkpoints)
--   spine.continuity_episodes     (surface id: spine_continuity_episodes)
--   spine.reconciliation_records  (surface id: spine_reconciliation_records)
--
-- Surface contracts: packages/contracts/src/surfaces/platform.ts (memoryContinuitySurface),
-- packages/contracts/src/surfaces/admin.ts. Governed commands memory.promote /
-- continuity.checkpoint bind to these tables through the Projection Platform.
--
-- Three memory boundaries (Founder Canon): organizational memory is the only
-- canonical plane here; personal and AI continuity records carry their scope
-- explicitly and never promote without the governed path below.
-- =============================================================================

-- ─── 1. MEMORY ITEMS ─────────────────────────────────────────────────────────
-- Durable memory records across the three canon scopes.

CREATE TABLE IF NOT EXISTS spine.memory_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  memory_scope          TEXT NOT NULL CHECK (memory_scope IN ('organizational', 'personal', 'ai_continuity')),
  memory_type           TEXT NOT NULL,
  subject_refs          JSONB NOT NULL DEFAULT '{}'::jsonb,
  content               JSONB NOT NULL DEFAULT '{}'::jsonb,
  canonical_entity_type TEXT,
  canonical_record_id   TEXT,
  origin                TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human', 'ai', 'connector', 'system')),
  confidence            DECIMAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  classification        TEXT,
  visibility_scope      TEXT NOT NULL DEFAULT 'tenant' CHECK (visibility_scope IN ('tenant', 'team', 'private', 'restricted')),
  promotion_status      TEXT NOT NULL DEFAULT 'candidate' CHECK (promotion_status IN ('candidate', 'approved', 'rejected', 'promoted', 'expired')),
  evidence_refs         JSONB NOT NULL DEFAULT '[]'::jsonb,
  owner_id              TEXT,
  status                TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'archived', 'suppressed')),
  valid_from            TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS memory_items_tenant_scope_status_idx
  ON spine.memory_items (tenant_id, memory_scope, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS memory_items_tenant_subject_idx
  ON spine.memory_items USING GIN (subject_refs);

-- ─── 2. MEMORY CANDIDATES (promotion queue) ──────────────────────────────────
-- Information that exists vs. information the organization decided to keep.

CREATE TABLE IF NOT EXISTS spine.memory_candidates (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  memory_item_id        UUID REFERENCES spine.memory_items(id) ON DELETE SET NULL,
  memory_scope          TEXT NOT NULL DEFAULT 'organizational' CHECK (memory_scope IN ('organizational', 'personal', 'ai_continuity')),
  memory_type           TEXT NOT NULL,
  subject_refs          JSONB NOT NULL DEFAULT '{}'::jsonb,
  canonical_domain      TEXT,
  canonical_entity_type TEXT,
  content               JSONB NOT NULL DEFAULT '{}'::jsonb,
  proposed_by           TEXT NOT NULL,
  proposed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  origin                TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human', 'ai', 'connector', 'system')),
  confidence            DECIMAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  promotion_status      TEXT NOT NULL DEFAULT 'pending' CHECK (promotion_status IN ('pending', 'in_review', 'approved', 'rejected')),
  reviewed_by           TEXT,
  reviewed_at           TIMESTAMPTZ,
  rejection_reason      TEXT,
  committed_at          TIMESTAMPTZ,
  canonical_record_id   TEXT,
  canonical_version     INTEGER,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS memory_candidates_tenant_status_idx
  ON spine.memory_candidates (tenant_id, promotion_status, proposed_at DESC);

-- ─── 3. MEMORY PROMOTIONS (governed decisions) ───────────────────────────────
-- The audit trail of every promotion decision.

CREATE TABLE IF NOT EXISTS spine.memory_promotions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  candidate_id          UUID NOT NULL REFERENCES spine.memory_candidates(id) ON DELETE CASCADE,
  memory_item_id        UUID REFERENCES spine.memory_items(id) ON DELETE SET NULL,
  decision              TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  decided_by            TEXT NOT NULL,
  authority_basis       TEXT,
  notes                 TEXT,
  decided_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS memory_promotions_tenant_decided_idx
  ON spine.memory_promotions (tenant_id, decided_at DESC);

-- ─── 4. CONTINUITY RUNS (Canon 6.1 §19) ──────────────────────────────────────
-- One traceable lifecycle: intent → context → capability → governance →
-- execution → outcome → verification → reconciliation → resulting state.

CREATE TABLE IF NOT EXISTS spine.continuity_runs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  work_id               TEXT,
  initiating_principal  TEXT NOT NULL,
  context_snapshot_ref  TEXT,
  intent                TEXT,
  capability_id         TEXT,
  governance_decision_id TEXT,
  approval_ref          TEXT,
  execution_plan_ref    TEXT,
  provider_route        TEXT,
  execution_id          TEXT,
  outcome_ref           TEXT,
  verification_ref      TEXT,
  reconciliation_ref    TEXT,
  resulting_entity_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  memory_refs           JSONB NOT NULL DEFAULT '[]'::jsonb,
  projection_refs       JSONB NOT NULL DEFAULT '[]'::jsonb,
  status                TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'verifying', 'reconciling', 'complete', 'failed')),
  started_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ,
  failure_reason        TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS continuity_runs_tenant_status_idx
  ON spine.continuity_runs (tenant_id, status, started_at DESC);
CREATE INDEX IF NOT EXISTS continuity_runs_tenant_work_idx
  ON spine.continuity_runs (tenant_id, work_id);

-- ─── 5. CONTINUITY CHECKPOINTS ───────────────────────────────────────────────
-- Periodic snapshots for fast resumption of runs and sessions.

CREATE TABLE IF NOT EXISTS spine.continuity_checkpoints (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  run_id                UUID REFERENCES spine.continuity_runs(id) ON DELETE SET NULL,
  session_ref           TEXT,
  checkpoint_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  event_range           JSONB NOT NULL DEFAULT '{}'::jsonb,
  compressed_state      TEXT,
  model_context         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS continuity_checkpoints_tenant_idx
  ON spine.continuity_checkpoints (tenant_id, checkpoint_at DESC);

-- ─── 6. CONTINUITY EPISODES ──────────────────────────────────────────────────
-- OODA-style episode groupings across runs (observe → orient → decide → act).

CREATE TABLE IF NOT EXISTS spine.continuity_episodes (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  episode_type          TEXT NOT NULL,
  subject_refs          JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary               TEXT,
  related_run_ids       JSONB NOT NULL DEFAULT '[]'::jsonb,
  status                TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'superseded')),
  started_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at              TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS continuity_episodes_tenant_status_idx
  ON spine.continuity_episodes (tenant_id, status, started_at DESC);

-- ─── 7. RECONCILIATION RECORDS ───────────────────────────────────────────────
-- Execution is not completion: verify → reconcile → canonical update.

CREATE TABLE IF NOT EXISTS spine.reconciliation_records (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  run_id                UUID REFERENCES spine.continuity_runs(id) ON DELETE SET NULL,
  outcome_event_ref     TEXT,
  verification_state    TEXT NOT NULL DEFAULT 'pending' CHECK (verification_state IN ('pending', 'verified', 'failed')),
  reconciliation_state  TEXT NOT NULL DEFAULT 'pending' CHECK (reconciliation_state IN ('pending', 'matched', 'mismatch', 'resolved')),
  mismatch_reason       TEXT,
  canonical_update_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolved_by           TEXT,
  resolved_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reconciliation_records_tenant_state_idx
  ON spine.reconciliation_records (tenant_id, reconciliation_state, created_at DESC);
CREATE INDEX IF NOT EXISTS reconciliation_records_run_idx
  ON spine.reconciliation_records (run_id);
