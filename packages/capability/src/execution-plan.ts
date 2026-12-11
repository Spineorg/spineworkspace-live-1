/**
 * Immutable execution plans.
 *
 * A plan is created before Governance evaluates it and must not mutate after.
 * Immutability is enforced two ways: the object graph is deep-frozen, and the
 * plan carries a content hash that Hermes re-derives before executing.
 */

import type {
  ActorContext,
  WorkDomainAuthority,
  CapabilityRoute,
  EffectOperation,
  ExecutionContext,
  ResolvedCapability,
  Reversibility,
  RiskClass,
} from "./contracts";
import { contentHash } from "./canonical-json";

export type { EffectOperation };

/** What the plan claims will change in provider reality. Reconciliation checks these. */
export interface Effect {
  readonly kind: string;
  readonly operation: EffectOperation;
  readonly targetType: string;
  readonly targetId?: string;
  readonly description: string;
  readonly assertions?: Readonly<Record<string, unknown>>;
}

/**
 * What a caller supplies. The effect's identity (kind, operation, target type)
 * is stamped from the resolved tool capability rather than accepted from the
 * caller, so a plan cannot claim an effect the capability does not produce.
 */
export interface ExpectedEffectDraft {
  readonly description: string;
  readonly targetId?: string;
  readonly assertions?: Readonly<Record<string, unknown>>;
}

export interface EvidenceReference {
  readonly id: string;
  readonly kind:
    | "source_record"
    | "spine_entity"
    | "projection"
    | "twin_reasoning"
    | "document"
    | "signal"
    | "prior_execution";
  readonly uri?: string;
  readonly capturedAt: string;
  readonly summary?: string;
}

export interface ExecutionPlan {
  readonly id: string;

  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  /** Identity class stamped at preparation and covered by planHash. */
  readonly actorType?: ActorContext["actorType"];

  readonly capabilityId: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;

  readonly normalizedInput: Readonly<Record<string, unknown>>;

  readonly expectedEffects: readonly Effect[];
  readonly evidenceContext: readonly EvidenceReference[];

  readonly riskClass: RiskClass;
  readonly reversibility: Reversibility;

  /** Governing execution route, stamped from the resolved tool capability. */
  readonly route: CapabilityRoute;

  readonly idempotencyKey: string;

  readonly correlationId: string;
  readonly createdAt: string;

  /** Continuity anchors carried from the originating context into promotion. */
  readonly domainAuthority?: WorkDomainAuthority;
  readonly workId?: string;
  readonly entityId?: string;

  /** SHA-256 over every field above. Recomputed downstream to detect tampering. */
  readonly planHash: string;
}

export interface CreateExecutionPlanInput {
  readonly resolved: ResolvedCapability;
  readonly actor: ActorContext;
  readonly context: ExecutionContext;
  readonly normalizedInput: Readonly<Record<string, unknown>>;
  readonly expectedEffects: readonly ExpectedEffectDraft[];
  readonly evidenceContext?: readonly EvidenceReference[];
  readonly idempotencyKey?: string;
  readonly planId?: string;
  readonly createdAt?: string;
}

export async function createExecutionPlan(input: CreateExecutionPlanInput): Promise<ExecutionPlan> {
  const { resolved, actor, context } = input;

  if (actor.tenantId !== resolved.tenantId) {
    throw new Error("Execution plan actor tenant does not match resolved capability tenant");
  }
  if (actor.workspaceId !== resolved.workspaceId) {
    throw new Error("Execution plan actor workspace does not match resolved capability workspace");
  }

  const body = {
    tenantId: resolved.tenantId,
    workspaceId: resolved.workspaceId,
    actorId: actor.actorId,
    actorType: actor.actorType,
    capabilityId: resolved.semanticCapability.id,
    toolCapabilityId: resolved.toolCapability.id,
    connectionId: resolved.connectionId,
    normalizedInput: input.normalizedInput,
    expectedEffects: input.expectedEffects.map((draft) => stampEffect(draft, resolved)),
    evidenceContext: input.evidenceContext ?? [],
    riskClass: resolved.toolCapability.riskClass,
    reversibility: resolved.toolCapability.reversibility,
    route: resolved.toolCapability.route ?? "connector",
    idempotencyKey:
      input.idempotencyKey ??
      `${resolved.tenantId}:${resolved.toolCapability.id}:${context.correlationId}`,
    correlationId: context.correlationId,
    createdAt: input.createdAt ?? new Date().toISOString(),
    ...(context.domainAuthority ? { domainAuthority: context.domainAuthority } : {}),
    workId: context.workId,
    entityId: context.entityId,
  } as const;

  const plan: ExecutionPlan = {
    id: input.planId ?? `xpl_${crypto.randomUUID()}`,
    ...body,
    planHash: await contentHash(body),
  };

  return deepFreeze(plan);
}

/** Re-derives the hash from plan content; false means the plan mutated. */
export async function verifyPlanIntegrity(plan: ExecutionPlan): Promise<boolean> {
  const { id: _id, planHash, ...body } = plan;
  return (await contentHash(body)) === planHash;
}

/** Stamp a caller's draft with the tool capability's effect signature. */
function stampEffect(draft: ExpectedEffectDraft, resolved: ResolvedCapability): Effect {
  const signature = resolved.toolCapability.effectSignature;
  return {
    kind: signature.kind,
    operation: signature.operation,
    targetType: signature.targetType,
    targetId: draft.targetId,
    description: draft.description,
    assertions: draft.assertions,
  };
}

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}
