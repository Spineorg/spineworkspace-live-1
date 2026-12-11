-- Repair only deployments where tenant_connections.authorization_status is absent.
-- The protected release inventories the column before applying this statement.
-- Do not replay migration 014: its active default would authorize legacy rows.
-- Existing records stay pending until an authoritative owner reconfirms consent.
ALTER TABLE tenant_connections
  ADD COLUMN authorization_status TEXT NOT NULL DEFAULT 'pending';
