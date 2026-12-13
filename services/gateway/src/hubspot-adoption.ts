import { z } from "zod";
import { approvedHubSpotSources, hubSpotSourceAllows, normalizeGovernanceRole, type PersonalHubSpotScope } from "@spineworkspace/capability";
import { MANAGED_CONNECTION_INTENT_PATH, MANAGED_CONNECTION_PROVIDERS } from "@spineworkspace/contracts";

export const HUBSPOT_ADOPTION_PATH = `${MANAGED_CONNECTION_INTENT_PATH}/hubspot/adoption`;
const selection = z.object({ reference: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), revision: z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/) }).strict();
const publicSource = selection.extend({ label: z.string().min(1).max(200), portalId: z.string().regex(/^[1-9][0-9]{0,19}$/), state: z.literal("authorized") });
const result = z.object({ adopted: publicSource.nullable() });
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

export async function routeHubSpotAdoption(request: Request, env: {
  DB: D1Database; CONNECTOR?: Pick<Fetcher, "fetch">;
  HUBSPOT_APPROVED_CONNECTIONS?: string; HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT?: string;
}, scope: PersonalHubSpotScope, rawRole: string, secret: string): Promise<Response> {
  if (new URL(request.url).search || !["GET", "POST"].includes(request.method)) return reply({ error: "invalid_request" }, 400);
  const adopting = request.method === "POST";
  const canAdopt = ["owner", "admin"].includes(normalizeGovernanceRole(rawRole).toLowerCase());
  if (adopting && !canAdopt) return reply({ error: "owner_approval_required" }, 403);
  try {
    const sources = approvedHubSpotSources(env.HUBSPOT_APPROVED_CONNECTIONS).filter(item => hubSpotSourceAllows(item, scope));
    const available = canAdopt ? sources.map(({ reference, revision, label, portalId }) => ({ reference, revision, label, portalId })) : [];
    const input = adopting ? selection.safeParse(await request.json().catch(() => null)) : null;
    if (adopting && !input?.success) return reply({ error: "invalid_adoption" }, 400);
    const selected = input?.success ? sources.find(item => item.reference === input.data.reference && item.revision === input.data.revision) : undefined;
    if (adopting && !selected) return reply({ error: "approved_connection_unavailable" }, 403);
    if (!sources.length && !adopting && !env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT) return reply({ available, adopted: null });
    const environment = env.HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT;
    if (!environment || !["development", "preview", "production"].includes(environment) || !secret || !env.CONNECTOR) {
      return reply({ error: "existing_hubspot_unconfigured" }, 503);
    }
    const values = [scope.tenantId, scope.workspaceId, scope.actorId, environment];
    if (adopting) {
      const now = new Date().toISOString();
      await env.DB.prepare(`INSERT INTO managed_connection_intents
        (id, tenant_id, workspace_id, owner_actor_id, provider_key, configuration_version, environment, enabled, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'hubspot', ?, ?, 1, 1, ?, ?)
        ON CONFLICT(tenant_id, workspace_id, owner_actor_id, provider_key, environment) DO NOTHING`)
        .bind(crypto.randomUUID(), scope.tenantId, scope.workspaceId, scope.actorId,
          MANAGED_CONNECTION_PROVIDERS.hubspot.configurationVersion, environment, now, now).run();
    }
    const intent = await env.DB.prepare(`SELECT id, version, enabled, configuration_version FROM managed_connection_intents
      WHERE tenant_id = ? AND workspace_id = ? AND owner_actor_id = ? AND environment = ? AND provider_key = 'hubspot'`)
      .bind(...values).first<{ id: string; version: number; enabled: number; configuration_version: string }>();
    if (!intent && !adopting) return reply({ available, adopted: null });
    if (!intent || !intent.enabled || intent.configuration_version !== MANAGED_CONNECTION_PROVIDERS.hubspot.configurationVersion) {
      return reply({ error: "connection_intent_changed" }, 409);
    }
    const response = await env.CONNECTOR.fetch(new Request(`https://connector/internal/personal-hubspot/adoptions/${adopting ? "adopt" : "status"}`, {
      method: "POST", headers: {
        "content-type": "application/json", "x-service-secret": secret,
        "x-actor-id": scope.actorId, "x-actor-roles": normalizeGovernanceRole(rawRole),
        "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId,
      },
      body: JSON.stringify({ id: intent.id, version: intent.version, ...(selected ? { reference: selected.reference, revision: selected.revision } : {}) }),
      signal: AbortSignal.timeout(20_000),
    }));
    if (!response.ok) return reply({ error: response.status === 409 ? "connection_intent_changed" : "existing_hubspot_unavailable" }, [403, 409, 503].includes(response.status) ? response.status : 502);
    const parsed = result.safeParse(await response.json());
    if (!parsed.success) return reply({ error: "existing_hubspot_unavailable" }, 502);
    if (selected && (parsed.data.adopted?.reference !== selected.reference || parsed.data.adopted.revision !== selected.revision || parsed.data.adopted.portalId !== selected.portalId)) {
      return reply({ error: "existing_hubspot_unavailable" }, 502);
    }
    return reply({ available, adopted: parsed.data.adopted }, response.status);
  } catch {
    return reply({ error: "existing_hubspot_unavailable" }, 503);
  }
}
