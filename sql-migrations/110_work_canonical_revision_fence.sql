-- Neon: Pipeline Work write fencing. D1 migration 109 owns allocation;
-- canonical rows only accept a newer revision, or acknowledge the same intent.
-- Revision zero is reserved for pre-fence/legacy writers. Do not reset the D1
-- revision ledger independently of these records. This migration is additive.
BEGIN;

ALTER TABLE spine.work_records
  ADD COLUMN IF NOT EXISTS write_revision BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS write_intent_id TEXT;
ALTER TABLE spine.decision_records
  ADD COLUMN IF NOT EXISTS write_revision BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS write_intent_id TEXT;
ALTER TABLE spine.commitment_records
  ADD COLUMN IF NOT EXISTS write_revision BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS write_intent_id TEXT;
ALTER TABLE spine.continuity_runs
  ADD COLUMN IF NOT EXISTS write_revision BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS write_intent_id TEXT;

-- Older deployed writers omit the new fields. Once a row participates in the
-- fence they must fail rather than mutate it with an unchanged revision.
-- Equal-intent retries never UPDATE: application readback acknowledges them.
CREATE OR REPLACE FUNCTION spine.enforce_work_write_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.write_revision > 0 AND NEW.write_revision <= OLD.write_revision THEN
    RAISE EXCEPTION 'work_write_revision_must_advance' USING ERRCODE = '40001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER work_records_write_revision
BEFORE UPDATE ON spine.work_records
FOR EACH ROW EXECUTE FUNCTION spine.enforce_work_write_revision();
CREATE OR REPLACE TRIGGER decision_records_write_revision
BEFORE UPDATE ON spine.decision_records
FOR EACH ROW EXECUTE FUNCTION spine.enforce_work_write_revision();
CREATE OR REPLACE TRIGGER commitment_records_write_revision
BEFORE UPDATE ON spine.commitment_records
FOR EACH ROW EXECUTE FUNCTION spine.enforce_work_write_revision();
CREATE OR REPLACE TRIGGER continuity_runs_write_revision
BEFORE UPDATE ON spine.continuity_runs
FOR EACH ROW EXECUTE FUNCTION spine.enforce_work_write_revision();

COMMIT;
