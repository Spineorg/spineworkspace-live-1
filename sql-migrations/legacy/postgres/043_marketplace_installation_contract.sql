-- Marketplace acquisition and installation contract
-- Home: Neon fortress DB
-- Separates external marketplace binding from internal app installation.
-- Existing table: marketplace_installations (package/app installs).
-- New table: marketplace_acquisition_installations (channel acquisition bindings).

CREATE TABLE IF NOT EXISTS marketplace_acquisition_installations (
  installation_id            TEXT PRIMARY KEY,
  installation_attempt_id    TEXT NOT NULL,
  channel                    TEXT NOT NULL,
  status                     TEXT NOT NULL DEFAULT 'initiated',

  -- External marketplace identity
  external_installation_id   TEXT NOT NULL,
  external_account_id        TEXT,
  external_team_id           TEXT,

  -- SpineWorkspace binding
  tenant_id                  TEXT NOT NULL REFERENCES spine_tenants(id),
  workspace_id               TEXT NOT NULL,
  spine_network_id           TEXT NOT NULL,

  -- Downstream bindings
  connector_binding_id       TEXT,
  spine_connection_id        TEXT,
  credential_ref             TEXT,

  -- Authorization
  granted_scopes             TEXT[] NOT NULL DEFAULT '{}',
  requested_scopes           TEXT[] NOT NULL DEFAULT '{}',
  consent_payload            JSONB NOT NULL DEFAULT '{}',

  -- Lifecycle
  return_url                 TEXT,
  continue_url               TEXT,
  error_code                 TEXT,
  error_message              TEXT,
  redirect_url               TEXT,

  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at               TIMESTAMPTZ,
  expires_at                 TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_marketplace_acquisition_installations_tenant ON marketplace_acquisition_installations(tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_marketplace_acquisition_installations_external ON marketplace_acquisition_installations(channel, external_installation_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_acquisition_installations_attempt ON marketplace_acquisition_installations(installation_attempt_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_acquisition_installations_channel ON marketplace_acquisition_installations(channel, status);

CREATE TABLE IF NOT EXISTS marketplace_installation_events (
  event_id         TEXT PRIMARY KEY,
  installation_id  TEXT NOT NULL REFERENCES marketplace_acquisition_installations(installation_id) ON DELETE CASCADE,
  event_type       TEXT NOT NULL,
  channel          TEXT NOT NULL,
  payload          JSONB NOT NULL DEFAULT '{}',
  trace_id         TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketplace_installation_events_parent ON marketplace_installation_events(installation_id, created_at);

-- Extend existing app installations with acquisition linkage when possible
ALTER TABLE marketplace_installations
  ADD COLUMN IF NOT EXISTS acquisition_installation_id TEXT REFERENCES marketplace_acquisition_installations(installation_id);

CREATE INDEX IF NOT EXISTS idx_marketplace_installations_acquisition ON marketplace_installations(acquisition_installation_id);
