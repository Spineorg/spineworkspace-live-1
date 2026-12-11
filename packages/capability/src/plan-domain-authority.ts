import {
  hubSpotCompanyCacheId,
  personalHubSpotCompanySourceKey,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
} from "./personal-hubspot-grant";
import type { D1Like } from "./d1-stores";
import type { ExecutionPlan } from "./execution-plan";

export class PlanDomainAuthorityDenied extends Error {
  constructor(
    readonly code:
      | "domain_membership_required"
      | "domain_policy_invalid"
      | "plan_domain_context_required"
      | "domain_contributor_required"
      | "plan_domain_changed",
    readonly status: 403 | 409
  ) {
    super(code);
  }
}

/** Domain authority narrows current organization grants; it never creates them.
 * Legacy plans remain unusable under an explicit domain policy.
 */
export async function assertPlanDomainAuthority(
  db: D1Like,
  plan: Pick<ExecutionPlan, "tenantId" | "workspaceId" | "actorId"> &
    Partial<
      Pick<
        ExecutionPlan,
        | "workId"
        | "domainAuthority"
        | "capabilityId"
        | "entityId"
        | "normalizedInput"
        | "connectionId"
        | "toolCapabilityId"
      >
    >,
  reviewerId?: string,
  evaluateDomain?: (
    role: string,
    metadata: unknown,
    domainId?: string
  ) => "unrestricted" | "context_required" | "invalid" | "denied" | "contributor"
): Promise<void> {
  for (const actorId of new Set([plan.actorId, ...(reviewerId ? [reviewerId] : [])])) {
    const row = await db
      .prepare(
        `SELECT m.metadata, m.role FROM tenant_users m
      JOIN tenants t ON t.id=m.tenant_id AND t.status='active'
      JOIN workspaces w ON w.tenant_id=t.id AND w.id=?
      WHERE m.tenant_id=? AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
        AND m.status='active'`
      )
      .bind(plan.workspaceId, plan.tenantId, actorId, actorId)
      .first<{ metadata: unknown; role: string }>();
    if (!row) throw new PlanDomainAuthorityDenied("domain_membership_required", 403);
    let metadata: unknown = row.metadata;
    if (typeof metadata === "string") {
      try {
        metadata = JSON.parse(metadata);
      } catch {
        throw new PlanDomainAuthorityDenied("domain_policy_invalid", 403);
      }
    }
    if (metadata != null && (typeof metadata !== "object" || Array.isArray(metadata)))
      throw new PlanDomainAuthorityDenied("domain_policy_invalid", 403);
    const authority = plan.domainAuthority;
    if (!authority) {
      const access = evaluateDomain?.(row.role, metadata);
      if (access === "invalid") throw new PlanDomainAuthorityDenied("domain_policy_invalid", 403);
      if (
        access === "context_required" ||
        (!evaluateDomain &&
          typeof metadata === "object" &&
          metadata !== null &&
          Object.hasOwn(metadata, "domain_roles"))
      )
        throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
      continue;
    }
    if (
      authority.version !== 1 ||
      authority.source !== "spine.work_records" ||
      authority.workId !== plan.workId ||
      !Number.isSafeInteger(authority.revision) ||
      authority.revision <= 0 ||
      !authority.writeIntentId
    )
      throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
    const target = authority.target;
    if (
      !target ||
      target.capabilityId !== "crm.account.update" ||
      target.capabilityId !== plan.capabilityId ||
      target.providerRecordId !== plan.normalizedInput?.accountId ||
      target.domainId !== authority.domainId ||
      !["salesforce", "hubspot"].includes(target.provider) ||
      !Number.isSafeInteger(target.entityVersion) ||
      target.entityVersion < 1 ||
      !/^[a-f0-9]{64}$/.test(target.intakeEventId) ||
      !/^[a-f0-9]{64}$/.test(target.intakeEventHash)
    )
      throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
    const personal = target.personalIntake;
    if (
      target.provider === "salesforce"
        ? target.canonicalId !== plan.entityId || personal !== undefined
        : !personal ||
          plan.toolCapabilityId !== PERSONAL_HUBSPOT_UPDATE_TOOL ||
          personal.grantId !== plan.connectionId ||
          personal.cacheEntityId !== plan.entityId ||
          !/^[1-9][0-9]{0,19}$/.test(personal.portalId) ||
          personal.cacheEntityId !==
            hubSpotCompanyCacheId(
              plan.tenantId,
              personalHubSpotCompanySourceKey(personal.portalId, target.providerRecordId)
            ) ||
          personal.entityVersion !== target.entityVersion ||
          personal.eventId !== target.intakeEventId ||
          personal.eventHash !== target.intakeEventHash
    )
      throw new PlanDomainAuthorityDenied("plan_domain_context_required", 409);
    if (evaluateDomain?.(row.role, metadata, authority.domainId) !== "contributor")
      throw new PlanDomainAuthorityDenied("domain_contributor_required", 403);
  }
}
