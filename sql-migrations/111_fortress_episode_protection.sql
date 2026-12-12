-- =============================================================================
-- 111_fortress_episode_protection.sql
--
-- Access model: the operational tier (D1 memory_episodes) is open to agents and
-- the external world; the fortress is access protected. spine.continuity_episodes
-- is the fortress side of memory episodes. A row exists here only because an
-- organizational promotion committed it, and it is append-oriented afterwards.
--
-- Additive and safe on existing data: new columns are nullable, the promotion
-- requirement is added NOT VALID so it binds new rows without rewriting old ones.
-- No code writes this table today (checked 2026-11-05).
-- =============================================================================

SET search_path TO spine, public;

ALTER TABLE spine.continuity_episodes
  ADD COLUMN IF NOT EXISTS scope             TEXT NOT NULL DEFAULT 'organizational',
  ADD COLUMN IF NOT EXISTS promotion_id      TEXT,
  ADD COLUMN IF NOT EXISTS source_episode_id TEXT,
  ADD COLUMN IF NOT EXISTS capture_hash      TEXT,
  ADD COLUMN IF NOT EXISTS trace_id          TEXT,
  ADD COLUMN IF NOT EXISTS correlation_id    TEXT,
  ADD COLUMN IF NOT EXISTS promoted_at       TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'continuity_episodes_org_scope_only'
  ) THEN
    ALTER TABLE spine.continuity_episodes
      ADD CONSTRAINT continuity_episodes_org_scope_only CHECK (scope = 'organizational');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'continuity_episodes_requires_promotion'
  ) THEN
    ALTER TABLE spine.continuity_episodes
      ADD CONSTRAINT continuity_episodes_requires_promotion CHECK (
        promotion_id IS NOT NULL
        AND source_episode_id IS NOT NULL
        AND capture_hash IS NOT NULL
        AND trace_id IS NOT NULL
        AND correlation_id IS NOT NULL
        AND promoted_at IS NOT NULL
      ) NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS continuity_episodes_source_uidx
  ON spine.continuity_episodes (tenant_id, source_episode_id)
  WHERE source_episode_id IS NOT NULL;

-- Append-oriented: no delete, and the promoted facts never change. The only
-- permitted update is closing or superseding an episode.
CREATE OR REPLACE FUNCTION spine.continuity_episodes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'spine.continuity_episodes is append-oriented; supersede instead of deleting';
  END IF;

  IF NEW.tenant_id            IS DISTINCT FROM OLD.tenant_id
     OR NEW.episode_type      IS DISTINCT FROM OLD.episode_type
     OR NEW.subject_refs      IS DISTINCT FROM OLD.subject_refs
     OR NEW.summary           IS DISTINCT FROM OLD.summary
     OR NEW.related_run_ids   IS DISTINCT FROM OLD.related_run_ids
     OR NEW.scope             IS DISTINCT FROM OLD.scope
     OR NEW.promotion_id      IS DISTINCT FROM OLD.promotion_id
     OR NEW.source_episode_id IS DISTINCT FROM OLD.source_episode_id
     OR NEW.capture_hash      IS DISTINCT FROM OLD.capture_hash
     OR NEW.promoted_at       IS DISTINCT FROM OLD.promoted_at
     OR NEW.started_at        IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'spine.continuity_episodes facts are immutable; supersede through a new promotion';
  END IF;

  IF OLD.status <> 'open' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'episode % is already %; status cannot change again', OLD.id, OLD.status;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS continuity_episodes_guard_trg ON spine.continuity_episodes;
CREATE TRIGGER continuity_episodes_guard_trg
  BEFORE UPDATE OR DELETE ON spine.continuity_episodes
  FOR EACH ROW EXECUTE FUNCTION spine.continuity_episodes_guard();

COMMENT ON TABLE spine.continuity_episodes IS
  'Fortress side of memory episodes. Rows exist only via an approved organizational '
  'promotion of an operational D1 memory_episodes row. Append-oriented: no delete, '
  'immutable facts, status may only move open -> closed|superseded once.';
