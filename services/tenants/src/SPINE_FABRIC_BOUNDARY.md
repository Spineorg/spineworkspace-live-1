# Tenants Service — Spine Fabric Boundary

## Overview

The Tenants service handles tenant lifecycle, user management, workspace provisioning, and connector installation. It writes to D1 tables that are **governance infrastructure**, not Spine Fabric entities.

## Tables Written by Tenants Service

### Governance Infrastructure (Outside Spine Fabric)

| Table          | Purpose                           | Spine Fabric?                      |
| -------------- | --------------------------------- | ---------------------------------- |
| `tenants`      | Tenant identity and configuration | **NO** — Governance infrastructure |
| `tenant_users` | Tenant membership and roles       | **NO** — Governance infrastructure |
| `workspaces`   | Workspace definitions             | **NO** — Governance infrastructure |
| `connectors`   | Connector installation state      | **NO** — Governance infrastructure |

### Spine Fabric Entities (Inside Spine Fabric)

| Table            | Purpose | Spine Fabric? |
| ---------------- | ------- | ------------- |
| (none currently) | —       | —             |

## Architectural Principle

> **The Tenants service is governance infrastructure.**
> **It owns tenant identity and platform configuration, not organizational business context.**

## Required Changes

### 1. Tenant Creation Should Emit Spine Events

**Current:** Direct D1 write to `tenants`, `tenant_users`, `workspaces`.

**Required:** Emit Spine events when a tenant is provisioned.

```typescript
// Current (BROKEN)
const batch = [
  db.prepare(`INSERT INTO tenants ...`).bind(...),
  db.prepare(`INSERT INTO tenant_users ...`).bind(...),
  db.prepare(`INSERT INTO workspaces ...`).bind(...),
];
await db.batch(batch);

// Required (CORRECT)
await db.batch(batch); // Still write to D1 as edge cache

// Also emit Spine event
await pipeline.fetch("http://pipeline/v1/spine/event", {
  method: "POST",
  body: JSON.stringify({
    entity_id: tenantId,
    event_type: "entity_created",
    payload: { tenant_name, tenant_slug, owner_email },
  }),
});
```

### 2. Connector Tokens Should Be Governed

**Current:** Direct D1 write to `connectors` table.

**Required:** Route through Pipeline for governed storage with provenance.

### 3. SSO Config Should Have Audit Trail

**Current:** Embedded JSON in `tenants.settings` field.

**Required:** Move to governed Spine events with audit trail.

## Summary

| Category                      | Tables                                        | Write Path                |
| ----------------------------- | --------------------------------------------- | ------------------------- |
| **Governance Infrastructure** | tenants, tenant_users, workspaces, connectors | Direct D1 (tenants-owned) |
| **Spine Fabric Entities**     | (none currently)                              | Route through Pipeline    |
