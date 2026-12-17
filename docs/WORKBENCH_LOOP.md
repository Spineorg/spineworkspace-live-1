# Workbench sync and Twin review

Spine Workspace lets a person bring an authorized account into context and review a proposed change. Spine Platform owns the scope checks, memory and execution record. The current Workbench action is deliberately narrow. It can propose suspending a connector binding. It cannot infer a provider edit from a free-text assignment.

## What the controls do

| Control | Request | Result |
| --- | --- | --- |
| Choose a connection | `GET /api/ingestion/sources` | The current tenant and workspace determine the choices. Organization bindings must belong to the tenant. A personal binding must belong to the signed subject. Only eligible MCP bindings appear. No credential reference or token is returned. |
| Sync | `POST /api/ingestion/sync` with `bindingId` and `accountId` | The server loads the binding again and requests `get_entity_detail` by Account ID. It checks the returned ID and any provider identifier. A real result must carry a matching connection or binding ID on the record. Missing or mismatched evidence stops ingestion. |
| Store in Spine | `POST /api/ingestion/store` with `title` and `body` | Adds context for governed review without dispatching a provider change. |
| Ask Your Twin | `GET /api/ingestion/context` | Reads the workspace projection and returns an orientation and recommendation. |
| Assign Your Twin | `POST /api/ingestion/assign` with `bindingId`, `operation` and `objective` | The only supported selection is `connector.binding.suspend` on a compatible binding. The user sees the objective, target, desired state and plan hash before any approval. |
| Reject or approve | `POST /api/governed-execution/approvals/{planHash}/reject` or `POST /api/governed-execution/approvals/{planHash}` with `auditReason` | Reject stops the plan. Approval checks the current binding and matching capability again. A reconciled suspension requires independent readback of the intended binding ID and expected state. |

Clients must supply both sync identifiers and all three assignment fields. Older clients that send just an objective receive HTTP 400. Tenant, workspace and actor come from the Platform authentication boundary. Platform passes the request bearer to its configured Gateway for the call. It does not put the bearer in the picker or plan.

## What the evidence covers

Sync reads an entity known to the host. The Gateway request accepts an entity identifier. Selecting a connection does not trigger a fresh OAuth flow, a direct provider fetch or a Loader queue job. The journal fingerprints provider, connection, account and source record content before local timestamps are added. Repeating the same snapshot is suppressed. A changed snapshot can advance the projection. Concurrent delivery and a return to an earlier state without source version information require separate verification.

To run the isolated browser check, install the workspace dependencies and Playwright Chromium, then run these commands from the repository root.

```sh
pnpm --filter @spineworkspace/platform check
pnpm --filter @spineworkspace/platform test
pnpm --filter @spineworkspace/platform build
pnpm --filter @spineworkspace/workbench build
node tools/verify-workbench-loop.mjs
```

The browser check uses the built Workbench and in-process Platform API with sample bindings and memory. It covers desktop and mobile interaction, duplicate detection, proposal review, rejection, approval and readback. No third-party account is connected.

Before a live release, use a designated test organization and its own consented connection. Verify the Gateway returns source evidence, a different tenant cannot read the record, a revoked binding blocks approval, the provider confirms a separately authorized change and a fresh projection shows the reconciled result. Prove the queue and Loader path separately. A local sample receipt cannot certify provider behavior.
