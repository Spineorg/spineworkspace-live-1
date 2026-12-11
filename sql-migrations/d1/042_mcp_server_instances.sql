-- Additive MCP instance metadata. Existing registrations remain pending and
-- non-executable; this migration never infers authorization from legacy status.
ALTER TABLE tenant_mcp_servers ADD COLUMN registry_resource_id TEXT;
ALTER TABLE tenant_mcp_servers ADD COLUMN owner_scope TEXT NOT NULL DEFAULT 'organization'
  CHECK(owner_scope IN ('platform','organization','user'));
ALTER TABLE tenant_mcp_servers ADD COLUMN owner_target_id TEXT;
ALTER TABLE tenant_mcp_servers ADD COLUMN transport TEXT NOT NULL DEFAULT 'streamable_http'
  CHECK(transport IN ('streamable_http','sse','stdio'));
ALTER TABLE tenant_mcp_servers ADD COLUMN configuration_ref TEXT;
ALTER TABLE tenant_mcp_servers ADD COLUMN credential_reference TEXT;
ALTER TABLE tenant_mcp_servers ADD COLUMN authorization_state TEXT NOT NULL DEFAULT 'pending'
  CHECK(authorization_state IN ('pending','authorized','expired','revoked'));
ALTER TABLE tenant_mcp_servers ADD COLUMN instance_version INTEGER NOT NULL DEFAULT 1
  CHECK(instance_version > 0);
ALTER TABLE tenant_mcp_servers ADD COLUMN audit_reference TEXT;
