# Gateway Service — Spine Fabric Boundary

## Overview

The Gateway service handles HTTP routing, authentication, tenant management, and onboarding. It writes to several tables that are **governance infrastructure**, not Spine Fabric entities.

This document clarifies the boundary between gateway infrastructure and Spine Fabric.

## Tables Written by Gateway

### Governance Infrastructure (Outside Spine Fabric)

These tables are **not** Spine Fabric entities. They are governance infrastructure that supports the platform:

| Table                 | Purpose                              | Spine Fabric?                      |
| --------------------- | ------------------------------------ | ---------------------------------- |
| `tenants`             | Tenant identity and configuration    | **NO** — Governance infrastructure |
| `tenant_users`        | Tenant membership and roles          | **NO** — Governance infrastructure |
| `workspaces`          | Workspace definitions                | **NO** — Governance infrastructure |
| `users`               | User identity                        | **NO** — Governance infrastructure |
| `audit_logs`          | Audit trail for governance decisions | **NO** — Governance infrastructure |
| `tenant_integrations` | Connector installation state         | **NO** — Governance infrastructure |
| `tenant_mcp_servers`  | MCP server configuration             | **NO** — Governance infrastructure |
| `action_proposals`    | Twin proposals                       | **NO** — Governance infrastructure |
| `action_audit`        | Action audit trail                   | **NO** — Governance infrastructure |
| `action_runs`         | Execution tracking                   | **NO** — Governance infrastructure |
| `twin_sessions`       | Twin handoff sessions                | **NO** — Governance infrastructure |
| `twin_audit_events`   | Twin audit trail                     | **NO** — Governance infrastructure |

### Spine Fabric Entities (Inside Spine Fabric)

These tables are Spine Fabric entities that should be routed through Pipeline:

| Table                 | Purpose                          | Spine Fabric?                 |
| --------------------- | -------------------------------- | ----------------------------- |
| `tenant_spine_config` | Projection definition for tenant | **YES** — Spine Fabric config |
| `spine_events`        | Event log for Spine mutations    | **YES** — Spine Fabric events |

## Architectural Principle

> **Governance infrastructure is the source of truth for tenant identity and platform configuration.**
> **Spine Fabric is the source of truth for organizational business context.**

The Gateway writes to governance infrastructure, not Spine Fabric. When the Gateway needs to write to Spine Fabric (e.g., `tenant_spine_config`), it should route through Pipeline.

## Required Changes

### 1. `tenant_spine_config` Should Route Through Pipeline

**Current:** Direct D1 write to `tenant_spine_config`.

**Required:** Route through Pipeline for canonical Spine write.

```typescript
// Current (BROKEN)
await db.prepare(`INSERT INTO tenant_spine_config ...`).bind(...).run();

// Required (CORRECT)
await pipeline.fetch("http://pipeline/api/write", {
  method: "POST",
  body: JSON.stringify({
    entity_type: "configuration",
    source: "gateway",
    data: { tenant_id, ...config },
  }),
});
```

### 2. Audit Table Inconsistency

**Current:** `onboarding.ts` writes to `audit_log` (singular), while `audit.ts` writes to `audit_logs` (plural).

**Required:** Unify to `audit_logs` (plural) everywhere.

### 3. Runtime DDL Should Be in Migrations

**Current:** `integrations.ts` runs `CREATE TABLE IF NOT EXISTS tenant_mcp_servers` on every request.

**Required:** Move all `CREATE TABLE` statements to D1 migrations.

### 4. Tables Not in Unified Schema

**Current:** Several tables (`users`, `tenant_spine_config`, `twin_sessions`, etc.) are not defined in the unified schema migration.

**Required:** Add these tables to the unified schema migration or document them as governance infrastructure.

## Summary

| Category                      | Tables                                                                                                           | Write Path                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **Governance Infrastructure** | tenants, tenant*users, workspaces, users, audit_logs, tenant_integrations, tenant_mcp_servers, action*_, twin\__ | Direct D1 (gateway-owned) |
| **Spine Fabric Entities**     | tenant_spine_config, spine_events                                                                                | Route through Pipeline    |
