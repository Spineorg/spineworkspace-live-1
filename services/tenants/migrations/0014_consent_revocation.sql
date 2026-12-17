-- Migration: 0014_consent_revocation
-- Aligns host_consent_records with the canonical consent-grant shape
-- (scopes, expires_at, revoked_at). Additive only; no data is rewritten.
--
-- A grant is effective only while revoked_at IS NULL and expires_at has not
-- passed. Revocation stamps revoked_at on the earlier granted rows for the
-- client and appends a `revoked` decision row, so the history survives. This is
-- the one permitted update to this table: revoked_at, set once, never cleared.
--
-- Mirror, not duplicate: the canonical Spine table `spine_consent_grants` is
-- owned by the Spine writer. This table is the auth-side decision record; the
-- Spine writer projects grants from it rather than auth writing Spine tables.

ALTER TABLE host_consent_records ADD COLUMN revoked_at TEXT;

CREATE INDEX IF NOT EXISTS idx_host_consent_effective
  ON host_consent_records (tenant_id, principal_id, revoked_at, expires_at);
