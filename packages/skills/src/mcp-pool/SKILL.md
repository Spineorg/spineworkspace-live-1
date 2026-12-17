---
name: mcp-pool
description: >
  Internal capability registry and routing between MCP services.
  Invisible to external users. Customer Zero gets full access.
  External devs use MCP Connector (19 public tools) only.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: mcp
---

# MCP Pool Skill

Internal runtime control plane for capability routing and MCP lifecycle.
The MCP Pool is NOT customer-facing — it deploys to dev and customer-zero
profiles only. External tenants never discover this Worker's topology.

## When to Apply

Reference this skill when:

- Registering internal MCP services
- Routing capability requests between services
- Understanding governance enforcement for internal tools
- Configuring Customer Zero vs external access

## Architecture

```
External AI (Claude/ChatGPT)
    |
    v
MCP Connector (mcp.spineworkspace.com) — 19 public tools
    |
    v
MCP Pool (internal, service bindings) — capability routing
    |
    +-- Provider Management MCP (15 caps)
    +-- Integration Management MCP (28 caps)
    +-- Task Management MCP (22 caps)
    +-- Spine MCP (25 caps, Customer Zero only)
```

## Pre-Wired MCPs

### Provider Management MCP (15 capabilities)

```
provider.register, provider.list, provider.get, provider.update, provider.delete
apps.register, apps.list, apps.get
connections.create, connections.list, connections.get, connections.update, connections.delete
oauth.authorize, oauth.callback, oauth.refresh
```

### Integration Management MCP (28 capabilities)

```
connectors.install, connectors.configure, connectors.enable, connectors.disable,
connectors.remove, connectors.get, connectors.list, connectors.providers, connectors.stats
sync.start, sync.complete, sync.cancel, sync.retry, sync.list, sync.latest, sync.stats
webhooks.register, webhooks.pause, webhooks.resume, webhooks.remove, webhooks.list,
webhooks.findByEvent, webhooks.stats
schemas.register, schemas.normalize, schemas.list, schemas.latest, schemas.entityTypes, schemas.diff
discovery.register, discovery.list, discovery.get, discovery.connect
```

### Task Management MCP (22 capabilities)

```
tasks.create, tasks.schedule, tasks.watch, tasks.get, tasks.list, tasks.update,
tasks.delete, tasks.pause, tasks.resume, tasks.run, tasks.runNow, tasks.history,
tasks.createFromTemplate, tasks.listTemplates, tasks.getDue, tasks.markCompleted,
tasks.markFailed
```

### Spine MCP (25 capabilities — Customer Zero only)

```
connections.*, connectors.*, syncJobs.*, webhooks.*, schemas.*, capabilities.*, timeline.*, stats.*
```

## Governance Enforcement

Every capability resolve checks 4 layers:

1. **Tenant scope** — `allowedTenants` array on registration
2. **User scope** — `allowedUsers` array on registration
3. **Plane compatibility** — operational vs cognitive separation
4. **Cross-tenant / machine-client** — denied by default

## Customer Zero vs External

| Aspect          | Customer Zero            | External Devs        |
| --------------- | ------------------------ | -------------------- |
| MCP Pool access | Full (all 4 MCPs)        | None                 |
| Spine MCP       | Yes (25 caps)            | No                   |
| Local LLM tools | Yes                      | No                   |
| MCP Connector   | Full 29 tools + internal | 29 public tools only |

## Registration

```
POST /register
{
  "manifest": { "name": "...", "version": "...", "capabilities": [...] },
  "binding": "SERVICE_BINDING_NAME",
  "allowedTenants": ["iw-customer-zero"],
  "allowedUsers": []
}
```

## Invocation

```
POST /invoke
{
  "capability": "connectors.install",
  "args": { "provider": "salesforce", "config": {...} },
  "context": { "tenantId": "...", "userId": "..." }
}
```

## Health

- Periodic health checks via service binding pings
- Unhealthy MCPs removed from active routing
- Version resolution: exact match (100), prefix match (40-50), major-version match (30)

## References

- `services/mcp-pool/` — registry, resolver, health, routing
- `services/mcp-pool/src/registrations.ts` — pre-wired MCPs
- `services/mcp-connector/` — public-facing protocol bridge
