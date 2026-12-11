import { Hono } from "hono";
import { z } from "zod";
import { approvedHubSpotSources, hubSpotSourceAllows, type ApprovedHubSpotSource, type PersonalHubSpotScope } from "@spineworkspace/capability";
import type { Env } from "./types";

export class PersonalHubSpotDenied extends Error {}
const READ = "crm.objects.companies.read";
const WRITE = "crm.objects.companies.write";
const subject = z.object({ id: z.string().uuid(), version: z.number().int().positive() }).strict();
const adoption = subject.extend({ reference: z.string().min(1).max(100), revision: z.string().min(1).max(100) }).strict();
const metadata = z.object({
  connection_id: z.string(), provider_config_key: z.string(), provider: z.literal("hubspot"),
  errors: z.array(z.unknown()),
  credentials: z.object({ raw: z.object({ hub_id: z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[1-9][0-9]{0,19}$/)]), scopes: z.array(z.string()) }) }),
});
type ReferenceRow = {
  adoption_id: string;
  source_reference: string; source_revision: string; integration_id: string;
  broker_connection_id: string; portal_id: string; revoked_at: string | null;
};
const ownerWhere = `id = ? AND version = ? AND tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?
  AND provider_key = 'hubspot' AND configuration_version = 'hubspot-nango-personal-v1' AND enabled = 1`;
const approvingMember = `AND EXISTS (SELECT 1 FROM tenant_users m WHERE m.tenant_id = managed_connection_intents.tenant_id
  AND (m.principal_id = managed_connection_intents.owner_actor_id OR
    (m.id = managed_connection_intents.owner_actor_id AND COALESCE(m.principal_id, '') = ''))
  AND m.status = 'active' AND lower(trim(m.role)) IN ('owner', 'admin'))`;

function approvedSource(env: Env, scope: PersonalHubSpotScope, reference: string, revision: string) {
  const source = approvedHubSpotSources(env.HUBSPOT_APPROVED_CONNECTIONS).find(item =>
    item.reference === reference && item.revision === revision && hubSpotSourceAllows(item, scope));
  if (!source) throw new PersonalHubSpotDenied("approved_connection_unavailable");
  return source;
}

async function confirmBroker(env: Env, source: ApprovedHubSpotSource, write: boolean) {
  if (!env.NANGO_SECRET_KEY) throw new Error("broker_unconfigured");
  const url = new URL(`${(env.NANGO_BASE_URL || "https://api.nango.dev").replace(/\/+$/, "")}/connections/${encodeURIComponent(source.connectionId)}`);
  url.searchParams.set("provider_config_key", source.integrationId);
  const response = await fetch(url.toString(), {
    headers: { authorization: `Bearer ${env.NANGO_SECRET_KEY}` }, redirect: "manual", signal: AbortSignal.timeout(8_000),
  });
  if ([401, 403, 404, 424].includes(response.status)) throw new PersonalHubSpotDenied("approved_connection_unavailable");
  if (!response.ok) throw new Error("broker_unavailable");
  // Parse only authority metadata. OAuth tokens are never returned or persisted.
  const record = metadata.safeParse(await response.json());
  if (!record.success || record.data.connection_id !== source.connectionId ||
      record.data.provider_config_key !== source.integrationId || record.data.errors.length ||
      String(record.data.credentials.raw.hub_id) !== source.portalId ||
      !record.data.credentials.raw.scopes.includes(READ) || (write && !record.data.credentials.raw.scopes.includes(WRITE))) {
    throw new PersonalHubSpotDenied("approved_connection_mismatch");
  }
}

async function referenceFor(env: Env, intent: z.infer<typeof subject>, scope: PersonalHubSpotScope) {
  if (!env.EDGE_DB) throw new Error("connection_store_unavailable");
  return env.EDGE_DB.prepare(`SELECT b.adoption_id, b.source_reference, b.source_revision, b.integration_id,
      b.broker_connection_id, b.portal_id, b.revoked_at
    FROM personal_hubspot_broker_references b JOIN managed_connection_intents i ON i.id = b.intent_id AND i.version = b.intent_version
    WHERE i.id = ? AND i.version = ? AND i.tenant_id = ? AND i.workspace_id = ? AND i.owner_actor_id = ?
      AND i.enabled = 1 AND i.provider_key = 'hubspot' AND i.configuration_version = 'hubspot-nango-personal-v1'`)
    .bind(intent.id, intent.version, scope.tenantId, scope.workspaceId, scope.actorId).first<ReferenceRow>();
}

function matchReference(env: Env, scope: PersonalHubSpotScope, row: ReferenceRow) {
  const source = approvedSource(env, scope, row.source_reference, row.source_revision);
  if (row.revoked_at || source.integrationId !== row.integration_id || source.connectionId !== row.broker_connection_id || source.portalId !== row.portal_id) {
    throw new PersonalHubSpotDenied("approved_connection_changed");
  }
  return source;
}

export async function adoptedHubSpotCredential(env: Env, intent: z.infer<typeof subject>, scope: PersonalHubSpotScope, write: boolean) {
  // Migration 035 is a prerequisite: missing configuration must not cause a
  // persisted adopted source to fall through to a different OAuth connection.
  const row = await referenceFor(env, intent, scope);
  if (!row) return null;
  const source = matchReference(env, scope, row);
  await confirmBroker(env, source, write);
  const current = await referenceFor(env, intent, scope);
  if (!current || JSON.stringify(current) !== JSON.stringify(row)) throw new PersonalHubSpotDenied("approved_connection_changed");
  return { portalId: source.portalId, proxy: { integrationId: source.integrationId, connectionId: source.connectionId } };
}

export function adoptedHubSpotRoutes() {
  const app = new Hono<{ Bindings: Env }>();
  app.post("/internal/personal-hubspot/adoptions/:action", async (c) => {
    const scope = { actorId: c.req.header("x-actor-id") || "", tenantId: c.req.header("x-tenant-id") || "", workspaceId: c.req.header("x-workspace-id") || "" };
    if (!scope.actorId || !scope.tenantId || !scope.workspaceId || !c.env.EDGE_DB) throw new PersonalHubSpotDenied("scope_required");
    const action = c.req.param("action");
    if (action !== "adopt" && action !== "status") return c.json({ error: "not_found" }, 404);
    const parsed = (action === "adopt" ? adoption : subject).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_adoption" }, 400);
    const intent = { id: parsed.data.id, version: parsed.data.version };
    const db = c.env.EDGE_DB;
    const owner = [intent.id, intent.version, scope.tenantId, scope.workspaceId, scope.actorId];
    if (!await db.prepare(`SELECT id FROM managed_connection_intents WHERE ${ownerWhere}`).bind(...owner).first()) {
      throw new PersonalHubSpotDenied("personal_intent_unavailable");
    }
    const row = await referenceFor(c.env, intent, scope);
    const publicSource = (source: ApprovedHubSpotSource) => ({ reference: source.reference, revision: source.revision, label: source.label, portalId: source.portalId, state: "authorized" as const });
    if (action === "status") {
      if (!row) return c.json({ adopted: null });
      const source = matchReference(c.env, scope, row);
      await adoptedHubSpotCredential(c.env, intent, scope, true);
      return c.json({ adopted: publicSource(source) });
    }
    if (!["owner", "admin"].includes((c.req.header("x-actor-roles") || "").toLowerCase())) throw new PersonalHubSpotDenied("owner_approval_required");
    const selection = adoption.parse(parsed.data);
    const source = approvedSource(c.env, scope, selection.reference, selection.revision);
    await confirmBroker(c.env, source, true);
    if (!await db.prepare(`SELECT id FROM managed_connection_intents WHERE ${ownerWhere} ${approvingMember}`).bind(...owner).first()) {
      throw new PersonalHubSpotDenied("adoption_authority_changed");
    }
    if (row) {
      if (row.source_reference !== source.reference || row.source_revision !== source.revision) return c.json({ error: "adoption_already_bound" }, 409);
      await adoptedHubSpotCredential(c.env, intent, scope, true);
      return c.json({ adopted: publicSource(source) });
    }
    const now = new Date().toISOString();
    const adoptionId = crypto.randomUUID();
    await db.batch([
      db.prepare(`INSERT INTO personal_hubspot_broker_references
        (intent_id, intent_version, adoption_id, source_reference, source_revision, integration_id, broker_connection_id, portal_id, adopted_by, adopted_at)
        SELECT id, version + 1, ?, ?, ?, ?, ?, ?, owner_actor_id, ? FROM managed_connection_intents WHERE ${ownerWhere} ${approvingMember}
        ON CONFLICT(intent_id, intent_version) DO NOTHING`)
        .bind(adoptionId, source.reference, source.revision, source.integrationId, source.connectionId, source.portalId, now, ...owner),
      db.prepare(`UPDATE managed_connection_intents SET version = version + 1, updated_at = ? WHERE ${ownerWhere} ${approvingMember}
        AND EXISTS (SELECT 1 FROM personal_hubspot_broker_references b WHERE b.intent_id = managed_connection_intents.id
          AND b.intent_version = managed_connection_intents.version + 1 AND b.adoption_id = ?)`)
        .bind(now, ...owner, adoptionId),
    ]);
    const attached = await referenceFor(c.env, { ...intent, version: intent.version + 1 }, scope);
    if (!attached || attached.adoption_id !== adoptionId || attached.source_reference !== source.reference || attached.source_revision !== source.revision) return c.json({ error: "connection_intent_changed" }, 409);
    matchReference(c.env, scope, attached);
    return c.json({ adopted: publicSource(source) }, 201);
  });
  return app;
}
