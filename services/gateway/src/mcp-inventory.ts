import { currentMcpAuthority } from "./mcp-authority";
import { parseMcpInventorySnapshot, readMcpCommand } from "@spineworkspace/contracts";
import type { DeveloperAuthority } from "./developer-console";
import { approvedWebhookOrigins } from "./developer-delivery";
import {
  parseDiscoveredTools,
  parseDiscoveredResources,
  parseDiscoveredPrompts,
  inventorySnapshotHash,
  MCP_PROTOCOL_VERSION,
  type InventoryRow,
  type McpDiscoveryEnv,
  type McpDiscoveryScope,
} from "./mcp-discovery";
import {
  projectMcpInventoryProvisioning,
  projectMcpProvisioningReadModel,
  type McpInstanceMetadata,
} from "./mcp-inventory-provisioning";
export interface McpDiscoveryBinding {
  dispatch(
    scope: McpDiscoveryScope,
    serverId: string
  ): Promise<{ available: boolean; attempted: number }>;
}
export interface McpInventoryDeps extends McpDiscoveryEnv {
  discovery?: McpDiscoveryBinding;
  defer?(task: Promise<unknown>): void;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store", vary: "Cookie, Authorization" },
  });
const configured = (deps: McpInventoryDeps) =>
  Boolean(deps.discovery && approvedWebhookOrigins(deps.MCP_DISCOVERY_ALLOWED_ORIGINS).length);
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
export async function handleMcpInventory(
  request: Request,
  scope: DeveloperAuthority,
  deps: McpInventoryDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);
  if (
    !["owner", "admin", "member", "integrator", "viewer"].includes(
      scope.membershipRole.toLowerCase()
    )
  )
    return reply({ error: "mcp_access_denied" }, 403);
  if (!deps.DB) return reply({ error: "mcp_store_unavailable" }, 503);
  const url = new URL(request.url),
    base = "/api/v1/mcp-inventory";
  if (url.search) return reply({ error: "invalid_mcp_request" }, 400);
  try {
    const permitted = await deps.DB.prepare(
      `SELECT 1 WHERE ${currentMcpAuthority("?1", "?2", "?3", request.method !== "GET")}`
    )
      .bind(scope.tenantId, scope.workspaceId, scope.actorId)
      .first();
    if (!permitted) return reply({ error: "mcp_access_denied" }, 403);
    if (url.pathname === base && request.method === "GET") {
      const rows = await deps.DB.prepare(
        `SELECT i.*,s.name,s.server_url,s.status AS registry_status,s.registry_resource_id,s.owner_scope,s.owner_target_id,s.transport,s.configuration_ref,s.credential_reference,s.authorization_state,s.instance_version,s.audit_reference,s.created_by
        FROM workspace_mcp_inventory i JOIN tenant_mcp_servers s ON i.server_id=s.id AND i.tenant_id=s.tenant_id
        WHERE i.tenant_id=?1 AND i.workspace_id=?2 AND ${currentMcpAuthority("?1", "?2", "?3", false)} ORDER BY i.updated_at DESC LIMIT 101`
      )
        .bind(scope.tenantId, scope.workspaceId, scope.actorId)
        .all<InventoryRow & McpInstanceMetadata & { registry_status: string }>();
      if (rows.success !== true || !Array.isArray(rows.results) || rows.results.length > 100)
        throw new Error("mcp_store_unavailable");
      const data = parseMcpInventorySnapshot({
        version: "mcp-inventory.v1",
        scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
        discoveryConfigured: configured(deps),
        execution: "dynamic_endpoint_adapter_unavailable",
        items: await Promise.all(
          rows.results.map(async (row) => {
            const endpoint = new URL(row.server_url);
            if (
              endpoint.protocol !== "https:" ||
              endpoint.username ||
              endpoint.password ||
              endpoint.search ||
              endpoint.hash
            )
              throw new Error("invalid_registry_endpoint");
            if (row.tools_json && row.tools_json.length > 131072)
              throw new Error("invalid_snapshot_evidence");
            const tools = row.tools_json ? parseDiscoveredTools(JSON.parse(row.tools_json)) : [];
            const resources = row.resources_json
              ? parseDiscoveredResources(JSON.parse(row.resources_json))
              : [];
            const prompts = row.prompts_json
              ? parseDiscoveredPrompts(JSON.parse(row.prompts_json))
              : [];
            if (row.snapshot_hash) {
              if (
                !row.tools_json ||
                !row.discovered_url ||
                row.protocol_version !== MCP_PROTOCOL_VERSION ||
                (await inventorySnapshotHash(
                  row.discovered_url,
                  tools,
                  row.resources_json === null && row.prompts_json === null ? undefined : resources,
                  row.resources_json === null && row.prompts_json === null ? undefined : prompts
                )) !== row.snapshot_hash
              )
                throw new Error("invalid_snapshot_evidence");
            } else if (row.tools_json || ["discovered", "active"].includes(row.state))
              throw new Error("invalid_snapshot_evidence");
            if (row.state === "active" && row.reviewed_hash !== row.snapshot_hash)
              throw new Error("invalid_review_evidence");
            const stale = Boolean(row.snapshot_hash && row.discovered_url !== endpoint.href);
            return {
              serverId: row.server_id,
              name: row.name,
              url: endpoint.href,
              revision: row.revision,
              state: row.registry_status === "revoked" ? "revoked" : stale ? "stale" : row.state,
              attempt: row.attempt,
              snapshotHash: row.snapshot_hash,
              reviewedHash: stale ? null : row.reviewed_hash,
              tools,
              resources,
              prompts,
              lastError: stale ? "mcp_endpoint_changed_rediscovery_required" : row.last_error,
              updatedAt: row.updated_at,
            };
          })
        ),
      });
      if (!data) throw new Error("mcp_store_unavailable");
      const withProvisioning = parseMcpInventorySnapshot({
        ...data,
        items: await Promise.all(
          data.items.map(async (item) => {
            const metadata = rows.results.find((row) => row.server_id === item.serverId);
            if (!metadata) throw new Error("mcp_store_unavailable");
            return {
              ...item,
              provisioning: await projectMcpProvisioningReadModel(
                item,
                {
                  tenantId: scope.tenantId!,
                  workspaceId: scope.workspaceId!,
                  actorId: scope.actorId!,
                },
                metadata
              ),
            };
          })
        ),
      });
      if (!withProvisioning) throw new Error("mcp_store_unavailable");
      const projected = parseMcpInventorySnapshot({
        ...withProvisioning,
        provisioningBindings: withProvisioning.items.map((item) =>
          projectMcpInventoryProvisioning(item, {
            tenantId: scope.tenantId!,
            workspaceId: scope.workspaceId!,
            actorId: scope.actorId!,
          })
        ),
      });
      if (!projected) throw new Error("mcp_store_unavailable");
      return reply(projected);
    }
    if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase()))
      return reply({ error: "mcp_admin_required" }, 403);
    const match =
      /^\/api\/v1\/mcp-inventory\/([a-zA-Z0-9_-]{1,128})\/(discover|activate|pause|revoke)$/.exec(
        url.pathname
      );
    if (!match || request.method !== "POST") return reply({ error: "mcp_route_not_found" }, 404);
    const body = await readMcpCommand(request);
    if (
      !object(body) ||
      !Number.isSafeInteger(body.revision) ||
      Number(body.revision) < 0 ||
      (body.snapshotHash !== undefined && typeof body.snapshotHash !== "string") ||
      Object.keys(body).some((key) => !["revision", "snapshotHash"].includes(key))
    )
      return reply({ error: "invalid_mcp_request" }, 400);
    const server = await deps.DB.prepare(
      "SELECT id FROM tenant_mcp_servers WHERE tenant_id=? AND id=? AND status<>'revoked'"
    )
      .bind(scope.tenantId, match[1])
      .first();
    if (!server) return reply({ error: "mcp_server_not_found" }, 404);
    const now = new Date().toISOString();
    let changed: D1Result;
    if (match[2] === "discover") {
      if (!configured(deps)) return reply({ error: "mcp_discovery_runtime_unavailable" }, 503);
      changed = await deps.DB.prepare(
        `INSERT INTO workspace_mcp_inventory(tenant_id,workspace_id,server_id,revision,state,requested_by,next_attempt_at,created_at,updated_at)
        SELECT ?1,?2,?3,1,'queued',?4,?5,?5,?5 WHERE ?6=0 AND ${currentMcpAuthority("?1", "?2", "?4")} AND EXISTS(SELECT 1 FROM tenant_mcp_servers WHERE tenant_id=?1 AND id=?3 AND status<>'revoked')
        ON CONFLICT(tenant_id,workspace_id,server_id) DO NOTHING`
      )
        .bind(scope.tenantId, scope.workspaceId, match[1], scope.actorId, now, body.revision)
        .run();
      if (changed.success !== true) throw new Error("mcp_store_unavailable");
      if (changed.meta.changes === 0 && Number(body.revision) > 0)
        changed = await deps.DB.prepare(
          `UPDATE workspace_mcp_inventory SET revision=revision+1,state='queued',requested_by=?1,attempt=0,claim_id=NULL,lease_until=NULL,next_attempt_at=?2,snapshot_hash=NULL,tools_json=NULL,resources_json=NULL,prompts_json=NULL,discovered_url=NULL,reviewed_hash=NULL,reviewed_by=NULL,reviewed_at=NULL,last_error=NULL,updated_at=?3 WHERE tenant_id=?4 AND workspace_id=?5 AND server_id=?6 AND revision=?7 AND state IN ('discovered','active','paused','failed') AND ${currentMcpAuthority("?4", "?5", "?1")} AND EXISTS(SELECT 1 FROM tenant_mcp_servers WHERE tenant_id=?4 AND id=?6 AND status<>'revoked')`
        )
          .bind(scope.actorId, now, now, scope.tenantId, scope.workspaceId, match[1], body.revision)
          .run();
    } else {
      if (
        match[2] === "activate" &&
        (typeof body.snapshotHash !== "string" || !/^[a-f0-9]{64}$/.test(body.snapshotHash))
      )
        return reply({ error: "mcp_snapshot_required" }, 400);
      let reviewedTools: string | null = null,
        reviewedResources: string | null = null,
        reviewedPrompts: string | null = null,
        reviewedUrl: string | null = null;
      if (match[2] === "activate") {
        const candidate = await deps.DB.prepare(
          "SELECT tools_json,resources_json,prompts_json,discovered_url,protocol_version,snapshot_hash FROM workspace_mcp_inventory WHERE tenant_id=? AND workspace_id=? AND server_id=? AND revision=?"
        )
          .bind(scope.tenantId, scope.workspaceId, match[1], body.revision)
          .first<
            Pick<
              InventoryRow,
              | "tools_json"
              | "resources_json"
              | "prompts_json"
              | "discovered_url"
              | "protocol_version"
              | "snapshot_hash"
            >
          >();
        if (
          !candidate?.tools_json ||
          candidate.tools_json.length > 131072 ||
          !candidate.discovered_url ||
          candidate.protocol_version !== MCP_PROTOCOL_VERSION ||
          candidate.snapshot_hash !== body.snapshotHash
        )
          return reply({ error: "mcp_inventory_changed" }, 409);
        if (
          (await inventorySnapshotHash(
            candidate.discovered_url,
            parseDiscoveredTools(JSON.parse(candidate.tools_json)),
            candidate.resources_json === null && candidate.prompts_json === null
              ? undefined
              : candidate.resources_json
                ? parseDiscoveredResources(JSON.parse(candidate.resources_json))
                : [],
            candidate.resources_json === null && candidate.prompts_json === null
              ? undefined
              : candidate.prompts_json
                ? parseDiscoveredPrompts(JSON.parse(candidate.prompts_json))
                : []
          )) !== body.snapshotHash
        )
          return reply({ error: "mcp_inventory_changed" }, 409);
        reviewedTools = candidate.tools_json;
        reviewedResources = candidate.resources_json;
        reviewedPrompts = candidate.prompts_json;
        reviewedUrl = candidate.discovered_url;
      }
      const state =
        match[2] === "activate" ? "active" : match[2] === "pause" ? "paused" : "revoked";
      changed = await deps.DB.prepare(
        `UPDATE workspace_mcp_inventory SET state=?1,revision=revision+1,claim_id=NULL,lease_until=NULL,reviewed_hash=CASE WHEN ?1='active' THEN snapshot_hash ELSE reviewed_hash END,reviewed_by=CASE WHEN ?1='active' THEN ?2 ELSE reviewed_by END,reviewed_at=CASE WHEN ?1='active' THEN ?3 ELSE reviewed_at END,updated_at=?3
        WHERE tenant_id=?4 AND workspace_id=?5 AND server_id=?6 AND revision=?7 AND state<>'revoked'
        AND (?1<>'active' OR state IN ('discovered','paused') AND snapshot_hash=?8 AND tools_json=?9 AND discovered_url=?10 AND COALESCE(resources_json,'[]')=COALESCE(?11,'[]') AND COALESCE(prompts_json,'[]')=COALESCE(?12,'[]'))
        AND ${currentMcpAuthority("?4", "?5", "?2")} AND EXISTS(SELECT 1 FROM tenant_mcp_servers WHERE tenant_id=?4 AND id=?6 AND status<>'revoked' AND (?1<>'active' OR server_url=workspace_mcp_inventory.discovered_url))`
      )
        .bind(
          state,
          scope.actorId,
          now,
          scope.tenantId,
          scope.workspaceId,
          match[1],
          body.revision,
          body.snapshotHash ?? null,
          reviewedTools,
          reviewedUrl,
          reviewedResources,
          reviewedPrompts
        )
        .run();
    }
    if (changed.success !== true) throw new Error("mcp_store_unavailable");
    if (changed.meta.changes !== 1) return reply({ error: "mcp_inventory_changed" }, 409);
    if (match[2] === "discover") {
      const task = deps
        .discovery!.dispatch({ tenantId: scope.tenantId, workspaceId: scope.workspaceId }, match[1])
        .catch(() => ({ available: false, attempted: 0 }));
      if (deps.defer) deps.defer(task);
      else await task;
    }
    return reply(
      {
        scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
        readbackRequired: true,
      },
      202
    );
  } catch (error) {
    return reply(
      { error: error instanceof SyntaxError ? "invalid_mcp_request" : "mcp_store_unavailable" },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
