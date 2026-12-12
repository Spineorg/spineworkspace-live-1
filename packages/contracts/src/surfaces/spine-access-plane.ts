/**
 * Spine Access Plane Surface Contract
 *
 * Nav ID: spine-access-plane
 * Route: /app/spine-access
 * Projection ID: platform.spine-access-plane
 * Version: 1.0.0
 *
 * The Spine Access Plane provides scoped, redacted, authorized continuity
 * — NOT unrestricted organizational memory.
 *
 * It internally uses Spine Cache (performance) and Spine Mirror (security/distribution)
 * but exposes a unified authorized continuity bundle to external consumers.
 */

import { SurfaceBackendContract } from "./types";

export const spineAccessPlaneSurface: SurfaceBackendContract = {
  contractVersion: "1.0.0",
  navId: "spine-access-plane",
  route: "/app/spine-access",
  label: "Spine Access Plane",
  projectionId: "platform.spine-access-plane",
  projectionVersion: "1.0.0",
  primaryEntityType: "spine_access_projection",
  primaryTable: "spine_access_projections",
  supportingTables: [
    "spine_mirror_snapshots",
    "spine_cache_entries",
    "spine_context_bundles",
    "spine_authorized_projections",
    "spine_approved_memory",
    "spine_knowledge_references",
    "spine_session_contexts",
    "spine_assignment_states",
    "spine_capability_availability",
    "spine_execution_statuses",
    "spine_continuity_bundles",
    "spine_access_policies",
    "spine_redaction_rules",
    "spine_field_visibility",
  ],
  readMode: "projection",
  commands: [
    {
      commandId: "access-plane.request-bundle",
      commandVersion: "1.0.0",
      capabilityId: "access-plane.read",
      authority: "user",
      governanceRequired: false,
    },
    {
      commandId: "access-plane.refresh-projection",
      commandVersion: "1.0.0",
      capabilityId: "access-plane.refresh",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "access-plane.update-policy",
      commandVersion: "1.0.0",
      capabilityId: "access-plane.manage",
      authority: "admin",
      governanceRequired: true,
    },
    {
      commandId: "access-plane.invalidate-cache",
      commandVersion: "1.0.0",
      capabilityId: "access-plane.manage",
      authority: "admin",
      governanceRequired: true,
    },
  ],
  runtime: {
    queue: "spine-access-plane-runtime",
    publishEvents: [
      { eventType: "access-plane.bundle.requested", version: "1.0.0" },
      { eventType: "access-plane.projection.refreshed", version: "1.0.0" },
      { eventType: "access-plane.cache.invalidated", version: "1.0.0" },
      { eventType: "access-plane.policy.updated", version: "1.0.0" },
    ],
    consumeEvents: [
      { eventType: "fortress-spine.promoted", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "triage.promoted", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "memory.promoted", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "knowledge.ingested", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "assignment.state.changed", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "capability.availability.changed", supportedVersions: ">=1.0.0 <2.0.0" },
      { eventType: "execution.status.changed", supportedVersions: ">=1.0.0 <2.0.0" },
    ],
    idempotencyScope: "tenant:access-plane:command:idempotency-key",
    reprocessingPolicy: "automatic",
  },
  availability: "mandatory",
  scope: { tenant: true, workspace: true, user: true, role: true, department: true },
};
