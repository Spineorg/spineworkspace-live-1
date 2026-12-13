# Managed Neon Auth boundary for the MCP gateway

The MCP worker accepts a managed Neon Auth session JWT only when
`NEON_AUTH_URL` identifies its issuer and the shared EdDSA/RS256 verifier
accepts the signature, issuer, audience, expiry, and subject. The JWT carries
identity. It does not carry an MCP capability grant.

For a Neon session, `DB` must point to the same D1 `tenant_users` membership
projection used by Gateway: `spineworkspace-spine-test` in development and
staging, `spineworkspace-spine-cache` in production. The worker resolves
`sub` to active membership rows; `x-tenant-id` only selects an active
membership. Multiple memberships require a selection. A missing binding,
lookup error, inactive membership, or foreign tenant fails closed.

Neon sessions currently receive an empty MCP capability list. Tool calls,
resource reads, REST compatibility calls, vault routes, direct connector routes,
and upstream MCP proxy routes return 403 until a separate, verified capability
grant contract is integrated. Existing Descope/Stack JWT, access-key, and
service/API-key paths remain as they were.

Before a staging deployment, compare the `DB` binding ID in this worker's
`wrangler.toml` with Gateway's test binding, and confirm the intended Neon
subject has an active `tenant_users` row there. Check that the staging issuer
URL matches Gateway's configured Neon Auth branch. Exercise a signed session
against `/mcp/discover` and `tools/list` (tenant identity, empty tools), then
confirm `tools/call`, `resources/read`, `/api/*`, `/vault/*`, and `/mcp/{server-id}`
return 403 without invoking downstream services. Test missing membership,
cross-tenant header, and multiple memberships without selection. Repeat the
binding comparison and membership proof independently for production before
any production rollout. This change does not deploy either environment.
