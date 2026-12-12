import {
  canonicalize,
  hubSpotCompanyCacheId,
  loadPersonalHubSpotGrant,
  personalHubSpotCompanySourceKey,
  personalIntakeIdentity,
  personalIntakeAuthoritySql,
  readPersonalHubSpotIntake,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
  PlanDomainAuthorityDenied,
  type D1Like,
  type ExecutionPlan,
} from "@spineworkspace/capability";
import { z } from "zod";
import type { WorkDomainOwner, WorkDomainTarget } from "./work-domain-authority";
export interface PersonalWorkDomainDependencies {
  db: D1Like;
  pipeline?: WorkDomainOwner;
  secret: string | null;
}
const text = z.string().min(1).max(240);
const receiptSchema = z
  .object({
    scope: z.object({ tenantId: text, workspaceId: text, actorId: text }).strict(),
    activationId: z.string().uuid(),
    grantId: z.string().uuid(),
    workId: text,
    receipt: z
      .object({
        eventId: z.string().regex(/^[a-f0-9]{64}$/),
        eventHash: z.string().regex(/^[a-f0-9]{64}$/),
        canonicalId: text,
        entityVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        projectionVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        committedAt: z.string().datetime(),
      })
      .strict()
      .nullable(),
  })
  .strict();
const deny = (): never => {
  throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
};

/** Retained owner evidence, never a caller's company/portal hint or derived hash alone. */
export async function readPersonalWorkDomainTarget(
  plan: ExecutionPlan,
  deps: PersonalWorkDomainDependencies
): Promise<WorkDomainTarget> {
  if (
    plan.capabilityId !== "crm.account.update" ||
    plan.toolCapabilityId !== PERSONAL_HUBSPOT_UPDATE_TOOL ||
    !plan.workId ||
    typeof plan.normalizedInput.accountId !== "string" ||
    !plan.entityId
  )
    return deny();
  const scope = { tenantId: plan.tenantId, workspaceId: plan.workspaceId, actorId: plan.actorId };
  const grant = await loadPersonalHubSpotGrant(deps.db, scope, plan.connectionId);
  if (
    !grant?.allow_update ||
    grant.company_id !== plan.normalizedInput.accountId ||
    !/^[1-9][0-9]{0,19}$/.test(grant.portal_id) ||
    !/^[1-9][0-9]{0,19}$/.test(grant.company_id) ||
    plan.entityId !==
      hubSpotCompanyCacheId(
        plan.tenantId,
        personalHubSpotCompanySourceKey(grant.portal_id, grant.company_id)
      )
  )
    return deny();
  const locator = await deps.db
    .prepare(
      `SELECT id FROM personal_hubspot_activations
    WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND grant_id=? AND work_id=?`
    )
    .bind(plan.tenantId, plan.workspaceId, plan.actorId, plan.connectionId, plan.workId)
    .first<{ id: string }>();
  if (!locator || !z.string().uuid().safeParse(locator.id).success) return deny();
  const row = await readPersonalHubSpotIntake(deps.db, scope, locator.id, true);
  if (
    !row ||
    row.grant_id !== grant.id ||
    row.work_id !== plan.workId ||
    row.intent_id !== grant.intent_id ||
    row.intent_version !== grant.intent_version ||
    row.portal_id !== grant.portal_id ||
    row.company_id !== grant.company_id ||
    !row.envelope_json ||
    !row.envelope_hash ||
    !row.intake_event_id
  )
    return deny();
  const identity = await personalIntakeIdentity(row.envelope_json, scope, row.trace_id);
  if (identity.hash !== row.envelope_hash || identity.id !== row.intake_event_id) return deny();
  if (!deps.pipeline || !deps.secret) throw new Error("personal_domain_receipt_unavailable");
  const response = await readReceipt(
    deps.pipeline,
    new Request(`https://pipeline/internal/personal-intake/${row.id}`, {
      headers: {
        "x-service-secret": deps.secret,
        "x-tenant-id": scope.tenantId,
        "x-workspace-id": scope.workspaceId,
        "x-actor-id": scope.actorId,
      },
    })
  );
  const result = receiptSchema.parse(response);
  if (
    canonicalize(result.scope) !== canonicalize(scope) ||
    result.activationId !== row.id ||
    result.grantId !== grant.id ||
    result.workId !== plan.workId ||
    !result.receipt ||
    result.receipt.eventId !== row.intake_event_id ||
    result.receipt.eventHash !== row.envelope_hash
  )
    return deny();
  // Pipeline independently verifies the retained envelope's portal/Work/grant and exact PG receipt.
  // Re-read both current grant and active Work after that awaited owner boundary.
  const currentGrant = await loadPersonalHubSpotGrant(deps.db, scope, plan.connectionId);
  const current = await readPersonalHubSpotIntake(deps.db, scope, locator.id, true);
  if (
    !currentGrant ||
    !current ||
    canonicalize(currentGrant) !== canonicalize(grant) ||
    current.envelope_json !== row.envelope_json ||
    current.envelope_hash !== row.envelope_hash ||
    current.intake_event_id !== row.intake_event_id ||
    current.grant_id !== row.grant_id ||
    current.work_id !== row.work_id ||
    current.portal_id !== row.portal_id ||
    current.company_id !== row.company_id ||
    current.intent_id !== row.intent_id ||
    current.intent_version !== row.intent_version
  )
    return deny();
  return {
    capabilityId: "crm.account.update",
    entityId: result.receipt.canonicalId,
    provider: "hubspot",
    providerRecordId: grant.company_id,
    personalIntake: {
      activationId: row.id,
      grantId: grant.id,
      intentId: grant.intent_id,
      intentVersion: grant.intent_version,
      portalId: grant.portal_id,
      cacheEntityId: plan.entityId,
      eventId: result.receipt.eventId,
      eventHash: result.receipt.eventHash,
      entityVersion: result.receipt.entityVersion,
    },
  };
}

/** One deadline bounds both headers and body; a service stub ignoring abort cannot hang authorization. */
async function readReceipt(owner: WorkDomainOwner, request: Request): Promise<unknown> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("personal_domain_receipt_timeout"));
    }, 8_000);
  });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await Promise.race([
      owner.fetch(new Request(request, { signal: controller.signal, redirect: "manual" })),
      deadline,
    ]);
    if ([403, 404, 409].includes(response.status)) return deny();
    if (!response.ok || !response.body) throw new Error("personal_domain_receipt_unavailable");
    reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const item = await Promise.race([reader.read(), deadline]);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 8192) throw new Error("personal_domain_receipt_invalid");
      parts.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } finally {
    clearTimeout(timer!);
    controller.abort();
    void reader?.cancel().catch(() => undefined);
  }
}

/** One final SQL predicate rechecks grant, active Work and exact retained intake after Spine awaits. */
export async function assertPersonalWorkDomainTargetCurrent(
  plan: ExecutionPlan,
  deps: PersonalWorkDomainDependencies,
  target: WorkDomainTarget
): Promise<void> {
  const proof = target.personalIntake;
  if (!proof || !plan.workId) return deny();
  const row = await deps.db
    .prepare(
      `SELECT a.id FROM personal_hubspot_activations a
    WHERE a.id=? AND a.tenant_id=? AND a.workspace_id=? AND a.actor_id=? AND a.work_id=?
      AND a.grant_id=? AND a.intent_id=? AND a.intent_version=? AND a.portal_id=? AND a.company_id=?
      AND a.intake_event_id=? AND a.envelope_hash=? AND ${personalIntakeAuthoritySql("a")}
      AND EXISTS(SELECT 1 FROM personal_hubspot_company_grants g WHERE g.id=a.grant_id AND g.allow_update=1)`
    )
    .bind(
      proof.activationId,
      plan.tenantId,
      plan.workspaceId,
      plan.actorId,
      plan.workId,
      plan.connectionId,
      proof.intentId,
      proof.intentVersion,
      proof.portalId,
      target.providerRecordId,
      proof.eventId,
      proof.eventHash
    )
    .first<{ id: string }>();
  if (row?.id !== proof.activationId) return deny();
}
