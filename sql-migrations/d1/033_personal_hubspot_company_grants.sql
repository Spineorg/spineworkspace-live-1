-- Company consent is separate from the personal OAuth intent and from Govern approval.
CREATE TABLE IF NOT EXISTS personal_hubspot_company_grants (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES managed_connection_intents(id),
  intent_version INTEGER NOT NULL,
  portal_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  allow_update INTEGER NOT NULL CHECK (allow_update IN (0, 1)),
  granted_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS personal_hubspot_company_active
  ON personal_hubspot_company_grants(intent_id, intent_version, portal_id, company_id)
  WHERE revoked_at IS NULL;
