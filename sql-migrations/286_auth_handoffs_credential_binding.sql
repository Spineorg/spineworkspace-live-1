-- 286: bind each handoff reference to the credential it was minted under.
-- Forward-only: 285 may already be applied in an environment, so the column is added rather than the table rewritten.
-- An empty binding can never match a SHA-256 credential binding, so rows created before this migration cannot be
-- redeemed; they expire within 60 seconds regardless.
ALTER TABLE auth_handoffs ADD COLUMN credential_binding TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_auth_handoffs_audience ON auth_handoffs (audience, expires_at);
