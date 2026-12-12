-- Platform Intelligence Runtime: durable run provenance.
-- Column set mirrors PostgresRunLedger (packages/model-gateway/src/intelligence/ledger.ts)
-- and IntelligenceRunRecord (intelligence/contract.ts). Change all three together.
-- Tenant-scoped on every access path. Never stores credentials or raw provider payloads.
CREATE SCHEMA IF NOT EXISTS spine;

CREATE TABLE IF NOT EXISTS spine.intelligence_runs (
  tenant_id       text        NOT NULL,
  run_id          uuid        NOT NULL,
  work_id         uuid        NOT NULL,
  principal_id    text        NOT NULL,
  intent          text        NOT NULL,
  question        text        NOT NULL,
  state           text        NOT NULL,
  outcome         text        NOT NULL,
  blocked_reason  text,
  message         text,
  route           jsonb,
  context_version text,
  anchor_ids      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  memory_classes  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  attempts        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  result          jsonb,
  proposals       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  prompt_version  text        NOT NULL,
  policy_version  text        NOT NULL,
  persistence     text        NOT NULL,
  created_at      timestamptz NOT NULL,
  completed_at    timestamptz,
  PRIMARY KEY (tenant_id, run_id),
  CONSTRAINT intelligence_runs_state_chk CHECK (state IN (
    'accepted','preparing_context','model_running','waiting_for_human',
    'waiting_for_tool','completed','failed','cancelled','unknown')),
  CONSTRAINT intelligence_runs_outcome_chk CHECK (outcome IN (
    'answered','insufficient_evidence','blocked','failed')),
  CONSTRAINT intelligence_runs_persistence_chk CHECK (persistence IN ('durable','ephemeral'))
);

CREATE INDEX IF NOT EXISTS intelligence_runs_tenant_created_idx
  ON spine.intelligence_runs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS intelligence_runs_work_idx
  ON spine.intelligence_runs (tenant_id, work_id);
