---
name: host-connectors
description: >
  Connector projections from host — once connected anywhere, available everywhere.
  Host owns connections. IW projects them. No re-connection, no per-surface OAuth.
  Shared across ALL workbench surfaces (sales, CS, finance, marketing, support).
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: auth
---

# Host Controlled Connectors Skill

Connectors shown inside SpineWorkspace are projections of connectors already
connected and authorized in the host environment. The platform does NOT own
connectors — it projects them.

## When to Apply

Reference this skill when:

- Implementing connector projection from host systems
- Building multi-host connector aggregation
- Understanding the "once connected, available everywhere" invariant
- Building departmental workbenches that share connectors

## Core Invariant

> A connector may appear in SpineWorkspace only when the host confirms that the
> connector exists, is authorized, and is visible to the current tenant or user.

## Projection Model

```
Host System (Salesforce, Slack, GitHub, etc.)
    |
    v
Host owns: connection, credentials, authorization
    |
    v
IW projects: connector identity, status, schemas, capabilities, tool mappings, health
    |
    v
Available in ALL workbench surfaces (no re-connection)
```

### What a Projection Contains

- Connector identity
- Connection status
- Available resources
- Available schemas
- Supported operations
- Tool capabilities
- Authorization scope
- Tenant and user visibility
- Runtime health
- Governance restrictions

### What a Projection Does NOT Contain

- Host credentials (never duplicated)
- Raw OAuth tokens (host-owned)
- Host-specific implementation details

## Shared Across ALL Surfaces

**Once connected anywhere, available everywhere:**

```
Salesforce connected once (by Sales team)
    ↓
Available in:
    ├── Sales Workbench (deals, pipeline, accounts)
    ├── Customer Success Workbench (health, renewals, tickets)
    ├── Finance Workbench (invoices, subscriptions)
    ├── Marketing Workbench (campaigns, leads)
    ├── Support Workbench (cases, escalations)
    ├── Platform Console (Integration Manager)
    ├── MCP Connector (tools available to external AI)
    ├── Twin (can query Salesforce context)
    └── Automation (sync jobs running)
```

**No re-connection. No per-surface OAuth. No duplicated credentials.**

## Multi-Host Aggregation

Host types: `vercel | spineworkspace | custom | enterprise`

```typescript
// Fetch from all active hosts
const connectors = await fetchAllProjectedConnectors();
// Aggregates: Vercel Marketplace + IW Platform + Enterprise Connectors
```

## Connector Lifecycle

```
Host connects Salesforce
    ↓
IW discovers via host API
    ↓
Projection created in tenant context
    ↓
Available in all departmental views
    ↓
Sync jobs start automatically
    ↓
Data flows to Spine via Pipeline
```

## Authorization Flow

```
User clicks "Connect Salesforce"
    ↓
IW delegates to host OAuth
    ↓
Host completes OAuth flow
    ↓
Host returns connection metadata
    ↓
IW creates projection (no credentials stored)
    ↓
Connector available everywhere
```

## Departmental Filtering

Each departmental workbench filters the same connector catalog by relevance:

- **Sales**: Salesforce, HubSpot, Stripe
- **Customer Success**: Salesforce, Zendesk, Intercom
- **Finance**: Stripe, QuickBooks, Xero
- **Marketing**: HubSpot, Google Ads, Mailchimp
- **Support**: Zendesk, Jira, Slack

But the connections themselves are tenant-wide. No department owns a connector.

## Key Invariants

1. **The host owns the connection** — IW never stores credentials
2. **Connectors are projections, not copies** — IW maps host shape to platform shape
3. **Once connected, available everywhere** — no per-surface re-connection
4. **`connected_by` is audit** — `owner` is the tenant
5. **Authorization is host-delegated** — IW requests, host approves

## References

- `apps/platform/lib/connector-projections.ts` — projection system
- `apps/platform/lib/host-projections.ts` — multi-host aggregation
- `apps/platform/docs/CONNECTOR-PROJECTION-ARCHITECTURE.md` — full architecture
- `packages/auth-connectors-mfe/` — connector tray microfrontend
