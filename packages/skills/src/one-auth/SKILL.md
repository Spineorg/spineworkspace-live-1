---
name: one-auth
description: >
  Single ecosystem entry — host-controlled identity, connector authorization,
  tenant resolution, and session issuance. One Auth is the entry layer,
  not the platform.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: auth
---

# One Auth Skill

One Auth is the single entry point into the SpineWorkspace ecosystem.
It provides identity, connector authorization, and ecosystem routing.
Host-controlled — the host remains authoritative for identity and credentials.

## When to Apply

Reference this skill when:

- Implementing authentication flows
- Resolving tenant and workspace context
- Authorizing connector access
- Building host-controlled auth patterns
- Understanding the One Auth vs MCP Auth split

## Entry Points

| Route                            | Purpose                               |
| -------------------------------- | ------------------------------------- |
| `/api/v1/auth`                   | Session resolution + login initiation |
| `/api/v1/connectors`             | Universal connection catalog          |
| `/api/v1/capabilities`           | Effective access with risk/approval   |
| `/api/v1/marketplace/connectors` | Installable connector catalog         |
| `/api/v1/spine`                  | Universal semantic model              |

## Host-Controlled Authentication

The host remains authoritative for:

- User identity
- Organization membership
- Connected accounts
- Connector authorization
- Credential ownership
- Access revocation

SpineWorkspace receives the minimum authorized context required to operate.

### Identity Resolution

Headers set by the host/Gateway:

```
x-tenant-id: tn_acme
x-user-id: usr_nirmal
x-host-id: spineworkspace-web
x-scopes: read,write
x-capabilities: entity360.*, tasks.*
```

### Login Flow

1. Host sets trusted headers
2. One Auth resolves session via Descope
3. Returns tenant_id, session, project_config
4. Login generates OAuth authorization URL with host_id, redirect_uri, scopes

## Two Independent Entry Paths

| Path     | Entry                   | Auth                    | Users                    |
| -------- | ----------------------- | ----------------------- | ------------------------ |
| One Auth | apps/one-access/        | Descope session + Clerk | Internal workspace users |
| MCP Auth | services/mcp-connector/ | OAuth 2.0 (RS256 JWT)   | External AI clients      |

Both share the same connector ecosystem. A user may:

- Use One Auth + connectors without MCP
- Use One Auth + API wrappers without the platform
- Use MCP Auth + MCP tools without the full platform
- Enter through host-controlled auth

## Connector Authorization

```
POST /api/v1/connectors/:connectorId/authorization
{
  "host_id": "chatgpt",
  "scopes": ["read", "write"]
}
→ { "grant_id": "grant_123", "expires_at": "..." }
```

## Capability Matrix

Three dimensions: hosts, roles, agents.

```
GET /api/v1/capabilities/matrix
→ {
    "hosts": { "spineworkspace-web": { "salesforce": "authorized" } },
    "roles": { "founder": { "entity360.*": "full" } },
    "agents": { "twin": { "spine.entity.read": "read" } }
  }
```

## Key Invariants

1. **One Auth is the only ecosystem entry point**
2. **The host remains authoritative for identity, credentials, and connector authorization**
3. **Connectors inside SpineWorkspace are governed projections, not duplicated connections**
4. **Authentication grants identity; capability entitlements determine what can be consumed**
5. **Frontend visibility must never substitute for backend enforcement**

## References

- `apps/one-access/` — universal auth, connectors, capabilities APIs
- `services/mcp-connector/src/lib/oauth-auth-server.ts` — MCP OAuth server
- `services/gateway/src/auth.ts` — Gateway identity resolution
