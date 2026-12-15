# ADR-2026-12-15-01: Marketing-first journey across three product apps

**Status:** Accepted target architecture; the development journey is being implemented. No deployment, host move, migration, or publication is performed by this record.
**Date:** 2026-12-15
**Decider:** Founder direction: the customer-facing product apps are Marketing, Platform, and Workspace. Marketing is the first entry and offers a user path to Workspace and an organization-setup path to Platform.
**Supersedes:** The application-topology clauses in [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md) and [ADR-2026-12-13-02](ADR-2026-12-13-02-continuity-bridge-runtime-flow.md), and the corresponding `three-application-topology` and `unified-operations-app` register entries.
**Keeps:** GitHub release authority, Node 22 and pnpm 9.15.9, Clerk One Auth, One Access authorization, the Cloudflare-first runtime target, the Neon/Cloudflare data-plane split, and all existing governance requirements.

## Context

The accepted 13 December topology named Marketing, Platform, and Docs as the three applications and described Workbench as a portable surface. The product direction is now Marketing, Platform, and Workspace:

- People doing organization-authorized work enter Workspace.
- Founders, administrators, and integration experts enter Platform to configure their organization.
- Marketing is the public starting point for both paths.

The repository already contains independent Marketing and Platform clients and a separately runnable Workbench UI package. The package currently provides the Workspace frontend shell while reusing the Workbench implementation; it is not a route in Marketing or a replacement for Platform.

Docs remains a separate supporting documentation site, as confirmed by the product owner. It is not one of the three customer product apps. Its ownership and release remain unchanged.

## Decision

1. **The customer product apps are Marketing, Platform, and Workspace.** Marketing is the public product entry. Workspace serves people doing their work. Platform serves founders, administrators, and integration experts configuring organization access, systems, capabilities, and governance.

2. **The applications keep separate entry points and runtimes.** Marketing remains in `apps/marketing`, Platform remains in `apps/platform`, and the current independently runnable Workspace shell remains in `packages/workbench-ui`. The Workbench UI can share implementation with Platform; this does not merge their entry routes or development servers.

3. **Marketing presents two primary paths.** The user path opens Workspace. The organization-configuration path opens Platform's existing sign-in route. Supporting product-information pages remain available below the primary choices.

4. **Authentication and authority stay with the existing app boundaries.** Marketing does not create sessions, roles, memberships, or tenant scope. Both destination applications retain their existing Clerk and One Auth configuration requirements and server-side membership checks. A selected path is navigation intent, not authorization.

5. **The Replit development preview starts at Marketing without changing the production run target.** The development workflow serves Marketing on local port 3000, Platform on 3001, and Workspace on 3002. The existing single external preview-port mapping stays in place. The deployment run command and production target remain Platform and are not changed by this development setup.

6. **Development links use same-origin app paths on the active preview host.** Marketing proxies `/__preview/platform/` and `/__preview/workspace/` to their separate internal development servers. Outside development, Marketing requires explicit `VITE_PLATFORM_APP_URL` and `VITE_WORKSPACE_APP_URL` values. If a URL is not configured, its entry is visibly unavailable rather than redirected to an unverified host.

7. **The Docs site remains a supporting surface.** This decision does not delete, move, or change the deployment ownership of `apps/docs`.

## Consequences

- A visitor can choose the right customer app from Marketing before signing in.
- Workspace remains a separately served frontend while the repository retains its shared Workbench implementation.
- The Replit preview can verify the Marketing-first journey through one same-origin port without exposing the other development servers or changing the production run command.
- The Workspace production hostname and both Marketing destination URLs still require release-time confirmation.
- Clerk, One Auth, database, and provider settings remain configuration-required when absent; no local preview bypass is introduced.

## Non-goals

No production URL or DNS is changed; no deployment, publication, Customer Zero activation, production data access, production migration, credential creation, Replit Auth, Replit Database, or Replit-managed AI is performed.

## Implementation evidence

- `apps/marketing/src/pages/Home.tsx` and `apps/marketing/src/data/app-entry-links.ts`
- `apps/platform/src/workbench/api-origin.ts`
- `packages/workbench-ui`
- `replit.md`

## Pending evidence

- The Marketing preview and both proxied development app paths load through the Replit preview host while ports 3001 and 3002 remain internal.
- The Platform and Workspace destinations retain their configuration-required authentication and readiness states without credentials.
- Production app URLs and the Workspace host are confirmed through the accepted release process before any production link is configured.
