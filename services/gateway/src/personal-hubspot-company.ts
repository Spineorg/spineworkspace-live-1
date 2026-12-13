import { readOwnedWork } from "./owned-work";
import { SQL_ACTIVE_MEMBERSHIP_TENANT } from "./active-tenant";
import { z } from "zod";
import {
  capabilityPermissionsForRole,
  hubSpotCompanyCacheId,
  personalHubSpotCompanySourceKey,
  loadPersonalHubSpotGrant,
  normalizeGovernanceRole,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
  type ExecutionPlan,
  type PersonalHubSpotScope,
} from "@spineworkspace/capability";
import { MANAGED_CONNECTION_PROVIDERS, PERSONAL_HUBSPOT_COMPANY_GRANTS_PATH as PERSONAL_HUBSPOT_GRANTS } from "@spineworkspace/contracts";

export { PERSONAL_HUBSPOT_GRANTS };
const companyId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const workId = z.string().min(1).max(240);
const planId = z.string().regex(/^xpl_[\w-]{1,150}$/);
const decisionId = z.string().min(1).max(160);
const grantBody = z.object({ companyId, allowUpdate: z.boolean().default(false) }).strict();
const proposal = z.object({ workId, description: z.string().trim().min(1).max(2000) }).strict();
const approval = z.object({ workId, planId, decisionId }).strict();

type Port = Pick<Fetcher, "fetch">;
interface Ports {
  DB: D1Database;
  CONNECTOR?: Port;
  GOVERN?: Port;
  HERMES?: Port;
  PIPELINE?: Port;
  HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT?: string;
}

const noStore = { "cache-control": "private, no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });


export async function routePersonalHubSpotCompany(
  request: Request, env: Ports, actor: PersonalHubSpotScope, rawRole: string, secret: string
): Promise<Response> {
  const url = new URL(request.url);
  const environment = env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT;
  if (!secret || !environment || !["development", "preview", "production"].includes(environment)) {
    return reply({ error: "personal_company_service_unavailable" }, 503);
  }
  const headers = {
    "x-service-secret": secret, "content-type": "application/json",
    "x-actor-id": actor.actorId, "x-actor-type": "human",
    "x-tenant-id": actor.tenantId, "x-workspace-id": actor.workspaceId,
    "x-actor-roles": normalizeGovernanceRole(rawRole),
    "x-actor-permissions": capabilityPermissionsForRole(rawRole).join(","),
  };
  const post = (url: string, body: unknown) => new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
  const loader = async (path: string, body: unknown) => {
    if (!env.CONNECTOR) return reply({ error: "personal_company_service_unavailable" }, 503);
    const response = await env.CONNECTOR.fetch(post(`https://connector/internal/personal-hubspot/grants${path}`, body));
    return reply(await response.json(), response.status);
  };

  try {
    if (url.pathname === PERSONAL_HUBSPOT_GRANTS) {
      if (url.search || !["GET", "POST"].includes(request.method)) return reply({ error: "invalid_request" }, 400);
      const intent = await env.DB.prepare(
        `SELECT id, version FROM managed_connection_intents WHERE tenant_id = ? AND workspace_id = ?
         AND owner_actor_id = ? AND provider_key = 'hubspot' AND configuration_version = ? AND environment = ? AND enabled = 1`
      ).bind(actor.tenantId, actor.workspaceId, actor.actorId, MANAGED_CONNECTION_PROVIDERS.hubspot.configurationVersion, environment)
        .first<{ id: string; version: number }>();
      if (request.method === "GET") {
        if (!intent) return reply({ grants: [] });
        const { results } = await env.DB.prepare(
          `SELECT g.id AS grantId, g.company_id AS companyId, g.portal_id AS portalId, g.allow_update AS allowUpdate
           FROM personal_hubspot_company_grants g
           JOIN managed_connection_intents i ON i.id = g.intent_id AND i.version = g.intent_version
           JOIN tenant_connections c ON c.id = g.id AND c.tenant_id = i.tenant_id AND c.workspace_id = i.workspace_id
              AND c.owner_actor_id = i.owner_actor_id AND c.provider = 'hubspot' AND c.connection_type = 'hubspot'
              AND c.status = 'healthy' AND c.authorization_status = 'active'
           WHERE i.id = ? AND i.version = ? AND i.enabled = 1 AND i.tenant_id = ? AND i.workspace_id = ?
             AND i.owner_actor_id = ? AND g.revoked_at IS NULL ORDER BY g.granted_at, g.id LIMIT 100`
        ).bind(intent.id, intent.version, actor.tenantId, actor.workspaceId, actor.actorId)
          .all<{ grantId: string; companyId: string; portalId: string; allowUpdate: number }>();
        return reply({ grants: results.map(item => ({ ...item, allowUpdate: Boolean(item.allowUpdate) })) });
      }
      const input = grantBody.safeParse(await request.json().catch(() => null));
      if (!input.success) return reply({ error: "invalid_company_grant" }, 400);
      if (!intent) return reply({ error: "personal_authorization_required" }, 403);
      return await loader("", { ...input.data, ...intent });
    }

    const suffix = url.pathname.slice(PERSONAL_HUBSPOT_GRANTS.length);
    const match = /^\/([a-f0-9-]{36})\/(intake|revoke|prepare|approve|resume|status)$/.exec(suffix);
    if (!match) return reply({ error: "not_found" }, 404);
    const [, grantId, action] = match;
    if (request.method !== (["resume", "status"].includes(action) ? "GET" : "POST") || (action !== "resume" && url.search)) {
      return reply({ error: "invalid_request" }, 400);
    }
    if (action === "status") {
      if (request.headers.get("x-expected-workspace-id") !== actor.workspaceId) {
        return reply({ error: "integration_workspace_changed" }, 409);
      }
      const saved = await env.DB.prepare(`SELECT g.id AS grantId, g.company_id AS companyId,
        g.portal_id AS portalId, g.allow_update AS allowUpdate, g.revoked_at AS revokedAt,
        CASE WHEN g.revoked_at IS NOT NULL AND c.authorization_status='revoked' AND c.status='revoked' THEN 'revoked'
          WHEN g.revoked_at IS NULL AND i.enabled=1 AND i.version=g.intent_version AND i.configuration_version=?
            AND c.authorization_status='active' AND c.status='healthy' THEN 'active'
          ELSE 'inactive' END AS state
        FROM personal_hubspot_company_grants g JOIN managed_connection_intents i ON i.id=g.intent_id
        JOIN tenant_connections c ON c.id=g.id AND c.tenant_id=i.tenant_id AND c.workspace_id=i.workspace_id
          AND c.owner_actor_id=i.owner_actor_id AND c.provider='hubspot' AND c.connection_type='hubspot'
        WHERE g.id=? AND i.tenant_id=? AND i.workspace_id=? AND i.owner_actor_id=? AND i.environment=? AND i.provider_key='hubspot'
          AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id=i.workspace_id AND w.tenant_id=i.tenant_id)
          AND EXISTS (SELECT 1 FROM tenant_users WHERE tenant_id=i.tenant_id
            AND (principal_id=i.owner_actor_id OR (id=i.owner_actor_id AND COALESCE(principal_id,'')=''))
            AND status='active' AND lower(trim(role)) IN ('owner','admin','member','integrator')
            AND ${SQL_ACTIVE_MEMBERSHIP_TENANT})`)
        .bind(MANAGED_CONNECTION_PROVIDERS.hubspot.configurationVersion, grantId, actor.tenantId, actor.workspaceId, actor.actorId, environment)
        .first<{ grantId: string; companyId: string; portalId: string; allowUpdate: number; revokedAt: string | null; state: "active" | "inactive" | "revoked" }>();
      return saved ? reply({ grant: { ...saved, allowUpdate: Boolean(saved.allowUpdate) } }) : reply({ error: "company_grant_not_found" }, 404);
    }
    const grant = await loadPersonalHubSpotGrant(env.DB, actor, grantId, environment);
    if (!grant) return reply({ error: "company_grant_not_found" }, 404);
    if (action === "intake" || action === "revoke") return await loader(suffix, {});
    if (!grant.allow_update || !env.GOVERN || !env.HERMES) return reply({ error: "company_execution_unavailable" }, 409);
    const body = action === "resume" ? Object.fromEntries(url.searchParams) : await request.json().catch(() => null);
    const requestedWork = workId.safeParse((body as { workId?: unknown } | null)?.workId);
    if (!requestedWork.success) return reply({ error: "work_required" }, 400);
    const work = await readOwnedWork(env.DB, actor, requestedWork.data);
    if (!work) return reply({ error: "work_not_found" }, 404);
    if (action !== "resume" && work.state !== "active") return reply({ error: "work_not_active" }, 409);
    const entityId = hubSpotCompanyCacheId(actor.tenantId, personalHubSpotCompanySourceKey(grant.portal_id, grant.company_id));

    if (action === "prepare") {
      const input = proposal.safeParse(body);
      if (!input.success) return reply({ error: "invalid_company_update" }, 400);
      const entity = await env.DB.prepare(
        "SELECT id FROM grow_data WHERE id = ? AND tenant_id = ? AND type = 'account' AND source_tool = 'hubspot' AND source_id = ?"
      ).bind(entityId, actor.tenantId, grant.company_id).first();
      if (!entity) return reply({ error: "company_intake_required" }, 409);
      const fields = { description: input.data.description };
      const prepared = await env.GOVERN.fetch(post("https://govern/v1/capability/prepare", {
        capability_id: "crm.account.update", connection_id: grantId, preferred_provider: "hubspot",
        input: { accountId: grant.company_id, fields },
        expected_effects: [{ targetId: grant.company_id, description: "HubSpot company description matches the approved value", assertions: fields }],
        work_id: work.id, entity_id: entityId, entity_type: "account", origin: "twin",
      }));
      const result = await prepared.json() as {
        execution_plan?: ExecutionPlan; governance_decision?: { id: string; decision: string };
      };
      const plan = result.execution_plan;
      const decision = result.governance_decision;
      if (!prepared.ok || !plan || plan.connectionId !== grantId || plan.toolCapabilityId !== PERSONAL_HUBSPOT_UPDATE_TOOL ||
          !decision || decision.decision !== "approval_required") {
        return reply({ error: "company_update_not_approved_for_review" }, prepared.ok ? 403 : prepared.status);
      }
      return reply({ work, companyId: grant.company_id, planId: plan.id, decisionId: decision.id,
        description: input.data.description, state: "approval_required" }, 201);
    }

    const locator = action === "resume"
      ? z.object({ workId, planId }).strict().safeParse(body)
      : approval.safeParse(body);
    if (!locator.success) return reply({ error: "invalid_work_plan" }, 400);
    const planResponse = await env.GOVERN.fetch(new Request(
      `https://govern/v1/capability/plans/${encodeURIComponent(locator.data.planId)}`, { headers }
    ));
    if (!planResponse.ok) return reply({ error: "work_plan_unavailable" }, planResponse.status);
    const { plan, receipt } = await planResponse.json() as {
      plan?: ExecutionPlan; receipt?: { id: string; state: string; execution_id: string; reconciled_at: string } | null;
    };
    if (!plan || plan.actorId !== actor.actorId || plan.tenantId !== actor.tenantId ||
        plan.workspaceId !== actor.workspaceId || plan.workId !== work.id || plan.entityId !== entityId ||
        plan.connectionId !== grantId || plan.toolCapabilityId !== PERSONAL_HUBSPOT_UPDATE_TOOL ||
        plan.normalizedInput.accountId !== grant.company_id) return reply({ error: "work_plan_not_found" }, 404);
    if (action === "resume") {
      let continuityRunId: string | null = null;
      if (receipt?.state === "reconciled" && env.PIPELINE) {
        const target = new URL("https://pipeline/v1/continuity-runs");
        target.searchParams.set("work_id", work.id);
        target.searchParams.set("reconciliation_id", receipt.id);
        const readback = await env.PIPELINE.fetch(new Request(target, { headers })).catch(() => null);
        if (readback?.ok) {
          const value = await readback.json().catch(() => null) as { runs?: {
            run_id: string; tenant_id: string; work_id: string; reconciliation_state: string;
          }[] } | null;
          const run = value?.runs?.[0];
          if (run?.tenant_id === actor.tenantId && run.work_id === work.id && run.reconciliation_state === "reconciled") {
            continuityRunId = run.run_id;
          }
        }
      }
      return reply({
        work, companyId: grant.company_id, planId: plan.id,
        state: receipt?.state ?? "pending", receipt: receipt ?? null, continuityRunId,
      });
    }
    if (receipt) return reply({ error: "work_plan_already_executed" }, 409);
    const approved = approval.parse(body);
    const decision = await env.GOVERN.fetch(post("https://govern/v1/approvals", {
      execution_plan_id: plan.id, governance_decision_id: approved.decisionId,
    }));
    const token = await decision.json() as { approval_token?: unknown };
    if (!decision.ok || typeof token.approval_token !== "string") {
      return reply({ error: "company_update_approval_failed" }, decision.ok ? 502 : decision.status);
    }
    const executed = await env.HERMES.fetch(post("https://hermes/execute", {
      tenant_id: plan.tenantId, workspace_id: plan.workspaceId, actor_id: plan.actorId,
      execution_plan_id: plan.id, governance_decision_id: approved.decisionId,
      capability_id: plan.capabilityId, tool_capability_id: plan.toolCapabilityId, connection_id: plan.connectionId,
      idempotency_key: plan.idempotencyKey, normalized_input: plan.normalizedInput, approval_token: token.approval_token,
    }));
    const result = await executed.json() as { complete?: unknown; reconciliation?: { id?: string; state?: string } };
    return reply({
      work, planId: plan.id, complete: executed.ok && result.complete === true,
      state: result.reconciliation?.state ?? "execution_unavailable", receiptId: result.reconciliation?.id,
    }, executed.status);
  } catch {
    return reply({ error: "personal_company_service_unavailable" }, 503);
  }
}
