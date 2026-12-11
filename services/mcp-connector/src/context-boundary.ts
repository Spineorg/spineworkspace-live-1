/**
 * Context Boundary — minimum-necessary continuity exchange.
 *
 * Humans, tools, and agents never receive unrestricted Spine access or another
 * actor's private reasoning. A boundary records purpose, scope, authority, and
 * expiry before a projection or relay is created.
 */

import { z } from "zod";
import type {
  ContextActorType,
  ContextBoundary,
  ContextExchangeMode,
  ContextProjection,
  ContextRef,
} from "@spineworkspace/types";
import {
  contractFromRegistryMetadata,
  evaluateAgentContract,
} from "@spineworkspace/types/agent-contract";
import type { StoredActiveContext } from "./active-context";

const ActorTypeSchema = z.enum(["human", "tool", "agent", "application"]);

const ContextRefSchema = z.object({
  type: z.string().min(1).max(120),
  id: z.string().min(1).max(240),
  route: z.string().max(500).optional(),
  workspaceId: z.string().max(160).optional(),
});

const ScopeSchema = z.object({
  entities: z
    .array(
      z.object({
        type: z.string().min(1).max(120),
        ids: z.array(z.string().max(240)).max(100).optional(),
      })
    )
    .max(50)
    .default([]),
  fields: z
    .array(z.object({ entityType: z.string().min(1).max(120), field: z.string().min(1).max(160) }))
    .max(250)
    .default([]),
  relationships: z
    .array(
      z.object({
        type: z.string().min(1).max(120),
        from: ContextRefSchema.optional(),
        to: ContextRefSchema.optional(),
      })
    )
    .max(100)
    .default([]),
  memoryScopes: z
    .array(z.enum(["personal", "role", "team", "org"]))
    .max(4)
    .default([]),
  temporalWindow: z
    .object({
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      lookbackDays: z.number().int().min(0).max(3650).optional(),
    })
    .optional(),
});

export const ContextBoundaryRequestSchema = z
  .object({
    source: ContextRefSchema.optional(),
    target: z.object({
      actorId: z.string().min(1).max(240),
      actorType: ActorTypeSchema,
      displayName: z.string().max(240).optional(),
    }),
    purpose: z.string().min(3).max(500),
    scope: ScopeSchema.prefault({}),
    permissions: z
      .object({
        read: z.boolean().default(true),
        derive: z.boolean().default(false),
        store: z.boolean().default(false),
        invoke: z.array(z.string().min(1).max(160)).max(50).default([]),
      })
      .prefault({}),
    policyRefs: z.array(z.string().min(1).max(240)).max(50).default([]),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();

export type ContextBoundaryRequest = z.infer<typeof ContextBoundaryRequestSchema>;

export interface BoundaryActor {
  tenantId: string;
  userId: string;
  role: string;
}

function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function sourceFromActiveContext(context: StoredActiveContext): ContextRef {
  if (context.entityType && context.entityId) {
    return { type: context.entityType, id: context.entityId, route: context.route };
  }
  return {
    type: context.contextType || "workbench-view",
    id: context.contextId,
    route: context.route,
  };
}

async function targetExists(
  db: D1Database,
  tenantId: string,
  target: { actorId: string; actorType: ContextActorType },
  assignment?: { scopes?: readonly string[] }
): Promise<boolean> {
  if (target.actorType === "human") return false;

  try {
    if (target.actorType === "agent") {
      const row = await db
        .prepare(
          "SELECT status, metadata FROM agent_registry WHERE tenant_id = ? AND agent_id = ? LIMIT 1"
        )
        .bind(tenantId, target.actorId)
        .first<{ status?: string | null; metadata?: string | null }>();
      if (!row || row.status !== "active") return false;
      const decision = evaluateAgentContract({
        contract: contractFromRegistryMetadata(row.metadata),
        tenantId,
        agentId: target.actorId,
        scopes: assignment?.scopes,
      });
      return decision.allowed;
    }

    const row = await db
      .prepare(
        "SELECT id FROM connector_catalog WHERE tenant_id = ? AND provider = ? AND status = 'active' LIMIT 1"
      )
      .bind(tenantId, target.actorId)
      .first();
    return Boolean(row);
  } catch {
    // Fail closed if the target registry is unavailable or migrations have not
    // yet been applied. A caller can never bypass the boundary through a DB error.
    return false;
  }
}

function parseDeclaredCapabilities(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Older registry rows may use a simple comma-delimited representation.
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Verify an action target declared the exact capability before delegation. */
export async function targetPermitsCapability(
  db: D1Database,
  tenantId: string,
  target: { actorId: string; actorType: ContextActorType },
  capabilityId: string
): Promise<boolean> {
  if (target.actorType === "human") return false;

  try {
    if (target.actorType === "agent") {
      const row = await db
        .prepare(
          "SELECT status, capabilities, metadata FROM agent_registry WHERE tenant_id = ? AND agent_id = ? LIMIT 1"
        )
        .bind(tenantId, target.actorId)
        .first<{ status?: string | null; capabilities?: string | null; metadata?: string | null }>();
      if (!row || row.status !== "active") return false;
      const decision = evaluateAgentContract({
        contract: contractFromRegistryMetadata(row.metadata),
        tenantId,
        agentId: target.actorId,
        capabilityId,
      });
      if (!decision.allowed) return false;
      const declared = parseDeclaredCapabilities(row.capabilities);
      return declared.includes("*") || declared.includes(capabilityId);
    }
    const row = await db
      .prepare(
        "SELECT operations FROM connector_catalog WHERE tenant_id = ? AND provider = ? AND status = 'active' LIMIT 1"
      )
      .bind(tenantId, target.actorId)
      .first<{ operations?: string | null }>();
    const declared = parseDeclaredCapabilities(row?.operations);
    return declared.includes("*") || declared.includes(capabilityId);
  } catch {
    return false;
  }
}

export function hasRequestedContextScope(scope: ContextBoundary["scope"]): boolean {
  return (
    scope.entities.length > 0 || scope.relationships.length > 0 || scope.memoryScopes.length > 0
  );
}

/**
 * The current projector can release only the active entity reference plus its
 * event evidence. Do not mark a relationship- or memory-only request prepared
 * until a purpose-specific projector for that data class exists.
 */
export function hasProjectableContextScope(scope: ContextBoundary["scope"]): boolean {
  return scope.entities.length > 0;
}

export async function createContextBoundary(
  db: D1Database,
  actor: BoundaryActor,
  activeContext: StoredActiveContext,
  request: ContextBoundaryRequest
): Promise<ContextBoundary> {
  const parsed = ContextBoundaryRequestSchema.parse(request);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const maxExpiryMs = nowMs + 60 * 60 * 1000;
  const requestedExpiryMs = parsed.expiresAt
    ? Date.parse(parsed.expiresAt)
    : nowMs + 15 * 60 * 1000;
  if (!Number.isFinite(requestedExpiryMs) || requestedExpiryMs <= nowMs) {
    throw new Error("Context boundary expiry must be in the future");
  }
  if (requestedExpiryMs > maxExpiryMs) {
    throw new Error("Context boundary expiry may not exceed one hour");
  }
  const expiresAt = new Date(requestedExpiryMs).toISOString();
  const activeSource = sourceFromActiveContext(activeContext);

  // The caller may describe the active source, but cannot substitute an
  // unrelated entity/reference and use the Bridge as a general data exfiltration API.
  if (
    parsed.source &&
    (parsed.source.type !== activeSource.type || parsed.source.id !== activeSource.id)
  ) {
    throw new Error("Context boundary source must match the active work context");
  }

  if (parsed.target.actorType === "human" && parsed.target.actorId !== actor.userId) {
    throw new Error("Cross-user context sharing requires a delegated membership policy");
  }

  if (
    parsed.target.actorType !== "human" &&
    !(await targetExists(db, actor.tenantId, parsed.target, {
      scopes: parsed.scope.memoryScopes,
    }))
  ) {
    throw new Error(
      parsed.target.actorType === "agent"
        ? "Target agent is not assignable under its Spine Agent contract"
        : "Target is not an active, tenant-authorized tool or agent"
    );
  }

  const boundary: ContextBoundary = {
    boundaryId: createId("boundary"),
    subject: {
      tenantId: actor.tenantId,
      actorId: actor.userId,
      actorType: "human",
    },
    source: activeSource,
    target: {
      tenantId: actor.tenantId,
      actorId: parsed.target.actorId,
      actorType: parsed.target.actorType,
      displayName: parsed.target.displayName,
    },
    scope: parsed.scope,
    purpose: parsed.purpose,
    permissions: parsed.permissions,
    policyRefs: ["continuity.minimum-necessary.v1", ...parsed.policyRefs],
    createdAt: now,
    expiresAt,
  };

  await db
    .prepare(
      `INSERT INTO context_boundaries (
         id, tenant_id, subject_actor_id, source_ref, target_actor_id, target_actor_type,
         purpose, scope, permissions, policy_refs, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      boundary.boundaryId,
      actor.tenantId,
      actor.userId,
      JSON.stringify(boundary.source),
      boundary.target.actorId,
      boundary.target.actorType,
      boundary.purpose,
      JSON.stringify(boundary.scope),
      JSON.stringify(boundary.permissions),
      JSON.stringify(boundary.policyRefs),
      boundary.createdAt,
      boundary.expiresAt
    )
    .run();

  return boundary;
}

/**
 * Build a deliberately minimal projection. Entity field values are not copied
 * here; a connector/capability must request only approved fields downstream.
 */
export function projectBoundaryContext(
  boundary: ContextBoundary,
  activeContext: StoredActiveContext,
  mode: ContextExchangeMode
): ContextProjection {
  const contextRef = boundary.source;
  const sourceInScope = boundary.scope.entities.some(
    (entity) =>
      entity.type === contextRef.type && (!entity.ids || entity.ids.includes(contextRef.id))
  );
  const entityLabel =
    activeContext.entityType && activeContext.entityId
      ? ` on ${activeContext.entityType} ${activeContext.entityId}`
      : "";

  return {
    exchangeId: createId("exchange"),
    boundaryId: boundary.boundaryId,
    mode,
    purpose: boundary.purpose,
    contextRefs: sourceInScope ? [contextRef] : [],
    facts: sourceInScope
      ? [
          {
            id: activeContext.eventId,
            summary: `${activeContext.eventType} in ${activeContext.viewId}${entityLabel}`,
            state: "OBSERVED",
            evidenceRefs: [
              {
                id: activeContext.eventId,
                type: "EVENT",
                label: "Active work context",
                source: "workbench-context-observer",
                observedAt: activeContext.occurredAt,
                freshness: "FRESH",
              },
            ],
            occurredAt: activeContext.occurredAt,
          },
        ]
      : [],
    evidenceRefs: sourceInScope
      ? [
          {
            id: activeContext.eventId,
            type: "EVENT",
            label: "Active work context",
            source: "workbench-context-observer",
            observedAt: activeContext.occurredAt,
            freshness: "FRESH",
          },
        ]
      : [],
    capabilityRefs: boundary.permissions.invoke,
    policyRefs: boundary.policyRefs,
    generatedAt: new Date().toISOString(),
    expiresAt: boundary.expiresAt,
    redactions: [
      "Private reasoning, prompts, credentials, and unrestricted entity fields are excluded.",
      ...(sourceInScope
        ? []
        : [
            "No active source reference was released because the requested scope did not authorize it.",
          ]),
    ],
  };
}

export async function recordContextExchange(
  db: D1Database,
  projection: ContextProjection,
  boundary: ContextBoundary,
  status: "prepared" | "delivered" = "prepared",
  supplement?: Record<string, unknown>
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO context_exchange_log (
         id, tenant_id, boundary_id, mode, target_actor_id, target_actor_type,
         payload, status, created_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      projection.exchangeId,
      boundary.subject.tenantId,
      boundary.boundaryId,
      projection.mode,
      boundary.target.actorId,
      boundary.target.actorType,
      JSON.stringify(supplement ? { projection, ...supplement } : projection),
      status,
      projection.generatedAt,
      projection.expiresAt || null
    )
    .run();
}
