# Spine InnovTech Admin Console (`apps/admin`)

**Package:** `@spineworkspace/admin`

The internal operations console. It controls and diagnoses deployment,
configuration, catalog, data, security and execution infrastructure — without
inheriting unrestricted customer-business-content privileges.

## Authority

Operator authority is resolved on the server, before any estate data is read:

```
verify credential → verified principal → operator role → scopes → support access
```

- **Credential** — a bearer JWT verified against the Neon Auth JWKS (EdDSA) or
  the platform issuer JWKS (RSA), or a Neon Auth session cookie verified through
  `${NEON_AUTH_URL}/get-session`. Signature, issuer and expiry are all checked.
- **Operator role** — read from `neon_auth."user".role` on the server, keyed on
  the verified principal id. Customer roles (`admin`, `owner`, `member`, `user`)
  are **not** operator roles.
- **Scopes** — derived from the role. `data:content`, `support:content`,
  `security:write` and `release:publish` exist only on `operator_owner`.
- **Support access** — defaults to metadata. Reading customer business content
  needs a separate, tenant-scoped, expiring grant.

A customer administrator reaching any console path — including an invented one —
resolves to `403 OPERATOR_GRANT_MISSING`. The API is default-deny and resolves
authority before matching the path, so an unauthenticated caller cannot
enumerate which surfaces exist.

## Surfaces

| Group | Surfaces |
|---|---|
| Estate | `/overview`, `/incidents`, `/incidents/:id` |
| Tenancy | `/tenants`, `/tenants/:id` |
| Configuration | `/configuration`, `/activation` |
| Runtime | `/services`, `/queues`, `/schedulers` |
| Registries | `/registries` |
| Connectivity | `/connections`, `/routing`, `/network/mcp` |
| Data | `/data`, `/reconciliation` |
| Governance | `/promotion-queue` |
| Intelligence | `/agents`, `/sentinels` |
| Execution | `/executions`, `/continuity` |
| Change | `/tuning`, `/rollouts` |
| Trust | `/security`, `/audit` |
| Delivery | `/environments`, `/releases` |
| Commercial | `/capacity`, `/commercial` |
| Monitor (read-only) | `/monitor/estate`, `/monitor/architecture`, `/monitor/screens` (S001–S400 screen catalog, moved from the Platform Console) |

Every surface declares the scope it needs and returns a payload with an explicit
state (`ok`, `partial`, `empty`, `not-configured`, `unavailable`) plus the
evidence behind each claim. A source that did not answer is named; nothing is
rendered as a confident zero.

## Bindings

| Binding | Env | Notes |
|---|---|---|
| Gateway | `IW_GATEWAY_URL`, `GATEWAY_URL`, `NEXT_PUBLIC_GATEWAY_URL` | readiness, compiled config, operator-credentialed passthrough |
| Admin service | `ADMIN_SERVICE_URL`, `ADMIN_API_KEY` | falls back to gateway `/admin`; credential is server-only |
| Canonical database | `SPINE_DATABASE_URL` | read-only, fixed relation catalogue, parameterised queries |
| Identity database | `DATABASE_URL` | read-only, non-secret columns only |

There are no built-in service origins. An unbound deployment reports
`not-configured` rather than probing a default host.

## Layout

```
src/lib/operator/     credential verification, operator grant, scopes, support access
src/lib/estate/       gateway, admin service, canonical database, identity adapters
src/lib/surfaces/     surface registry, relation helpers, incident trace, tenant detail
src/app/api/console/  the single default-deny operator API
src/app/(console)/    the console routes
```

## Verification

```bash
pnpm --filter @spineworkspace/admin typecheck
pnpm --filter @spineworkspace/admin test
pnpm --filter @spineworkspace/admin build
```

The service map — every surface, handler, binding, writer, permission, failure
shape and proof status — is at
`docs/build-prompts/service-maps/platform-console.yaml`.

## Separate entry and shared UI

Customer Platform is `apps/platform`; this application remains the independently authorized internal operator Console. Publish and bind this application separately, then set customer Platform's server-only `PLATFORM_CONSOLE_URL` to its HTTPS base URL. The handoff carries no credential or tenant/workspace context. This Console still requires its own verified operator grant and separately scoped support access.

Presentation imports use `@spineworkspace/design-system/primitives`; fonts come from the shared package's bundled font files. The dark compact operator surface remains distinct from customer Platform and Workbench. See `docs/architecture/2026-11-15-platform-surface-ownership.md`.
