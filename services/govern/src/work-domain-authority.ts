import {
  readPersonalWorkDomainTarget,
  assertPersonalWorkDomainTargetCurrent,
  type PersonalWorkDomainDependencies,
} from "./personal-work-domain";
import {
  canonicalize,
  PlanDomainAuthorityDenied,
  type ExecutionPlan,
  type WorkDomainAuthority,
  type ResolvedCapability,
} from "@spineworkspace/capability";
import { z } from "zod";
const text = z.string().min(1).max(240);
const personalIntakeSchema = z
  .object({
    activationId: z.string().uuid(),
    grantId: z.string().uuid(),
    intentId: z.string().uuid(),
    intentVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    portalId: z.string().regex(/^[1-9][0-9]{0,19}$/),
    cacheEntityId: text,
    eventId: z.string().regex(/^[a-f0-9]{64}$/),
    eventHash: z.string().regex(/^[a-f0-9]{64}$/),
    entityVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const targetSchema = z
  .object({
    capabilityId: z.literal("crm.account.update"),
    canonicalId: text,
    entityVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    domainId: text,
    provider: z.enum(["salesforce", "hubspot"]),
    providerRecordId: text,
    personalIntake: personalIntakeSchema.optional(),
    intakeEventId: z.string().regex(/^[a-f0-9]{64}$/),
    intakeEventHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const authority = z
  .object({
    version: z.literal(1),
    source: z.literal("spine.work_records"),
    workId: text,
    domainId: text,
    revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    writeIntentId: text,
    target: targetSchema,
  })
  .strict();
export interface WorkDomainOwner {
  fetch(request: Request): Promise<Response>;
}
export interface WorkDomainTarget {
  capabilityId: "crm.account.update";
  entityId: string;
  provider: string;
  providerRecordId: string;
  personalIntake?: NonNullable<WorkDomainAuthority["target"]["personalIntake"]>;
}
export function workDomainTarget(plan: ExecutionPlan, provider: string): WorkDomainTarget | null {
  if (
    plan.capabilityId !== "crm.account.update" ||
    !plan.entityId ||
    !["salesforce"].includes(provider) ||
    typeof plan.normalizedInput.accountId !== "string" ||
    !plan.normalizedInput.accountId.trim()
  )
    return null;
  return {
    capabilityId: "crm.account.update",
    entityId: plan.entityId,
    provider,
    providerRecordId: plan.normalizedInput.accountId,
  };
}
export async function readWorkDomainAuthority(
  owner: WorkDomainOwner | undefined,
  secret: string | null,
  scope: { tenantId: string; workspaceId: string; actorId: string; workId: string },
  target: WorkDomainTarget
): Promise<WorkDomainAuthority> {
  if (!owner || !secret) throw new Error("work_domain_owner_unavailable");
  const response = await owner.fetch(
    new Request(`https://spine/v1/authority/work/${encodeURIComponent(scope.workId)}/domain`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-service-secret": secret,
        "x-tenant-id": scope.tenantId,
        "x-workspace-id": scope.workspaceId,
        "x-actor-id": scope.actorId,
      },
      body: JSON.stringify(target),
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    })
  );
  if ([400, 403, 404, 409].includes(response.status))
    throw new PlanDomainAuthorityDenied("plan_domain_changed", 409);
  if (!response.ok) throw new Error("work_domain_owner_unavailable");
  const body = z
    .object({ scope: z.object({ tenantId: z.string(), workspaceId: z.string() }), authority })
    .parse(await response.json());
  const proof = body.authority.target;
  if (
    body.scope.tenantId !== scope.tenantId ||
    body.scope.workspaceId !== scope.workspaceId ||
    body.authority.workId !== scope.workId ||
    proof.canonicalId !== target.entityId ||
    proof.capabilityId !== target.capabilityId ||
    proof.provider !== target.provider ||
    proof.providerRecordId !== target.providerRecordId ||
    proof.domainId !== body.authority.domainId ||
    canonicalize(proof.personalIntake ?? null) !== canonicalize(target.personalIntake ?? null) ||
    (target.personalIntake &&
      (proof.intakeEventId !== target.personalIntake.eventId ||
        proof.intakeEventHash !== target.personalIntake.eventHash ||
        proof.entityVersion !== target.personalIntake.entityVersion))
  )
    throw new Error("work_domain_scope_mismatch");
  return body.authority;
}
export async function assertCurrentWorkDomain(
  owner: WorkDomainOwner | undefined,
  secret: string | null,
  plan: ExecutionPlan,
  personal?: PersonalWorkDomainDependencies
) {
  if (!plan.domainAuthority) return;
  const target =
    plan.domainAuthority.target?.provider === "hubspot"
      ? personal
        ? await readPersonalWorkDomainTarget(plan, personal)
        : null
      : workDomainTarget(plan, plan.domainAuthority.target?.provider);
  if (!plan.workId || !target)
    throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
  const current = await readWorkDomainAuthority(
    owner,
    secret,
    {
      tenantId: plan.tenantId,
      workspaceId: plan.workspaceId,
      actorId: plan.actorId,
      workId: plan.workId,
    },
    target
  );
  if (canonicalize(current) !== canonicalize(plan.domainAuthority))
    throw new PlanDomainAuthorityDenied("plan_domain_changed", 409);
  if (target.personalIntake && personal)
    await assertPersonalWorkDomainTargetCurrent(plan, personal, target);
}
/** The second preparation may veto the first; it may not substitute a target, route or policy. */
export function domainResolutionIdentity(plan: ExecutionPlan) {
  return canonicalize({
    capabilityId: plan.capabilityId,
    toolCapabilityId: plan.toolCapabilityId,
    connectionId: plan.connectionId,
    route: plan.route,
    normalizedInput: plan.normalizedInput,
    expectedEffects: plan.expectedEffects,
    riskClass: plan.riskClass,
    reversibility: plan.reversibility,
  });
}

export function sameDomainResolution(
  current: ResolvedCapability,
  previous: ResolvedCapability
): boolean {
  return canonicalize(current) === canonicalize(previous);
}
