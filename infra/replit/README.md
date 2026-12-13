# Replit deployment contract

**Decision:** [ADR-2026-12-13-01](../../docs/canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md). Replit is a supported host for the portable frontends and a development environment for the Platform. It is not a separate application and does not own identity, data, or release authority.

## Two deployment surfaces

| Surface | Artifact | Command |
|---|---|---|
| Platform | `apps/platform` (API + static) | existing `.replit` deployment |
| Workbench | `packages/workbench-ui` (static) | `pnpm --filter @spineworkspace/workbench-ui build`, publish `dist` |

The Workbench is the same artifact that runs on Cloudflare Pages, Netlify, Lovable, or a local host. Do not fork the source per host.

## Build-time variables (Workbench)

| Variable | Meaning |
|---|---|
| `VITE_PLATFORM_API_URL` | Absolute Platform origin, for example `https://platform.spineworkspace.com`. The build calls `${origin}/api/...`. Without it the artifact calls its own origin and returns 404. |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk browser key. Without it the Workbench renders unauthenticated and cannot read knowledge. |

## Platform-side variable

Add the deployed Workbench origin to the Platform's allow-list before expecting a projection:

```
WORKBENCH_ORIGINS=https://<workbench-host>,https://<other-host>
```

`WORKBENCH_ORIGINS` is an exact origin list (scheme + host + port when non-default). A missing entry returns `403 origin_forbidden`; an unset list in production allows no cross-origin Workbench.

## xAI through Replit AI Integrations

Replit AI Integrations sets `XAI_API_KEY` and `XAI_BASE_URL` inside the Repl. The Platform model gateway appends `/chat/completions`, so `XAI_BASE_URL` must include the API version segment, for example `https://<integration-host>/v1`. A base without `/v1` returns 404 from the provider.

Configured credentials are not inference evidence. Record the provider response, model id, usage, and the run record before calling the route live.

## Verification sequence

1. Build the Workbench with both `VITE_` variables set; confirm the bundle requests `${VITE_PLATFORM_API_URL}/api/organization-memory/projection`.
2. Add the Replit origin to `WORKBENCH_ORIGINS`; confirm the projection returns `200` instead of `403`.
3. Sign in with a real Clerk user; confirm organization, role, and domain projection.
4. Read one connector record; attempt a cross-tenant read and confirm denial.
5. Exercise one governed action through approval and provider readback; confirm the run record and reconciliation.
6. Record the deployment URL, exact commit, and evidence paths. A running preview is not a production claim.
