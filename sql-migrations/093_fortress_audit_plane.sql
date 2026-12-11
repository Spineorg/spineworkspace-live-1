-- =============================================================================
-- 093_fortress_audit_plane.sql
--
-- G-15: Fortress audit plane as a NAMED plane.
--
-- Canon defines Fortress as an APPEND-ORIENTED, TAMPER-EVIDENT,
-- RETENTION-GOVERNED audit plane over decisions, approvals, policy checks,
-- actions, outcomes and verification, with a defined DECISION-TRACE shape
-- (context-snapshot refs, evidence refs, rationale SUMMARIES, model/version,
-- proposal/approval, tool calls, results, verification state).
--
-- FROZEN INVARIANT (ADR-2026-09-06-03 rule 10, ADR-2026-09-08-01):
--   Fortress NEVER stores raw model chain-of-thought. `rationale_summary`
--   holds a SUMMARY only. There is no column for verbatim reasoning tokens.
--
-- Tamper-evidence: each record carries `record_hash` chained onto the previous
-- record's `prev_hash`, so mutating any earlier record breaks the chain.
--
-- ADDITIVE ONLY: creates one new table and its indexes. Does not alter any
-- existing table. Contract: packages/spine-schema/src/fortress.ts + writer
-- packages/spine-schema/src/fortress-writer.ts.
-- =============================================================================

SET search_path TO spine, public;

-- ─── FORTRESS RECORDS ────────────────────────────────────────────────────────
-- Append-oriented audit records. Rows are never updated in place; the hash
-- chain (record_hash / prev_hash) makes tampering detectable.

CREATE TABLE IF NOT EXISTS spine.fortress_records (
  -- Identity
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id          TEXT,

  -- Classification: decisions | approvals | policy_checks | actions | outcomes | verification
  record_type           TEXT NOT NULL,

  -- Subject references (what this record is about)
  work_id               TEXT,
  run_id                TEXT,
  entity_refs           JSONB DEFAULT '[]',

  -- Actor (human | twin | agent | service)
  actor_type            TEXT NOT NULL,
  actor_id              TEXT NOT NULL,
  actor_display_name    TEXT,

  -- Decision-trace payload
  context_snapshot_refs JSONB DEFAULT '[]',
  evidence_refs         JSONB DEFAULT '[]',
  -- SUMMARY only — NEVER raw chain-of-thought.
  rationale_summary     TEXT,
  model_name            TEXT,
  model_version         TEXT,
  proposal_ref          TEXT,
  approval_ref          TEXT,
  tool_calls            JSONB DEFAULT '[]',
  outcome_refs          JSONB DEFAULT '[]',
  verification_state    TEXT,

  -- Retention governance: standard | extended | legal_hold | ephemeral
  retention_class       TEXT NOT NULL DEFAULT 'standard',

  -- Tamper-evidence hash chain
  record_hash           TEXT NOT NULL,
  prev_hash             TEXT,

  -- Temporal
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata              JSONB DEFAULT '{}'
);

-- Indexes
CREATE INDEX IF NOT EXISTS fortress_records_tenant_created_idx
  ON spine.fortress_records (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS fortress_records_tenant_type_idx
  ON spine.fortress_records (tenant_id, record_type);
CREATE INDEX IF NOT EXISTS fortress_records_work_idx
  ON spine.fortress_records (tenant_id, work_id);
CREATE INDEX IF NOT EXISTS fortress_records_run_idx
  ON spine.fortress_records (tenant_id, run_id);

-- ─── Comments ────────────────────────────────────────────────────────────────

COMMENT ON TABLE spine.fortress_records IS
  'G-15 Fortress audit plane: append-oriented, tamper-evident (record_hash / '
  'prev_hash chain), retention-governed decision-traces over decisions, '
  'approvals, policy checks, actions, outcomes and verification. rationale_summary '
  'is a SUMMARY only — raw model chain-of-thought is NEVER stored.';

COMMENT ON COLUMN spine.fortress_records.rationale_summary IS
  'Human/agent-authored SUMMARY of the rationale. FROZEN INVARIANT: never the '
  'verbatim model chain-of-thought.';

COMMENT ON COLUMN spine.fortress_records.record_hash IS
  'SHA-256 of canonical(record content) chained onto prev_hash — tamper-evidence.';

COMMENT ON COLUMN spine.fortress_records.prev_hash IS
  'record_hash of the previous record in this subject stream, NULL for the first.';
