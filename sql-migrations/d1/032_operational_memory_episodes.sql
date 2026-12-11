-- Operational memory episodes (D1).
--
-- Access model: the operational tier is open to agents and the external world
-- through scoped grants; the fortress (Neon spine.continuity_episodes) is access
-- protected. An episode is born here. It reaches the fortress only through an
-- organizational promotion, after which the row below is a read-only mirror.
--
-- Scope rules (ADR-2026-09-04-14): organizational, human (private by default),
-- ai (bounded, never canonical by default). Human and ai rows must name an owner.
--
-- Fresh-table contract; nothing existing is rebuilt.
CREATE TABLE IF NOT EXISTS memory_episodes (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  scope             TEXT NOT NULL CHECK (scope IN ('organizational', 'human', 'ai')),
  owner_id          TEXT,
  episode_type      TEXT NOT NULL,
  phase             TEXT CHECK (phase IS NULL OR phase IN ('observe', 'orient', 'decide', 'act')),
  trigger_ref       TEXT,
  summary           TEXT,
  subject_refs      TEXT NOT NULL DEFAULT '{}',
  related_run_ids   TEXT NOT NULL DEFAULT '[]',
  evidence_refs     TEXT NOT NULL DEFAULT '[]',
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'superseded')),

  -- Execution identity and raw capture, required before any promotion.
  work_id           TEXT,
  trace_id          TEXT NOT NULL,
  correlation_id    TEXT NOT NULL,
  causation_id      TEXT,
  capture_hash      TEXT NOT NULL,
  source_event_id   TEXT,
  idempotency_key   TEXT NOT NULL,

  -- Who wrote it. Resolved server-side from the grant, never from the payload.
  written_by_kind   TEXT NOT NULL CHECK (written_by_kind IN ('service', 'agent', 'external', 'human')),
  written_by_id     TEXT NOT NULL,

  -- Promotion mirror. The fortress row is authoritative; this only points at it.
  promotion_id      TEXT,
  promotion_state   TEXT,
  promoted_at       TEXT,

  started_at        TEXT NOT NULL,
  ended_at          TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  CHECK (scope = 'organizational' OR owner_id IS NOT NULL),
  CHECK (promoted_at IS NULL OR (scope = 'organizational' AND promotion_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS memory_episodes_idempotency_uidx
  ON memory_episodes (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS memory_episodes_tenant_scope_idx
  ON memory_episodes (tenant_id, scope, status, started_at DESC);
CREATE INDEX IF NOT EXISTS memory_episodes_owner_idx
  ON memory_episodes (tenant_id, scope, owner_id);

-- Once promoted, an episode is immutable and undeletable here. A correction is a
-- new episode that supersedes it through a new promotion.
CREATE TRIGGER IF NOT EXISTS memory_episodes_promoted_immutable
BEFORE UPDATE ON memory_episodes
WHEN OLD.promoted_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'promoted memory episode is immutable; supersede through a new promotion');
END;

CREATE TRIGGER IF NOT EXISTS memory_episodes_promoted_undeletable
BEFORE DELETE ON memory_episodes
WHEN OLD.promoted_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'promoted memory episode cannot be deleted');
END;
