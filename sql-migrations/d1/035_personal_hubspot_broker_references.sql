-- Explicit use of an existing broker authorization. Credentials remain in Nango.
-- Each immutable reference is consented to for one owner intent version; changing
-- the intent version invalidates it and every associated company grant.
CREATE TABLE IF NOT EXISTS personal_hubspot_broker_references (
  intent_id TEXT NOT NULL REFERENCES managed_connection_intents(id),
  intent_version INTEGER NOT NULL CHECK (intent_version >= 1),
  adoption_id TEXT NOT NULL UNIQUE,
  source_reference TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  integration_id TEXT NOT NULL,
  broker_connection_id TEXT NOT NULL,
  portal_id TEXT NOT NULL,
  adopted_by TEXT NOT NULL,
  adopted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (intent_id, intent_version)
);
