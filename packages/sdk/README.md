# @spineworkspace/sdk

The supported client for any SpineWorkspace workbench, mobile app, or partner
frontend. A workbench builds only its screens; session, Work, Twin, governed
execution, connectors, MCP and continuity come from this package.

It connects only to the Gateway. Internal services, provider URLs,
provider credentials are never exposed to the caller. The Gateway derives
identity and authority from the verified user session and active membership.
An optional requested tenant selects a membership; it cannot grant access.

```ts
import { createPlatformClient } from "@spineworkspace/sdk";
import { decisionStep } from "@spineworkspace/sdk/rules";

const spine = createPlatformClient({
  baseUrl: "https://gateway.spineworkspace.com",
  getAccessToken: () => session.getToken(),
});
```

## Modules

| Module | Calls | Use it for |
|---|---|---|
| `session` | `me()`, `actor()`, `entry()` | Signed-in user, memberships, entry decision, execution authority |
| `workspace` | `discovery()`, `profile()`, `compose(department)`, `entity360(id)`, `canvas(input)` | Authorized navigation, canonical projections and scoped canvas |
| `context` | `fetch(input)` | Bounded context with evidence, policy, freshness and return state |
| `work` | `list()`, `create()` | The Work record that every workbench and Twin anchors on |
| `twin` | `ask()`, `plan()`, `signals()`, `propose(workId)`, `handoff()` | Twin observes, orients and proposes. It never executes. |
| `execution` | `prepare(proposal)`, `approve(id)`, `reject(id)`, `state(id)` | Governed execution of a Twin proposal, with approval and verification |
| `capability` | `resolve()`, `prepare()`, `approve()`, `pending(query)`, `cancel(planId)` | Server-owned capability manifest and plans |
| `connectors` | `catalog()`, `list()`, `syncStatus()` | Connectors the tenant can use |
| `mcp` | `pool()` | MCP servers available to the workbench (read-only evidence) |
| `continuity` | `status()` | The caller's active Work anchor |
| `platform` | `catalogue()`, `endpoints()`, `openApi()` | Public, unauthenticated contract discovery |

## Twin → approval → verified outcome

```ts
const { proposal } = await spine.twin.propose(workId);

decisionStep({ proposal });               // "proposed" or "not_executable"
if (!proposal.executable) return;         // show proposal.governance.note

const pkg = await spine.execution.prepare(proposal);
// Read-class packages are auto-approved by Gateway policy.
// Write-class packages wait for an explicit human decision:
if (pkg.state === "PROPOSED") await spine.execution.approve(pkg.package_id);

const { state } = await spine.execution.state(pkg.package_id);
decisionStep({ handoffState: state });    // "verified" only after the Gateway verifies the outcome
```

`execution.prepare` accepts only a proposal the Gateway marked executable, and
sends its `prepare_body` unchanged, so a workbench cannot invent a capability,
target, or route.

## Resume a saved capability plan

`capability.pending({ capabilityId, viewId, entityId?, cursor? })` reads the
caller's saved plans for their current work context. The Gateway verifies those
selectors against its active context; this is not a workspace-wide approval
queue. Missing capability or view selectors fail locally before authentication
or a network request. The previous no-argument call was rejected by the Gateway
and must now supply both selectors.

```ts
const saved = await spine.capability.pending({
  capabilityId: "slack.message.send",
  viewId: "sales",
});
```

After the user explicitly confirms cancellation of an unsubmitted plan, call
`capability.cancel(planId)`. It sends the owner's required cancellation
confirmation. Cancellation does not undo an action that has already started;
the Gateway checks ownership and state before recording it.

## Rules (`@spineworkspace/sdk/rules`)

Pure functions with no network access, so every workbench shows the same
decision ladder: `decisionStep`, `canPrepare`, `requiresHumanApproval`.

| Gateway state | Step |
|---|---|
| (proposal, not executable) | Not executable |
| (proposal) | Proposed |
| `PROPOSED` | Awaiting approval |
| `APPROVED` | Approved |
| `EXECUTING` | In progress |
| `AWAITING_OUTCOME` | Awaiting verification |
| `COMPLETED` | Verified |
| `FAILED` | Failed |
| `CANCELLED` | Dismissed |

## Errors

HTTP failures reject with `ApiError` (`status`, `code`, `details`). Network,
token-provider and cancellation failures retain their original error.
Calls without a session token reject with `401 unauthorized` before any
request is sent. Optional response fields are optional because the Gateway
omits them; don't substitute defaults such as a confidence score.

## Portable workspace reads

Use a configured nonproduction Gateway origin and a browser origin approved
by its operator. The SDK does not register origins, provision membership, or
implement a sign-in screen. Login stays with the configured identity provider.
`getAccessToken` and `getRequestContext` are mutually exclusive; the latter
captures a token and tenant selection together for each request.

After login, `session.entry()` lists memberships and the server's active
tenant/workspace. Select a returned active membership, then use
`workspace.discovery()` for available navigation and `workspace.profile()`
for the permitted domain/view. Changing tenant does not change account
identity; changing either must cancel outstanding reads and clear cached data.
Cache keys must include principal, tenant, projection and selection. Never
display an old result after switching accounts or workspaces.

```ts
const controller = new AbortController();
const entry = await spine.session.entry({ signal: controller.signal });
const discovery = await spine.workspace.discovery({ signal: controller.signal });
const canvas = await spine.workspace.canvas({
  projectionId: "cs",
  viewPath: "accounts",
  scope: { scope: "personal" },
}, { signal: controller.signal });

// Canvas preserves the serving handler's {status, body} envelope.
const { payload, activeContextState } = canvas.body;
// payload can be null for an unconfigured view; unavailable context is explicit.
```

Projection IDs and view paths must come from the current user's discovery and
profile responses; the sample values above must not be used as access grants.
Team scope requires a recorded team membership. Organization scope requires
the server's visibility entitlement. `workspace.projection(department)` still
uses the legacy Workflow response for compatibility; use
`workspace.compose(department, { projection, view })` for the canonical
Projection Engine response.

`context.fetch` accepts only projection, selection, scopes, traversal depth,
return navigation and optional work/purpose fields. It returns either a context
bundle or an explicit empty context. Re-fetch after an invalidation or a
selection change; these methods do not promise a live subscription. All new
read methods accept `{signal}`. An aborted token refresh never starts the
Gateway fetch. No request is automatically retried, including governed writes.

`workspace.registerConnector({connector})` preserves its existing call shape
and sends the handler's `provider` field. The old `entityTypes` input is ignored:
entity types are server-owned. Use Integration Manager connection/grant flows
for managed authorization; registration does not prove a provider connection.

## Direct Neon sign-in for a separate frontend

Use the frontend's approved Neon client with the same issuer configured in the
Gateway. Neon owns sign-in, session cookies, renewal and sign-out. Configure
that client to send its own session credentials to its approved auth endpoint;
the Gateway receives only the per-user bearer JWT. No Spine cookie sharing or
new identity broker is required by this adapter.

```ts
import { createPlatformClient } from "@spineworkspace/sdk";
import { createNeonAccessTokenProvider } from "@spineworkspace/sdk/neon-auth";

// neon, authState and workspaceState belong to the frontend's existing setup.
const getAccessToken = createNeonAccessTokenProvider({
  token: () => neon.auth.token(), // Or the standalone authClient.token().
  getExpectedPrincipalId: () => authState.currentUser?.id,
});

const spine = createPlatformClient({
  baseUrl: gatewayOrigin, // The operator's configured nonproduction Gateway.
  credentials: "omit",
  getRequestContext: async () => {
    // Capture selection before renewal can yield to an account/workspace change.
    const requestedTenantId = workspaceState.selectedTenantId;
    const expectedWorkspaceId = workspaceState.selectedWorkspaceId;
    const accessToken = await getAccessToken();
    return { accessToken, requestedTenantId, expectedWorkspaceId };
  },
});
```

The adapter calls `token()` for each operation and expects its
`{data: {token}, error}` response. Do not substitute the opaque session token
from `getSession()`. The repository's pinned Neon SDK `getJWTToken()` wrapper
reads that session token, so it is not used here. No Neon dependency or provider
configuration is bundled in this SDK.

An absent, malformed, expired or failed token response returns `null`, which
prevents dispatch and becomes the SDK's `401 unauthorized` state. The adapter
does not cache credentials, expose provider error details, or retry commands.
Its format/expiry checks do not verify the token signature; the Gateway still
verifies the issuer, signature, audience and current membership. Supplying
`getExpectedPrincipalId` also discards a token if the visible user changes while
it is being acquired. Return no principal until sign-in has resolved, and clear
that state immediately on sign-out. Cancel outstanding reads and clear private
UI caches on account/workspace changes or lost authentication; reauthentication
must not automatically replay a governed write.

Before browser acceptance testing, register the exact frontend origin with
Neon and in the nonproduction Gateway's `ALLOWED_ORIGINS`, configure any required
sign-in callback, and verify the target browser's session-cookie behavior.
The adapter does not add those registrations, and fixture tests do not prove
that a live frontend session can renew. Provider connections remain behind
Integration Manager; this adapter does not expose HubSpot or Nango credentials.

The token endpoint contract is documented in
[Neon's JWT plugin guide](https://neon.com/docs/auth/guides/plugins/jwt).

## Same-site browser session owner

`@spineworkspace/sdk/browser-session` is an explicit browser-only entry. It is
not exported by the root package, so Worker/server consumers do not require DOM
libraries. The SDK does not issue or receive credentials through this bridge.

```ts
import {
  createBrowserSessionBridge,
  createSessionRenewal,
} from "@spineworkspace/sdk/browser-session";

const bridge = createBrowserSessionBridge({
  ownerOrigin: configuredAuthOrigin,
  scope: verifiedCurrentScope, // { userId, tenantId, workspaceId } from the server
  onSessionEnded: () => showSignInRecovery(),
});
const current = await bridge.status();
const renewal = createSessionRenewal({
  expiresAt: current.expiresAt ?? Math.floor(Date.now() / 1000) - 1,
  renew: signal => bridge.renew(signal),
  visible: () => document.visibilityState !== "hidden",
  onStatus: status => renderSessionStatus(status),
  onRenewed: wasExpired => { if (wasExpired) refreshReadModels(); },
});
renewal.start();
// Invoke renewal.wake() on focus/visibility, renewal.stop() on teardown.
// For logout, await bridge.logout() before discarding session UI.
// Finally call bridge.close() when the owning frontend unmounts.
```

The configured Web owner must permit the exact frontend origin through
`PLATFORM_CONSOLE_URL` or server-only `SESSION_BRIDGE_ALLOWED_ORIGINS`, and its
shared cookie domain and Gateway authority must already be configured. The
bridge pins `event.origin`, `event.source`, request ID, action and the exact
scope; it carries only status and expiry. All renewal cookie writes and logout
are serialized at the owner origin. The owner obtains a fresh issuer JWT and
independently verifies the current Gateway workspace before setting a cookie.
Work URLs and mounted state remain in the frontend; renewal never replays a
write or executes an approval.

This is for approved same-site frontends, including Account Success/TAM custom
subdomains. A direct `lovable.dev` origin is cross-site and cannot assume access
to the owner's SameSite=Lax cookies or storage. Use a same-site custom domain or
an approved frontend BFF/identity handoff; do not weaken cookies or send tokens
through messages/URLs. Browsers that deny coordination fail closed. Existing
issuer JWTs may remain valid until expiry: browser logout is not an instant
server-side revocation mechanism. Current Gateway membership checks remain
mandatory. See [local fixture evidence](../../docs/evidence/2026-11-10/browser-session-readiness.md).


Workspace Twin `ask`, `plan`, `signals` and `getPlan` require an
`expectedWorkspaceId` snapshot in `getRequestContext`. The Gateway verifies
that it still matches the current authorized workspace; this header is a
mismatch guard, never authority. Capture it before awaiting token renewal.
`plan({objective, requestKey})` creates a read-only reasoning proposal with no
execution permission; retain `requestKey` to recover an identical completed
request without another model call, then use `getPlan(planId)` for independent
readback. An uncertain or failed inference is not automatically retried.
`signals()` returns actual canonical-admission observations with explicit
`source: "canonical_admission"`; it does not generate risk or business alerts.
