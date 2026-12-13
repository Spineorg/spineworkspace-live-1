import type { Env } from "./index";
interface Connection {
  id: string;
  provider: string;
  connector_id: string;
  connection_type: string;
  status: string;
  authorization_status: string;
  granted_scopes: string;
  created_at: string;
  updated_at: string;
  workspace_id: string;
}
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const active = (status: string) =>
  ["active", "healthy", "connected", "authorized"].includes(status);

/** Called only after Gateway verifies membership and resolves workspace authority. */
export async function routeInitialData(
  request: Request,
  env: Pick<Env, "DB" | "CONNECTOR_SYNC">,
  actor: { tenantId: string; workspaceId: string; userId: string },
  view: "onboarding" | "inspect" = "onboarding"
): Promise<Response> {
  if (view === "inspect" ? request.method !== "GET" : !["GET", "POST"].includes(request.method)) return json({ error: "method_not_allowed" }, 405);
  if (!actor.tenantId || !actor.workspaceId || !actor.userId)
    return json({ error: "membership_required" }, 403);
  if (!env.DB) return json({ error: "connection_store_unavailable" }, 503);
  if (request.method === "POST") {
    const body = await request.text();
    if (body.trim() && body.trim() !== "{}")
      return json({ error: "initial_data_fields_not_allowed" }, 400);
  }
  try {
    const result = await env.DB.prepare(
      `SELECT id, provider, connector_id, connection_type, status,
      authorization_status, granted_scopes, created_at, updated_at, workspace_id FROM tenant_connections WHERE tenant_id = ?`
    )
      .bind(actor.tenantId)
      .all<Connection>();
    const connections = result.results || [];
    const providerResults = await Promise.all(
      connections.map(async (connection) => {
        const providers: Array<Record<string, unknown>> = [];
        if (
          connection.workspace_id !== actor.workspaceId &&
          !(
            view === "onboarding" &&
            connection.workspace_id === actor.tenantId &&
            /^(managed:|host:)/.test(connection.connector_id)
          )
        )
          return providers;
        const base = { provider: connection.provider, connectionId: connection.id };
        if (connection.authorization_status !== "active" || !active(connection.status)) {
          providers.push({ ...base, state: "authorization_required" });
          return providers;
        }
        const hostOwned =
          /^(managed:|host:)/.test(connection.id) ||
          /^(managed:|host:)/.test(connection.connector_id);
        if (hostOwned) {
          providers.push({ ...base, state: "awaiting_host_data" });
          return providers;
        }
        // The current Loader resolves one OAuth account per tenant/provider.
        if (
          connection.id !== `nango:${connection.provider}:${actor.tenantId}` ||
          connection.connection_type !== "oauth2" ||
          connections.filter(
            (c) =>
              c.provider === connection.provider &&
              active(c.status) &&
              c.authorization_status === "active"
          ).length !== 1
        ) {
          providers.push({ ...base, state: "adapter_required" });
          return providers;
        }
        if (!env.CONNECTOR_SYNC) {
          providers.push({ ...base, state: "unavailable" });
          return providers;
        }
        const path =
          request.method === "POST"
            ? `/api/sync/${encodeURIComponent(actor.tenantId)}`
            : `/api/status/${encodeURIComponent(actor.tenantId)}/${encodeURIComponent(connection.provider)}`;
        const revisionBytes = request.method === "POST" ? await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            JSON.stringify([
              actor.workspaceId,
              connection.id,
              connection.created_at,
              connection.updated_at,
              connection.granted_scopes,
            ])
          )
        ) : null;
        const revision = revisionBytes && Array.from(new Uint8Array(revisionBytes), (byte) =>
          byte.toString(16).padStart(2, "0")
        ).join("");
        // Each provider is independent. A failed status read must not hide the
        // remaining authorized connections or prevent their initial admission.
        try {
          const response = await env.CONNECTOR_SYNC.fetch(
            new Request(`https://connector-sync.internal${path}`, {
              method: request.method,
              signal: AbortSignal.timeout(8000),
              headers: { "content-type": "application/json", "x-tenant-id": actor.tenantId },
              ...(request.method === "POST"
                ? {
                    body: JSON.stringify({
                      provider: connection.provider,
                      phase: "creamy",
                      limit: 100,
                      initialAdmissionKey: revision,
                      connectionId: connection.id,
                      workspaceId: actor.workspaceId,
                    }),
                  }
                : {}),
            })
          );
          const payload: unknown = await response.json();
          if (!payload || typeof payload !== "object" || Array.isArray(payload))
            throw new Error("invalid_sync_status");
          const status = payload as Record<string, unknown>;
          if (
            response.ok &&
            request.method === "GET" &&
            !["healthy", "syncing", "error", "not_configured", "needs_reauth"].includes(
              String(status.status)
            )
          )
            throw new Error("invalid_sync_status");
          if (view === "inspect" && response.ok) {
            const absent = status.status === "not_configured" &&
              status.connectionId === undefined && status.workspaceId === undefined;
            const bindingUpdatedAt = Date.parse(connection.updated_at);
            const currentObservation = (value: unknown) =>
              typeof value === "string" && Date.parse(value) >= bindingUpdatedAt ? value : undefined;
            if (status.provider !== connection.provider ||
                (!absent && (status.connectionId !== connection.id ||
                  status.workspaceId !== actor.workspaceId || !currentObservation(status.lastSyncStarted)))) {
              return [{ ...base, state: "status_unverified" }];
            }
            if (absent) return [{ ...base, state: "not_configured" }];
            return [{
              ...base,
              state: status.status,
              phase: status.phase === "creamy" || status.phase === "full" || status.phase === "delta" ? status.phase : undefined,
              lastCreamyAt: currentObservation(status.last_creamy_at),
              lastFullSyncAt: currentObservation(status.last_full_sync_at),
              coverage: status.syncCoverage === "bounded" ? "bounded" : undefined,
            }];
          }
          providers.push({
            ...base,
            state: response.ok
              ? request.method === "POST"
                ? "started"
                : String(status.status || "pending")
              : "unavailable",
            jobId: typeof status.jobId === "string" ? status.jobId : undefined,
            phase: status.phase,
            lastCreamyAt: status.last_creamy_at,
            lastFullSyncAt: status.last_full_sync_at,
            coverage: status.syncCoverage,
            error: response.ok ? status.error : "sync_unavailable",
          });
        } catch {
          providers.push({ ...base, state: "unavailable", error: "sync_unavailable" });
        }
        return providers;
      })
    );
    return json({ providers: providerResults.flat() });
  } catch {
    return json({ error: "initial_data_unavailable" }, 503);
  }
}
