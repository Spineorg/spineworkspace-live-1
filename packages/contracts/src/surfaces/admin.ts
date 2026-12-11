/**
 * Administration Surface Contracts — Standardized Namespace
 *
 * All projection IDs use admin.* namespace
 * Version: 1.0.0
 */

import { SurfaceBackendContract } from "./types";

export const organizationsSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "organizations",
  route: "/app/admin/organizations",
  label: "Organizations",
  projectionId: "admin.organizations",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_organization",
  primaryTable: "spine_organizations",
  supportingTables: [
    "spine_organization_members",
    "spine_organization_settings",
    "spine_workspaces",
    "spine_tenant_bindings",
  ],
  readMode: "entity",
  commands: [
    {
      commandId: "admin.organization.create",
      commandVersion: "1.0.0",
      capabilityId: "admin.organization.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.organization.update",
      commandVersion: "1.0.0",
      capabilityId: "admin.organization.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "admin-operations",
    publishEvents: [
      { eventType: "admin.organization.created", version: "1.0.0" },
      { eventType: "admin.organization.updated", version: "1.0.0" },
    ],
    idempotencyScope: "tenant:admin:organization:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: false, user: false, role: true, department: false },
};

export const usersSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "users",
  route: "/app/admin/users",
  label: "Users",
  projectionId: "admin.users",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_user",
  primaryTable: "spine_users",
  supportingTables: [
    "spine_user_profiles",
    "spine_user_preferences",
    "spine_user_sessions",
    "spine_user_roles",
    "spine_user_permission_overrides",
  ],
  readMode: "collection",
  commands: [
    {
      commandId: "admin.user.invite",
      commandVersion: "1.0.0",
      capabilityId: "admin.user.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.user.update",
      commandVersion: "1.0.0",
      capabilityId: "admin.user.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.user.deactivate",
      commandVersion: "1.0.0",
      capabilityId: "admin.user.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "admin-operations",
    publishEvents: [
      { eventType: "admin.user.invited", version: "1.0.0" },
      { eventType: "admin.user.updated", version: "1.0.0" },
      { eventType: "admin.user.deactivated", version: "1.0.0" },
    ],
    idempotencyScope: "tenant:admin:user:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: true, role: true, department: false },
};

export const rolesSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "roles",
  route: "/app/admin/roles",
  label: "Roles",
  projectionId: "admin.roles",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_role",
  primaryTable: "spine_roles",
  supportingTables: ["spine_user_roles", "spine_role_permissions", "spine_role_hierarchy"],
  readMode: "entity",
  commands: [
    {
      commandId: "admin.role.create",
      commandVersion: "1.0.0",
      capabilityId: "admin.role.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.role.assign",
      commandVersion: "1.0.0",
      capabilityId: "admin.role.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.role.unassign",
      commandVersion: "1.0.0",
      capabilityId: "admin.role.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "admin-operations",
    publishEvents: [
      { eventType: "admin.role.created", version: "1.0.0" },
      { eventType: "admin.role.assigned", version: "1.0.0" },
      { eventType: "admin.role.unassigned", version: "1.0.0" },
    ],
    idempotencyScope: "tenant:admin:role:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: false, role: true, department: false },
};

export const permissionsSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "permissions",
  route: "/app/admin/permissions",
  label: "Permissions",
  projectionId: "admin.permissions",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_permission",
  primaryTable: "spine_permissions",
  supportingTables: [
    "spine_role_permissions",
    "spine_user_permission_overrides",
    "spine_permission_sets",
  ],
  readMode: "entity",
  commands: [
    {
      commandId: "admin.permission.create",
      commandVersion: "1.0.0",
      capabilityId: "admin.permission.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.permission.grant",
      commandVersion: "1.0.0",
      capabilityId: "admin.permission.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.permission.revoke",
      commandVersion: "1.0.0",
      capabilityId: "admin.permission.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "admin-operations",
    publishEvents: [
      { eventType: "admin.permission.created", version: "1.0.0" },
      { eventType: "admin.permission.granted", version: "1.0.0" },
      { eventType: "admin.permission.revoked", version: "1.0.0" },
    ],
    idempotencyScope: "tenant:admin:permission:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: false, role: true, department: false },
};

export const auditSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "audit",
  route: "/app/admin/audit",
  label: "Audit",
  projectionId: "admin.audit",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_audit_log",
  primaryTable: "spine_audit_log",
  supportingTables: [
    "spine_execution_traces",
    "spine_trace_spans",
    "spine_causation_links",
    "spine_execution_lineage",
    "spine_reconciliation_records",
  ],
  readMode: "timeline",
  commands: [
    {
      commandId: "admin.audit.export",
      commandVersion: "1.0.0",
      capabilityId: "admin.audit.export",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "audit-export",
    publishEvents: [{ eventType: "admin.audit.exported", version: "1.0.0" }],
    idempotencyScope: "tenant:admin:audit:command:idempotency-key",
    reprocessingPolicy: "automatic",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: false, role: true, department: false },
};

export const billingSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "billing",
  route: "/app/admin/billing",
  label: "Billing",
  projectionId: "admin.billing",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_billing_ledger",
  primaryTable: "spine_billing_ledger",
  supportingTables: [
    "spine_plans",
    "spine_subscriptions",
    "spine_usage_records",
    "spine_invoices",
    "spine_payment_methods",
  ],
  readMode: "aggregate",
  commands: [
    {
      commandId: "admin.billing.subscribe",
      commandVersion: "1.0.0",
      capabilityId: "admin.billing.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.billing.cancel",
      commandVersion: "1.0.0",
      capabilityId: "admin.billing.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.billing.update-payment",
      commandVersion: "1.0.0",
      capabilityId: "admin.billing.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "billing-operations",
    publishEvents: [
      { eventType: "billing.subscription.created", version: "1.0.0" },
      { eventType: "billing.subscription.cancelled", version: "1.0.0" },
      { eventType: "billing.invoice.generated", version: "1.0.0" },
    ],
    consumeEvents: [{ eventType: "usage.recorded", supportedVersions: ">=1.0.0 <2.0.0" }],
    idempotencyScope: "tenant:admin:billing:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: false, user: false, role: true, department: false },
};

export const deploymentsSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "deployments",
  route: "/app/admin/deployments",
  label: "Deployments",
  projectionId: "admin.deployments",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_deployment",
  primaryTable: "spine_deployments",
  supportingTables: [
    "spine_environments",
    "spine_releases",
    "spine_deployment_events",
    "spine_deployment_artifacts",
    "spine_deployment_approvals",
  ],
  readMode: "timeline",
  commands: [
    {
      commandId: "admin.deployment.promote",
      commandVersion: "1.0.0",
      capabilityId: "admin.deployment.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.deployment.rollback",
      commandVersion: "1.0.0",
      capabilityId: "admin.deployment.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "deployment-runtime",
    publishEvents: [
      { eventType: "deployment.promoted", version: "1.0.0" },
      { eventType: "deployment.rolled-back", version: "1.0.0" },
      { eventType: "deployment.approved", version: "1.0.0" },
    ],
    consumeEvents: [{ eventType: "release.created", supportedVersions: ">=1.0.0 <2.0.0" }],
    idempotencyScope: "tenant:admin:deployment:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: false, user: false, role: true, department: false },
};

export const apiKeysSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "api-keys",
  route: "/app/admin/api-keys",
  label: "API Keys",
  projectionId: "admin.api-keys",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_api_key",
  primaryTable: "spine_api_keys",
  supportingTables: ["spine_api_key_scopes", "spine_api_key_usage", "spine_secret_references"],
  readMode: "entity",
  commands: [
    {
      commandId: "admin.api-key.create",
      commandVersion: "1.0.0",
      capabilityId: "admin.api-key.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.api-key.revoke",
      commandVersion: "1.0.0",
      capabilityId: "admin.api-key.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "admin.api-key.rotate",
      commandVersion: "1.0.0",
      capabilityId: "admin.api-key.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "admin-operations",
    publishEvents: [
      { eventType: "admin.api-key.created", version: "1.0.0" },
      { eventType: "admin.api-key.revoked", version: "1.0.0" },
      { eventType: "admin.api-key.rotated", version: "1.0.0" },
    ],
    idempotencyScope: "tenant:admin:api-key:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: false, role: true, department: false },
};

export const securitySurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "security",
  route: "/app/admin/security",
  label: "Security",
  projectionId: "admin.security",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_security_event",
  primaryTable: "spine_security_events",
  supportingTables: [
    "spine_security_policies",
    "spine_incidents",
    "spine_incident_acknowledgements",
    "spine_vulnerability_scans",
    "spine_compliance_evidence",
  ],
  readMode: "timeline",
  commands: [
    {
      commandId: "admin.security.acknowledge-incident",
      commandVersion: "1.0.0",
      capabilityId: "admin.security.manage",
      authority: "admin",
      governanceRequired: false,
    },
    {
      commandId: "admin.security.resolve-incident",
      commandVersion: "1.0.0",
      capabilityId: "admin.security.manage",
      authority: "admin",
      governanceRequired: false,
    },
  ],
  runtime: {
    queue: "security-operations",
    publishEvents: [
      { eventType: "security.incident.acknowledged", version: "1.0.0" },
      { eventType: "security.incident.resolved", version: "1.0.0" },
    ],
    consumeEvents: [
      { eventType: "security.threat.detected", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "vulnerability.found", supportedVersions: ">=1.0.0 <2.0.0" },
    ],
    idempotencyScope: "tenant:admin:security:command:idempotency-key",
    reprocessingPolicy: "governed",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: false, role: true, department: false },
};

export const adminSurfaces = [
  organizationsSurface,
  usersSurface,
  rolesSurface,
  permissionsSurface,
  auditSurface,
  billingSurface,
  deploymentsSurface,
  apiKeysSurface,
  securitySurface,
];

export type { SurfaceBackendContract } from "./types";
