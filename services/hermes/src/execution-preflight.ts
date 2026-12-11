import { AuthorityError, type ExecuteGovernedInput } from "@spineworkspace/capability";
import { GovernUnavailableError, type GovernBinding } from "./authority";

/** No process cache: every dispatch rechecks the persisted actor/binding authority. */
export function governExecutionPreflight(
  govern: GovernBinding,
  serviceSecret: string
): NonNullable<ExecuteGovernedInput["s5Preflight"]> {
  return async ({ plan, decision, approvedBy }) => {
    let res: Response;
    try {
      res = await govern.fetch(
        new Request("https://govern/v1/authority/execution-preflight", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-service-secret": serviceSecret,
            "x-tenant-id": plan.tenantId,
          },
          body: JSON.stringify({
            execution_plan_id: plan.id,
            governance_decision_id: decision.id,
            approved_by: approvedBy,
          }),
        })
      );
    } catch {
      throw new GovernUnavailableError("Fresh execution authority is unavailable");
    }
    if (res.status === 403 || res.status === 409)
      throw new AuthorityError(
        "execution_authority_revoked",
        "Current membership, approval or binding no longer authorizes this action"
      );
    if (!res.ok) throw new GovernUnavailableError("Fresh execution authority is unavailable");
    const body: unknown = await res.json().catch(() => null);
    if (
      !body ||
      typeof body !== "object" ||
      !("allowed" in body) ||
      body.allowed !== true ||
      !("plan_hash" in body) ||
      body.plan_hash !== plan.planHash ||
      !("decision_id" in body) ||
      body.decision_id !== decision.id
    )
      throw new GovernUnavailableError("Fresh execution authority returned an invalid receipt");
  };
}
