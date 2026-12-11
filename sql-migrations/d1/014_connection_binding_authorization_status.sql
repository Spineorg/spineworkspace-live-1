-- Binding-level authorization status for tenant_connections (G-38).
--
-- Additive, backward-compatible column carrying the federated ConnectionBinding
-- authorization axis (09 §4/§5: active | expired | revoked | degraded), kept
-- ORTHOGONAL to the operational `status` column. Revocation propagation
-- (09 §5 step 9 / §8 rule 9) sets authorization_status='revoked' so revoked
-- bindings stop being resolvable without overloading the health/status axis.
-- Nothing here is canonical operational truth; canonical truth stays in Neon.

ALTER TABLE tenant_connections
  ADD COLUMN authorization_status TEXT NOT NULL DEFAULT 'active';
