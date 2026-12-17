import {
  loadPersonalHubSpotGrant,
  personalIntakeAuthoritySql,
  readPersonalHubSpotIntake,
  type PersonalHubSpotIntakeRow,
} from "@spineworkspace/capability";
import {
  personalActivation,
  readMcpCommand,
  type PersonalActivation,
} from "@spineworkspace/contracts";
import type { DeveloperAuthority } from "./developer-console";
import { currentMcpAuthority } from "./mcp-authority";
import { projectPersonalHubSpotProvisioning } from "./personal-hubspot-provisioning";
type Port = Pick<Fetcher, "fetch">;
export interface PersonalActivationDeps {
  DB?: D1Database;
  CONNECTOR?: Port;
  PIPELINE?: Port;
  SERVICE_SECRET?: string;
  HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT?: string;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store", vary: "Cookie, Authorization" },
  });
const view = (row: PersonalHubSpotIntakeRow) => ({
  id: row.id,
  grantId: row.grant_id,
  workId: row.work_id,
  companyId: row.company_id,
  portalId: row.portal_id,
  state: row.state,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  receipt: null,
});
const evidence = (
  scope: { tenantId: string; workspaceId: string; actorId: string },
  entries: Array<{ row: PersonalHubSpotIntakeRow; activation: PersonalActivation }>
) => ({
  scope,
  activations: entries.map(({ activation }) => activation),
  provisioningBindings: entries.map(({ row, activation }) =>
    projectPersonalHubSpotProvisioning(row, activation)
  ),
});
export async function handlePersonalActivation(
  request: Request,
  scope: DeveloperAuthority,
  deps: PersonalActivationDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  if (!["owner", "admin", "member", "integrator"].includes(scope.membershipRole.toLowerCase()))
    return reply({ error: "personal_activation_forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  const environment = deps.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT;
  if (
    !deps.DB ||
    !deps.SERVICE_SECRET ||
    !environment ||
    !["development", "preview", "production"].includes(environment)
  )
    return reply({ error: "personal_activation_unavailable" }, 503);
  const url = new URL(request.url),
    base = "/api/v1/activation/personal/hubspot",
    scopeDto = { tenantId: scope.tenantId, workspaceId: scope.workspaceId, actorId: scope.actorId };
  if (url.search) return reply({ error: "invalid_personal_activation" }, 400);
  const headers = {
    "x-service-secret": deps.SERVICE_SECRET,
    "x-tenant-id": scope.tenantId,
    "x-workspace-id": scope.workspaceId,
    "x-actor-id": scope.actorId,
    "x-actor-type": "human",
    "content-type": "application/json",
  };
  try {
    if (
      !(await deps.DB.prepare(`SELECT 1 WHERE ${currentMcpAuthority("?1", "?2", "?3", false)}`)
        .bind(scope.tenantId, scope.workspaceId, scope.actorId)
        .first())
    )
      return reply({ error: "personal_activation_forbidden" }, 403);
    if (url.pathname === base && request.method === "GET") {
      const rows = await deps.DB.prepare(
        `SELECT a.* FROM personal_hubspot_activations a WHERE a.tenant_id=? AND a.workspace_id=? AND a.actor_id=? AND ${personalIntakeAuthoritySql("a", false)} AND EXISTS(SELECT 1 FROM managed_connection_intents WHERE id=a.intent_id AND environment=?) ORDER BY a.updated_at DESC LIMIT 100`
      )
        .bind(scope.tenantId, scope.workspaceId, scope.actorId, environment)
        .all<PersonalHubSpotIntakeRow>();
      if (rows.success !== true || !Array.isArray(rows.results))
        throw new Error("store_unavailable");
      return reply(
        evidence(
          scopeDto,
          rows.results.map((row) => ({ row, activation: personalActivation.parse(view(row)) }))
        )
      );
    }
    if (url.pathname === base && request.method === "POST") {
      const body = await readMcpCommand(request);
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => !["grantId", "workId"].includes(key)) ||
        !("grantId" in body) ||
        typeof body.grantId !== "string" ||
        !("workId" in body) ||
        typeof body.workId !== "string" ||
        !body.workId.trim() ||
        body.workId.length > 240
      )
        return reply({ error: "invalid_personal_activation" }, 400);
      const grant = await loadPersonalHubSpotGrant(deps.DB, scope, body.grantId, environment);
      if (!grant) return reply({ error: "personal_grant_not_found" }, 404);
      const id = crypto.randomUUID(),
        now = new Date().toISOString();
      const created = await deps.DB.prepare(
        `INSERT INTO personal_hubspot_activations(id,tenant_id,workspace_id,actor_id,grant_id,intent_id,intent_version,portal_id,company_id,work_id,trace_id,state,created_at,updated_at)
        SELECT a.id,a.tenant_id,a.workspace_id,a.actor_id,a.grant_id,a.intent_id,a.intent_version,a.portal_id,a.company_id,a.work_id,a.trace_id,'pending',?12,?12
        FROM(SELECT ?1 id,?2 tenant_id,?3 workspace_id,?4 actor_id,?5 grant_id,?6 intent_id,?7 intent_version,?8 portal_id,?9 company_id,?10 work_id,?11 trace_id) a
        WHERE ${personalIntakeAuthoritySql("a")} ON CONFLICT(tenant_id,workspace_id,actor_id,grant_id,work_id) DO NOTHING`
      )
        .bind(
          id,
          scope.tenantId,
          scope.workspaceId,
          scope.actorId,
          grant.id,
          grant.intent_id,
          grant.intent_version,
          grant.portal_id,
          grant.company_id,
          body.workId,
          `personal-intake:${id}`,
          now
        )
        .run();
      if (created.success !== true) throw new Error("store_unavailable");
      const row = await deps.DB.prepare(
        `SELECT a.* FROM personal_hubspot_activations a WHERE tenant_id=? AND workspace_id=? AND actor_id=? AND grant_id=? AND work_id=? AND ${personalIntakeAuthoritySql("a")}`
      )
        .bind(scope.tenantId, scope.workspaceId, scope.actorId, grant.id, body.workId)
        .first<PersonalHubSpotIntakeRow>();
      if (!row) return reply({ error: "owned_active_work_required" }, 409);
      return reply(
        evidence(scopeDto, [{ row, activation: personalActivation.parse(view(row)) }]),
        created.meta.changes === 1 ? 201 : 200
      );
    }
    const match = /^\/api\/v1\/activation\/personal\/hubspot\/([a-f0-9-]{36})(\/intake)?$/.exec(
      url.pathname
    );
    if (!match) return reply({ error: "not_found" }, 404);
    const row = await readPersonalHubSpotIntake(deps.DB, scope, match[1], Boolean(match[2]));
    if (!row || !(await loadPersonalHubSpotGrant(deps.DB, scope, row.grant_id, environment)))
      return reply({ error: "personal_activation_not_found" }, 404);
    if (match[2] && request.method === "POST") {
      const body = await readMcpCommand(request);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length)
        return reply({ error: "invalid_personal_activation" }, 400);
      if (!deps.CONNECTOR) return reply({ error: "personal_activation_unavailable" }, 503);
      const response = await deps.CONNECTOR.fetch(
        new Request(`https://connector/internal/personal-hubspot/grants/${row.grant_id}/intake`, {
          method: "POST",
          headers,
          body: JSON.stringify({ activationId: row.id }),
          signal: AbortSignal.timeout(25000),
        })
      );
      if (!response.ok) return reply({ error: "personal_intake_unconfirmed" }, 503);
      const current = await readPersonalHubSpotIntake(deps.DB, scope, row.id);
      if (!current) return reply({ error: "personal_activation_not_found" }, 404);
      return reply(
        evidence(scopeDto, [{ row: current, activation: personalActivation.parse(view(current)) }]),
        202
      );
    }
    if (!match[2] && request.method === "GET") {
      if (!row.envelope_json)
        return reply(
          evidence(scopeDto, [{ row, activation: personalActivation.parse(view(row)) }])
        );
      if (!deps.PIPELINE) return reply({ error: "personal_intake_readback_unavailable" }, 503);
      const read = await deps.PIPELINE.fetch(
        new Request(`https://pipeline/internal/personal-intake/${row.id}`, {
          headers,
          signal: AbortSignal.timeout(10000),
        })
      );
      if (!read.ok) return reply({ error: "personal_intake_readback_unavailable" }, 503);
      const result: unknown = await read.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("scope" in result) ||
        !result.scope ||
        typeof result.scope !== "object" ||
        !("tenantId" in result.scope) ||
        !("workspaceId" in result.scope) ||
        !("actorId" in result.scope) ||
        result.scope.tenantId !== scopeDto.tenantId ||
        result.scope.workspaceId !== scopeDto.workspaceId ||
        result.scope.actorId !== scopeDto.actorId ||
        !("activationId" in result) ||
        result.activationId !== row.id ||
        !("grantId" in result) ||
        result.grantId !== row.grant_id ||
        !("workId" in result) ||
        result.workId !== row.work_id ||
        !("receipt" in result)
      )
        throw new Error("invalid_receipt_scope");
      if (!(await readPersonalHubSpotIntake(deps.DB, scope, row.id)))
        return reply({ error: "personal_activation_not_found" }, 404);
      const activation = personalActivation.parse({
        ...view(row),
        ...(result.receipt ? { state: "verified", receipt: result.receipt } : {}),
      });
      if (
        activation.receipt &&
        (activation.receipt.eventId !== row.intake_event_id ||
          activation.receipt.eventHash !== row.envelope_hash)
      )
        throw new Error("invalid_receipt_identity");
      return reply(evidence(scopeDto, [{ row, activation }]));
    }
    return reply({ error: "method_not_allowed" }, 405);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof SyntaxError
            ? "invalid_personal_activation"
            : "personal_activation_unavailable",
      },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
