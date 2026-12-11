import { Hono } from "hono";
import { z } from "zod";
import {
  loadPersonalHubSpotGrant,
  PERSONAL_HUBSPOT_UPDATE_TOOL,
  type PersonalHubSpotScope,
} from "@spineworkspace/capability";
import type { PipelineQueueMessage } from "@spineworkspace/types";

import type { Env } from "./types";
import { enqueuePersonalHubSpotActivation } from "./personal-intake";
import {
  adoptedHubSpotCredential,
  adoptedHubSpotRoutes,
  PersonalHubSpotDenied as Denied,
} from "./adopted-hubspot";

const READ = "crm.objects.companies.read";
const WRITE = "crm.objects.companies.write";
const identifier = z.string().regex(/^[1-9][0-9]{0,19}$/);
const subject = z.object({ id: z.string().uuid(), version: z.number().int().positive() }).strict();
const grantInput = subject.extend({ companyId: identifier, allowUpdate: z.boolean() }).strict();
const update = z
  .object({
    accountId: identifier,
    fields: z.object({ description: z.string().trim().min(1).max(2000) }).strict(),
  })
  .strict();
const brokerList = z.object({
  connections: z.array(
    z.object({
      connection_id: z.string().min(1),
      provider: z.literal("hubspot"),
      provider_config_key: z.string(),
      tags: z.record(z.string(), z.string()),
      errors: z.array(z.unknown()),
    })
  ),
});
const brokerConnection = z.object({
  connection_id: z.string(),
  provider: z.literal("hubspot"),
  provider_config_key: z.string(),
  tags: z.record(z.string(), z.string()),
  credentials: z.object({
    access_token: z.string().min(1),
    raw: z.object({
      hub_id: z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), identifier]),
      scopes: z.array(z.string()),
    }),
  }),
});
const company = z.object({
  id: identifier,
  archived: z.literal(false),
  properties: z.record(z.string(), z.string().nullable()),
});

async function getCredential(
  env: Env,
  intent: z.infer<typeof subject>,
  write: boolean,
  scope: PersonalHubSpotScope
) {
  const adopted = await adoptedHubSpotCredential(env, intent, scope, write);
  if (adopted) return adopted;
  const integration = env.HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID?.trim();
  if (!integration || /^hubspot(?:-marketing)?$/i.test(integration) || !env.NANGO_SECRET_KEY) {
    throw new Error("personal_hubspot_unconfigured");
  }
  const base = (env.NANGO_BASE_URL || "https://api.nango.dev").replace(/\/+$/, "");
  const tags = {
    end_user_id: intent.id,
    spine_connection_mode: "personal",
    spine_intent_version: String(intent.version),
  };
  const matching = (record: { tags: Record<string, string>; provider_config_key: string }) =>
    record.provider_config_key === integration &&
    Object.entries(tags).every(([key, value]) => record.tags[key] === value);
  const listUrl = new URL(base + "/connections");
  listUrl.searchParams.set("limit", "2");
  for (const [key, value] of Object.entries(tags)) listUrl.searchParams.set(`tags[${key}]`, value);
  const options: RequestInit = {
    headers: { authorization: `Bearer ${env.NANGO_SECRET_KEY}` },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  };
  const list = await fetch(listUrl.toString(), options);
  if (!list.ok) throw new Error("broker_unavailable");
  const { connections } = brokerList.parse(await list.json());
  const [record] = connections;
  if (connections.length !== 1 || !matching(record) || record.errors.length) {
    throw new Denied("personal_authorization_unavailable");
  }
  const detailUrl = new URL(base + "/connections/" + encodeURIComponent(record.connection_id));
  detailUrl.searchParams.set("provider_config_key", integration);
  const result = await fetch(detailUrl.toString(), {
    ...options,
    signal: AbortSignal.timeout(8_000),
  });
  if (result.status === 404 || result.status === 424)
    throw new Denied("personal_authorization_unavailable");
  if (!result.ok) throw new Error("broker_unavailable");
  const detail = brokerConnection.parse(await result.json());
  const scopes = detail.credentials.raw.scopes;
  if (
    detail.connection_id !== record.connection_id ||
    !matching(detail) ||
    !scopes.includes(READ) ||
    (write && !scopes.includes(WRITE))
  ) {
    throw new Denied("personal_company_scopes_unavailable");
  }
  return {
    token: detail.credentials.access_token,
    portalId: String(detail.credentials.raw.hub_id),
  };
}

async function hubspotCompany(
  env: Env,
  credential: Awaited<ReturnType<typeof getCredential>>,
  companyId: string,
  properties?: { description: string }
) {
  const proxy = "proxy" in credential ? credential.proxy : null;
  const base = proxy
    ? `${(env.NANGO_BASE_URL || "https://api.nango.dev").replace(/\/+$/, "")}/proxy`
    : "https://api.hubapi.com";
  const url = new URL(`${base}/crm/v3/objects/companies/${companyId}`);
  if (!properties) {
    url.searchParams.set(
      "properties",
      "name,domain,website,industry,numberofemployees,description"
    );
    url.searchParams.set("archived", "false");
  }
  const response = await fetch(url.toString(), {
    method: properties ? "PATCH" : "GET",
    headers: {
      authorization: `Bearer ${proxy ? env.NANGO_SECRET_KEY : "token" in credential ? credential.token : ""}`,
      "content-type": "application/json",
      "cache-control": "no-cache",
      ...(proxy
        ? { "Provider-Config-Key": proxy.integrationId, "Connection-Id": proxy.connectionId }
        : {}),
    },
    ...(properties ? { body: JSON.stringify({ properties }) } : {}),
    cf: { cacheTtl: 0 },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if ([401, 403, 404].includes(response.status)) throw new Denied("hubspot_company_unavailable");
  if (!response.ok) throw new Error("hubspot_company_request_failed");
  const record = company.parse(await response.json());
  if (record.id !== companyId) throw new Denied("hubspot_company_mismatch");
  return record;
}

function scopeFor(headers: Headers): PersonalHubSpotScope | null {
  const actorId = headers.get("x-actor-id");
  const tenantId = headers.get("x-tenant-id");
  const workspaceId = headers.get("x-workspace-id");
  return actorId && tenantId && workspaceId ? { actorId, tenantId, workspaceId } : null;
}

export function personalHubSpotRoutes(
  enqueue: (env: Env, message: PipelineQueueMessage) => Promise<void>
) {
  const app = new Hono<{ Bindings: Env }>();
  app.use("/internal/personal-hubspot/*", async (c, next) => {
    if (!c.env.SERVICE_SECRET || c.req.header("x-service-secret") !== c.env.SERVICE_SECRET) {
      return c.json({ error: "forbidden" }, 403);
    }
    return next();
  });
  app.onError((error, c) =>
    error instanceof Denied
      ? c.json({ error: error.message }, 403)
      : c.json({ error: "personal_company_service_unavailable" }, 503)
  );
  app.route("/", adoptedHubSpotRoutes());

  app.post("/internal/personal-hubspot/grants", async (c) => {
    const scope = scopeFor(c.req.raw.headers);
    const db = c.env.EDGE_DB;
    if (!scope || !db) return c.json({ error: "personal_company_scope_unavailable" }, 503);
    const parsed = grantInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_company_grant" }, 400);
    const { id, version, companyId, allowUpdate } = parsed.data;
    const ownedIntent = `id = ? AND version = ? AND tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?
      AND provider_key = 'hubspot' AND configuration_version = 'hubspot-nango-personal-v1' AND enabled = 1`;
    const owner = [id, version, scope.tenantId, scope.workspaceId, scope.actorId];
    if (
      !(await db
        .prepare(`SELECT id FROM managed_connection_intents WHERE ${ownedIntent}`)
        .bind(...owner)
        .first())
    ) {
      throw new Denied("personal_intent_unavailable");
    }
    const credential = await getCredential(c.env, { id, version }, allowUpdate, scope);
    const grantId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.batch([
      db
        .prepare(
          `INSERT INTO personal_hubspot_company_grants
        (id, intent_id, intent_version, portal_id, company_id, allow_update, granted_at)
        SELECT ?, id, version, ?, ?, ?, ? FROM managed_connection_intents WHERE ${ownedIntent}
        ON CONFLICT DO NOTHING`
        )
        .bind(grantId, credential.portalId, companyId, Number(allowUpdate), now, ...owner),
      db
        .prepare(
          `INSERT INTO tenant_connections
        (id, tenant_id, workspace_id, connector_id, connection_type, provider, granted_scopes,
         status, owner_actor_id, authorization_status, last_checked_at, created_at, updated_at)
        SELECT g.id, i.tenant_id, i.workspace_id, 'hubspot', 'hubspot', 'hubspot', ?,
          'healthy', i.owner_actor_id, 'active', ?, ?, ?
        FROM personal_hubspot_company_grants g JOIN managed_connection_intents i ON i.id = g.intent_id
        WHERE g.id = ?`
        )
        .bind(JSON.stringify(allowUpdate ? [READ, WRITE] : [READ]), now, now, now, grantId),
    ]);
    const selected = await db
      .prepare(
        `SELECT id FROM personal_hubspot_company_grants
      WHERE intent_id = ? AND intent_version = ? AND portal_id = ? AND company_id = ? AND revoked_at IS NULL`
      )
      .bind(id, version, credential.portalId, companyId)
      .first<{ id: string }>();
    const grant = selected && (await loadPersonalHubSpotGrant(db, scope, selected.id));
    if (!grant) throw new Denied("personal_intent_unavailable");
    if (Boolean(grant.allow_update) !== allowUpdate)
      return c.json({ error: "revoke_existing_company_grant_first" }, 409);
    return c.json({ grantId: grant.id, companyId, allowUpdate }, grant.id === grantId ? 201 : 200);
  });

  app.post("/internal/personal-hubspot/grants/:id/:action", async (c) => {
    const scope = scopeFor(c.req.raw.headers);
    const db = c.env.EDGE_DB;
    if (!scope || !db) return c.json({ error: "personal_company_scope_unavailable" }, 503);
    const grant = await loadPersonalHubSpotGrant(db, scope, c.req.param("id"));
    if (!grant) throw new Denied("company_grant_unavailable");
    const action = c.req.param("action");
    if (action === "revoke") {
      const now = new Date().toISOString();
      await db.batch([
        db
          .prepare(
            "UPDATE personal_hubspot_company_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL"
          )
          .bind(now, grant.id),
        db
          .prepare(
            "UPDATE tenant_connections SET authorization_status = 'revoked', status = 'revoked', updated_at = ? WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?"
          )
          .bind(now, grant.id, scope.tenantId, scope.workspaceId, scope.actorId),
      ]);
      return c.json({ revoked: true });
    }
    if (!["intake", "update", "observe"].includes(action))
      return c.json({ error: "not_found" }, 404);
    const writing = action === "update";
    const input = writing ? update.safeParse(await c.req.json().catch(() => null)) : null;
    if (
      (action !== "intake" && !grant.allow_update) ||
      (writing && (!input?.success || input.data.accountId !== grant.company_id)) ||
      (action !== "intake" &&
        c.req.header("x-tool-capability-id") !== PERSONAL_HUBSPOT_UPDATE_TOOL) ||
      (action === "observe" && c.req.header("x-provider-reference") !== grant.company_id)
    ) {
      throw new Denied("company_grant_mismatch");
    }
    const intakeBody: unknown = action === "intake" ? await c.req.json().catch(() => null) : null;
    const activationId =
      intakeBody && typeof intakeBody === "object" && "activationId" in intakeBody
        ? intakeBody.activationId
        : undefined;
    if (activationId !== undefined) {
      if (
        typeof activationId !== "string" ||
        !z.string().uuid().safeParse(activationId).success ||
        Object.keys(intakeBody!).some((key) => key !== "activationId")
      )
        return c.json({ error: "invalid_personal_activation" }, 400);
      const result = await enqueuePersonalHubSpotActivation(
        db,
        scope,
        activationId,
        grant.id,
        async () => {
          const current = await getCredential(
            c.env,
            { id: grant.intent_id, version: grant.intent_version },
            false,
            scope
          );
          if (
            current.portalId !== grant.portal_id ||
            !(await loadPersonalHubSpotGrant(db, scope, grant.id))
          )
            throw new Denied("company_grant_changed");
          return hubspotCompany(c.env, current, grant.company_id);
        },
        (message) => enqueue(c.env, message)
      );
      return c.json(result, 202);
    }
    const credential = await getCredential(
      c.env,
      { id: grant.intent_id, version: grant.intent_version },
      action !== "intake",
      scope
    );
    if (
      credential.portalId !== grant.portal_id ||
      !(await loadPersonalHubSpotGrant(db, scope, grant.id))
    ) {
      throw new Denied("company_grant_changed");
    }
    const record = await hubspotCompany(
      c.env,
      credential,
      grant.company_id,
      input?.success ? input.data.fields : undefined
    );
    if (writing) return c.json({ acknowledged: true, provider_reference: record.id });

    if (action === "observe")
      return c.json({
        record: { description: record.properties.description ?? null },
        observation: {
          source: "provider_read_back",
          tenant_id: scope.tenantId,
          workspace_id: scope.workspaceId,
          connection_id: grant.id,
          provider: "hubspot",
          target_id: record.id,
          observed_at: new Date().toISOString(),
        },
      });

    if (!(await loadPersonalHubSpotGrant(db, scope, grant.id)))
      throw new Denied("company_grant_changed");
    const now = new Date().toISOString();
    await enqueue(c.env, {
      message_version: 1,
      stage: "analyze",
      source: "hubspot",
      source_type: "connector_sync",
      tenant_id: scope.tenantId,
      payload: {
        _entity_type: "account",
        _tenant_id: scope.tenantId,
        _source_id: record.id,
        _hubspot_portal_id: grant.portal_id,
        name: record.properties.name || "Unnamed company",
        data: {
          industry: record.properties.industry,
          website: record.properties.website || record.properties.domain,
          employee_count: Number(record.properties.numberofemployees) || undefined,
        },
      },
      metadata: {
        trace_id: c.req.header("x-correlation-id") || crypto.randomUUID(),
        attempt: 0,
        received_at: now,
        extracted_at: now,
        workspace_id: scope.workspaceId,
        actor_id: scope.actorId,
        binding_id: grant.id,
      },
    });
    return c.json({ companyId: record.id, status: "queued" }, 202);
  });
  return app;
}
