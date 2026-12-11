import {
  authorizationInProgress,
  claimConnectionAuthorization,
  confirmConnectionAuthorization,
} from "./connection-authorization-lease";
import {
  NO_OPEN_REVOCATION,
  beginRevocation,
  currentRevocation,
  effectiveState,
  finishRevocation,
  revocationEvidence,
  revocationReport,
  revocationView,
  type RevocationRecord,
  type RevocationState,
} from "./connection-revocation";
import { z } from "zod";
import { getSerializableCatalog } from "@spineworkspace/connectors/catalog";
import { SQL_PRINCIPAL_MATCH } from "@spineworkspace/types";
import type { ManagedConnectionAuthority } from "./managed-connection-intents";

export const MANAGED_PROVIDER_PATH = "/api/v1/managed-connection-intents/providers";
/** Per-user Composio connections (ADR-2026-11-15-01); same intent table and authority. */
export const COMPOSIO_PROVIDER_PATH = "/api/v1/managed-connection-intents/composio";
/** The broker plane behind a managed intent. The provider_key prefix records it. */
export type ManagedPlane = "nango" | "composio";
const providerId = z.string().regex(/^[a-z0-9_-]{1,64}$/);
const revisions = {
  nango: z.string().regex(/^nango-personal-v1:[a-f0-9]{64}$/),
  composio: z.string().regex(/^composio-personal-v1:[a-f0-9]{64}$/),
} as const;
const planePath = (plane: ManagedPlane) =>
  plane === "composio" ? COMPOSIO_PROVIDER_PATH : MANAGED_PROVIDER_PATH;
const keyId = (key: string) => key.slice(key.indexOf(":") + 1);
const states = z.enum(["authorized", "not_connected", "reauthorization_required", "unavailable"]);
const registryReply = (plane: ManagedPlane) =>
  z.object({
    providers: z
      .array(z.object({ id: providerId, configurationVersion: revisions[plane].optional() }))
      .max(200),
  });
interface Configuration {
  id: string;
  configurationVersion?: string;
}
export interface ManagedProviderRuntime {
  environment?: string;
  connector?: Pick<Fetcher, "fetch">;
  secret?: string;
}
type Intent = {
  id: string;
  provider_key: string;
  configuration_version: string;
  environment: string;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
};
const OWNER = "tenant_id = ? AND workspace_id = ? AND owner_actor_id = ?";
const CURRENT_AUTHORITY = `EXISTS (SELECT 1 FROM tenant_users m WHERE m.tenant_id = managed_connection_intents.tenant_id
  AND (m.principal_id = managed_connection_intents.owner_actor_id OR
    (m.id = managed_connection_intents.owner_actor_id AND COALESCE(m.principal_id, '') = ''))
  AND m.status = 'active' AND lower(trim(m.role)) IN ('owner','admin','member','integrator'))
  AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = managed_connection_intents.workspace_id AND w.tenant_id = managed_connection_intents.tenant_id)`;
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
const failure = (code: string, status: number) => json({ error: code }, status);
const validRuntime = (config: ManagedProviderRuntime) =>
  Boolean(
    config.secret?.trim() &&
    config.connector &&
    ["development", "preview", "production"].includes(config.environment || "")
  );
const eligibleProviders = () =>
  getSerializableCatalog().filter(
    (item) => item.authType === "oauth" && !/^hubspot(?:-marketing)?$/.test(item.id)
  );

/**
 * Composio toolkits are discovered and provisioned at the broker, so the Gateway
 * only bounds the slug; the Connector answers whether a configuration exists.
 */
const eligible = (plane: ManagedPlane, id: string) =>
  plane === "composio"
    ? /^[a-z0-9_]{1,64}$/.test(id)
    : eligibleProviders().some((item) => item.id === id);

/** Pseudonymous Composio user: stable per environment + tenant + workspace + person. */
export async function composioUserId(
  environment: string,
  actor: Pick<ManagedConnectionAuthority, "tenantId" | "workspaceId" | "actorId">
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify(["sw1", environment, actor.tenantId, actor.workspaceId, actor.actorId])
    )
  );
  return `sw1_${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 40)}`;
}

async function broker(
  config: ManagedProviderRuntime,
  action: string,
  body: unknown,
  plane: ManagedPlane = "nango"
): Promise<Response> {
  if (!validRuntime(config)) throw new Error("personal_provider_unconfigured");
  return config.connector!.fetch(
    new Request(`https://connector.internal/internal/${plane}/managed/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-iw-gateway-auth": config.secret!.trim() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
  );
}

/** Only sanitised readiness leaves the private Connector boundary. */
export async function managedProviderConfigurations(
  config: ManagedProviderRuntime,
  plane: ManagedPlane = "nango",
  only: readonly string[] = []
): Promise<Configuration[]> {
  const ids = plane === "nango" ? eligibleProviders().map((item) => item.id) : [...new Set(only)];
  if (ids.length === 0) return [];
  const response = await broker(
    config,
    "catalog",
    { providers: ids, environment: config.environment },
    plane
  );
  if (!response.ok) throw new Error("personal_provider_unavailable");
  const result = registryReply(plane).parse(await response.json()).providers;
  if (
    new Set(result.map((item) => item.id)).size !== result.length ||
    result.some((item) => !ids.includes(item.id))
  ) {
    throw new Error("invalid_provider_registry");
  }
  return result;
}

async function input<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    Number(request.headers.get("content-length") || 0) > 4096
  )
    return null;
  try {
    const body = await request.text();
    if (body.length > 4096) return null;
    const result = schema.safeParse(JSON.parse(body));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** Fresh durable membership and an owned workspace, never caller headers. */
async function authorized(db: D1Database, actor: ManagedConnectionAuthority): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS allowed FROM tenant_users
    WHERE tenant_id = ? AND ${SQL_PRINCIPAL_MATCH} AND status = 'active'
      AND lower(trim(role)) IN ('owner','admin','member','integrator')
      AND EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND tenant_id = ?)`
    )
    .bind(actor.tenantId, actor.actorId, actor.actorId, actor.workspaceId, actor.tenantId)
    .first();
  return Boolean(row);
}

function account(row: Intent, state: string, revocation: RevocationState | null = null) {
  const plane: ManagedPlane = row.provider_key.startsWith("composio:") ? "composio" : "nango";
  const id = keyId(row.provider_key);
  return {
    id: row.id,
    providerId: id,
    broker: plane,
    name:
      (plane === "nango" ? eligibleProviders().find((item) => item.id === id)?.name : null) || id,
    version: row.version,
    enabled: row.enabled === 1,
    state,
    updatedAt: row.updated_at,
    connectionScope: "personal",
    authorizationOnly: true,
    // A disabled Composio intent's removal: running, unfinished (retry it) or confirmed.
    revocation,
  };
}

export async function routeManagedProviders(
  request: Request,
  db: D1Database,
  actor: ManagedConnectionAuthority,
  config: ManagedProviderRuntime,
  plane: ManagedPlane = "nango"
): Promise<Response> {
  const url = new URL(request.url);
  const basePath = planePath(plane);
  const revision = revisions[plane];
  if (url.search || !["GET", "POST"].includes(request.method))
    return failure("invalid_request", 400);
  if (actor.actorType !== "human" || !actor.actorId || !actor.tenantId || !actor.workspaceId)
    return failure("human_workspace_required", 403);
  if (!validRuntime(config)) return failure("personal_provider_unconfigured", 503);
  const owner = [actor.tenantId, actor.workspaceId, actor.actorId];
  const environment = config.environment!;
  // Nango keys its broker record by intent id; Composio by one pseudonymous person.
  const composioUser = plane === "composio" ? await composioUserId(environment, actor) : null;
  const ownerBody = (row: Intent) => ({
    providerId: keyId(row.provider_key),
    environment,
    ...(composioUser ? { user: composioUser } : { subject: row.id }),
    version: row.version,
    configurationVersion: row.configuration_version,
  });
  const read = (id: string) =>
    db
      .prepare(
        `SELECT * FROM managed_connection_intents WHERE ${OWNER} AND environment = ? AND provider_key = ?`
      )
      .bind(...owner, environment, `${plane}:${id}`)
      .first<Intent>();
  try {
    if (!(await authorized(db, actor))) return failure("membership_required", 403);
    if (url.pathname === basePath && request.method === "GET") {
      const rows = await db
        .prepare(
          `SELECT * FROM managed_connection_intents WHERE ${OWNER} AND environment = ?
        AND provider_key LIKE ? ORDER BY created_at, id LIMIT 201`
        )
        .bind(...owner, environment, `${plane}:%`)
        .all<Intent>();
      if (rows.success !== true || !Array.isArray(rows.results))
        return failure("managed_connection_store_unavailable", 503);
      if (rows.results.length > 200) return failure("connection_list_too_large", 503);
      if (rows.results.length === 0) return json({ accounts: [] });
      const configurations = await managedProviderConfigurations(
        config,
        plane,
        rows.results.map((row) => keyId(row.provider_key))
      );
      const readAccount = async (row: Intent) => {
        const id = keyId(row.provider_key);
        if (!row.enabled) {
          const revocation = plane === "composio" ? await currentRevocation(db, row) : null;
          return account(row, "disabled", revocation ? effectiveState(revocation) : null);
        }
        const current = configurations.find((item) => item.id === id);
        if (
          !current?.configurationVersion ||
          current.configurationVersion !== row.configuration_version
        )
          return account(row, "configuration_required");
        try {
          const response = await broker(config, "status", ownerBody(row), plane);
          const data = z
            .object({ state: states, configurationVersion: revision })
            .safeParse(await response.json());
          const after = await read(id);
          if (
            !after ||
            !after.enabled ||
            after.id !== row.id ||
            after.version !== row.version ||
            after.configuration_version !== row.configuration_version
          ) {
            return account(after ?? row, after && !after.enabled ? "disabled" : "unavailable");
          }
          return account(
            row,
            response.ok &&
              data.success &&
              data.data.configurationVersion === row.configuration_version
              ? data.data.state
              : "unavailable"
          );
        } catch {
          return account(row, "unavailable");
        }
      };
      const accounts: ReturnType<typeof account>[] = [];
      for (let index = 0; index < rows.results.length; index += 4) {
        accounts.push(
          ...(await Promise.all(rows.results.slice(index, index + 4).map(readAccount)))
        );
      }
      for (const item of accounts) {
        const latest = await read(item.providerId);
        if (!latest || latest.version !== item.version || latest.enabled !== Number(item.enabled)) {
          item.state = latest && !latest.enabled ? "disabled" : "unavailable";
        }
      }
      if (!(await authorized(db, actor))) return failure("membership_required", 403);
      return json({ accounts });
    }

    const match = new RegExp(
      `^${basePath}/([a-z0-9_-]{1,64})/(authorize|status|disable|revoke)$`
    ).exec(url.pathname);
    if (!match) return failure("not_found", 404);
    const [, id, action] = match;
    if (!eligible(plane, id)) return failure("provider_not_supported", 409);
    if (request.method !== (action === "status" ? "GET" : "POST"))
      return failure("method_not_allowed", 405);
    if (action === "revoke") {
      // Spine's own authorization closes first: one D1 batch takes the revocation claim,
      // disables the intent and moves its version, so no dispatch, Connect or re-authorization
      // can run while Composio is revoking. Only then is the broker called, and its outcome is
      // recorded in the same write that releases the claim. Execution never reopens on failure.
      if (plane !== "composio") return failure("revocation_not_supported", 409);
      const body = await input(
        request,
        z.object({ version: z.number().int().positive() }).strict()
      );
      if (!body) return failure("invalid_request", 400);
      const row = await read(id);
      if (!row) return failure("connection_intent_not_found", 404);
      if (row.version !== body.version) return failure("connection_intent_changed", 409);
      const header = request.headers.get("x-correlation-id") ?? "";
      const correlationId = /^[A-Za-z0-9_.:-]{8,128}$/.test(header) ? header : crypto.randomUUID();
      const begun = await beginRevocation<Intent>(
        db,
        {
          intentId: row.id,
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          actorId: actor.actorId,
          environment,
          providerKey: `${plane}:${id}`,
          version: row.version,
        },
        CURRENT_AUTHORITY,
        correlationId
      );
      if ("refused" in begun) return failure(begun.refused, 409);
      const closed = begun.intent;
      let response: Response;
      try {
        response = await broker(config, "revoke", ownerBody(row), plane);
      } catch {
        // No answer: the Connector may still be revoking. The claim stays until its window ends,
        // Spine stays closed, and a retry after that reconciles.
        return json({ error: "revocation_pending", retryAt: begun.expiresAt }, 504);
      }
      const reply: unknown = await response.json().catch(() => null);
      const parsed = response.ok
        ? z
            .object({ configurationVersion: revision })
            .passthrough()
            .safeParse(reply)
        : null;
      const report =
        parsed?.success && parsed.data.configurationVersion === row.configuration_version
          ? revocationReport.safeParse(
              Object.fromEntries(Object.entries(parsed.data).filter(([key]) => key !== "configurationVersion"))
            )
          : null;
      const record: RevocationRecord = {
        correlationId,
        report: report?.success ? report.data : null,
        failure: !response.ok ? "broker_unavailable" : report?.success ? null : "invalid_reply",
        prior: begun.prior,
      };
      const confirmed = record.report?.state === "not_connected";
      const finished = await finishRevocation(db, begun.revocationId, confirmed ? "revoked" : "incomplete", record);
      // The claim was lost (its window ended and a newer revocation took over): report nothing.
      if (!finished) return failure("revocation_superseded", 409);
      const revocation = revocationView(finished);
      // Versioned, count-only evidence (connection-revocation-evidence v1), as the registry serves it.
      const evidence = revocationEvidence(finished, "gateway_revoke");
      if (!confirmed) return json({ error: "revocation_unconfirmed", revocation, evidence }, 502);
      return json({ state: "revoked", account: account(closed, "disabled", "revoked"), revocation, evidence });
    }
    if (action === "disable") {
      const body = await input(
        request,
        z.object({ version: z.number().int().positive() }).strict()
      );
      if (!body) return failure("invalid_request", 400);
      const existing = await read(id);
      const revocation = existing ? await currentRevocation(db, existing) : null;
      if (revocation && effectiveState(revocation) === "pending") return failure("revocation_in_progress", 409);
      // Already closed by a revocation of this version: disabling again changes nothing.
      if (existing && revocation && existing.version === body.version && !existing.enabled)
        return json({ account: account(existing, "disabled") });
      const updated = await db
        .prepare(
          `UPDATE managed_connection_intents SET enabled = 0, version = version + 1, updated_at = ?
        WHERE ${OWNER} AND environment = ? AND provider_key = ? AND version = ? AND ${CURRENT_AUTHORITY}
        AND NOT EXISTS (SELECT 1 FROM managed_connection_revocations r WHERE r.intent_id = managed_connection_intents.id AND r.state = 'pending')
        RETURNING *`
        )
        .bind(new Date().toISOString(), ...owner, environment, `${plane}:${id}`, body.version)
        .first<Intent>();
      if (!updated) return failure("connection_intent_changed", 409);
      if (!(await authorized(db, actor))) return failure("membership_required", 403);
      return json({ account: account(updated, "disabled") });
    }
    if (action === "authorize" && !(await input(request, z.object({}).strict())))
      return failure("invalid_request", 400);
    const current = (await managedProviderConfigurations(config, plane, [id])).find(
      (item) => item.id === id
    );
    if (!current?.configurationVersion) return failure("provider_configuration_required", 409);
    if (!(await authorized(db, actor))) return failure("membership_required", 403);
    let row = await read(id);
    if (action === "authorize") {
      const now = new Date().toISOString();
      // Keep a current enabled intent stable so repeated Connect cannot orphan its broker record.
      // Re-enabling or changing the provider configuration still invalidates the old version.
      row = await db
        .prepare(
          `INSERT INTO managed_connection_intents
        (id, tenant_id, workspace_id, owner_actor_id, provider_key, configuration_version, environment, enabled, version, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?
        WHERE EXISTS (SELECT 1 FROM tenant_users WHERE tenant_id = ? AND ${SQL_PRINCIPAL_MATCH}
          AND status = 'active' AND lower(trim(role)) IN ('owner','admin','member','integrator'))
          AND EXISTS (SELECT 1 FROM workspaces WHERE id = ? AND tenant_id = ?)
        ON CONFLICT(tenant_id, workspace_id, owner_actor_id, provider_key, environment) DO UPDATE SET
          configuration_version = excluded.configuration_version, enabled = 1,
          version = managed_connection_intents.version + CASE WHEN managed_connection_intents.enabled=0 OR managed_connection_intents.configuration_version!=excluded.configuration_version THEN 1 ELSE 0 END, updated_at = excluded.updated_at
          WHERE ${CURRENT_AUTHORITY} AND ${NO_OPEN_REVOCATION} RETURNING *`
        )
        .bind(
          crypto.randomUUID(),
          ...owner,
          `${plane}:${id}`,
          current.configurationVersion,
          environment,
          now,
          now,
          actor.tenantId,
          actor.actorId,
          actor.actorId,
          actor.workspaceId,
          actor.tenantId
        )
        .first<Intent>();
      if (!row) {
        // Refused without any change: a revocation is running or did not finish for this version.
        const existing = await read(id);
        const revocation = existing ? await currentRevocation(db, existing) : null;
        if (revocation)
          return failure(effectiveState(revocation) === "pending" ? "revocation_in_progress" : "revocation_incomplete", 409);
        return failure("managed_connection_store_unavailable", 503);
      }
    }
    if (!row) return json({ state: "not_connected" });
    if (!row.enabled) return json({ account: account(row, "disabled"), state: "disabled" });
    if (row.configuration_version !== current.configurationVersion)
      return failure("configuration_changed", 409);
    const authorizationOwner = {
      id: row.id,
      version: row.version,
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      actorId: actor.actorId,
    };
    const lease =
      action === "authorize" ? await claimConnectionAuthorization(db, authorizationOwner) : null;
    if (action === "authorize" && !lease) return authorizationInProgress(db, authorizationOwner);
    const response = await broker(config, action, ownerBody(row), plane);
    const afterConfiguration = (await managedProviderConfigurations(config, plane, [id])).find(
      (item) => item.id === id
    );
    const after = await read(id);
    if (!(await authorized(db, actor))) return failure("membership_required", 403);
    if (
      !after ||
      !after.enabled ||
      after.id !== row.id ||
      after.version !== row.version ||
      after.configuration_version !== row.configuration_version ||
      afterConfiguration?.configurationVersion !== row.configuration_version
    ) {
      return failure("connection_intent_changed", 409);
    }
    if (!response.ok)
      return failure(
        response.status === 409 ? "configuration_changed" : "personal_provider_unavailable",
        response.status === 409 ? 409 : 502
      );
    const data: unknown = await response.json();
    if (action === "authorize") {
      const result = z
        .object({
          ...(plane === "composio"
            ? { redirectUrl: z.string().url().startsWith("https://") }
            : { token: z.string().min(1) }),
          expiresAt: z.string(),
          configurationVersion: revision,
        })
        .safeParse(data);
      if (
        !result.success ||
        result.data.configurationVersion !== row.configuration_version ||
        !(Date.parse(result.data.expiresAt) > Date.now())
      ) {
        return failure("personal_provider_unavailable", 502);
      }
      if (
        !lease ||
        !(await confirmConnectionAuthorization(
          db,
          authorizationOwner,
          lease,
          result.data.expiresAt
        ))
      )
        return failure("connection_intent_changed", 409);
      // Nango opens its widget with a short token; Composio redirects to a Connect Link.
      const handoff = result.data as { token?: string; redirectUrl?: string; expiresAt: string };
      return json(
        plane === "composio"
          ? { redirectUrl: handoff.redirectUrl, expiresAt: handoff.expiresAt }
          : { token: handoff.token, expiresAt: handoff.expiresAt }
      );
    }
    const result = z.object({ state: states, configurationVersion: revision }).safeParse(data);
    if (!result.success || result.data.configurationVersion !== row.configuration_version)
      return failure("personal_provider_unavailable", 502);
    return json({ state: result.data.state, account: account(row, result.data.state) });
  } catch {
    return failure("personal_provider_unavailable", 503);
  }
}
