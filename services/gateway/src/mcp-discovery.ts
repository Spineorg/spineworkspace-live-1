import { currentMcpAuthority } from "./mcp-authority";
import type {
  McpDiscoveredPrompt,
  McpDiscoveredResource,
  McpDiscoveredTool,
} from "@spineworkspace/contracts";
import { approvedWebhookUrl, sha256 } from "./developer-delivery";

export interface McpDiscoveryEnv {
  DB?: D1Database;
  MCP_DISCOVERY_ALLOWED_ORIGINS?: string;
}
export interface McpDiscoveryScope {
  tenantId: string;
  workspaceId: string;
}
export interface InventoryRow {
  tenant_id: string;
  workspace_id: string;
  server_id: string;
  revision: number;
  state: string;
  requested_by: string;
  attempt: number;
  claim_id: string | null;
  lease_until: string | null;
  snapshot_hash: string | null;
  tools_json: string | null;
  resources_json: string | null;
  prompts_json: string | null;
  reviewed_hash: string | null;
  reviewed_by: string | null;
  last_error: string | null;
  updated_at: string;
  server_url: string;
  name: string;
  discovered_url: string | null;
  protocol_version: string | null;
}
export const MCP_PROTOCOL_VERSION = "2025-11-25";
const MAX_BODY = 131072,
  MAX_TOOLS = 100,
  MAX_PAGES = 5,
  LEASE_MS = 60_000;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
class DiscoveryError extends Error {}
function invalid(code: string): never {
  throw new DiscoveryError(code);
}
function boundedSchema(value: unknown, depth = 0, budget = { remaining: 1000 }): boolean {
  if (depth > 8 || --budget.remaining < 0) return false;
  if (value === null || typeof value === "boolean" || typeof value === "number") return true;
  if (typeof value === "string") return value.length <= 4000;
  if (Array.isArray(value))
    return value.length <= 100 && value.every((item) => boundedSchema(item, depth + 1, budget));
  return (
    object(value) &&
    Object.keys(value).length <= 100 &&
    Object.entries(value).every(
      ([key, item]) =>
        key.length <= 128 &&
        !["__proto__", "prototype", "constructor"].includes(key) &&
        boundedSchema(item, depth + 1, budget)
    )
  );
}
/** Remote schemas are descriptive data only; never compile or execute them here. */
export function parseDiscoveredTools(value: unknown): McpDiscoveredTool[] {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) invalid("invalid_tool_inventory");
  return value.map((item) => {
    if (
      !object(item) ||
      typeof item.name !== "string" ||
      !/^[a-zA-Z0-9_.-]{1,128}$/.test(item.name) ||
      (item.description !== undefined &&
        (typeof item.description !== "string" || item.description.length > 2000)) ||
      !object(item.inputSchema) ||
      item.inputSchema.type !== "object" ||
      !boundedSchema(item.inputSchema)
    )
      invalid("invalid_tool_schema");
    return {
      name: item.name,
      description: typeof item.description === "string" ? item.description : "",
      inputSchema: item.inputSchema,
    };
  });
}
export function parseDiscoveredResources(value: unknown): McpDiscoveredResource[] {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) invalid("invalid_resource_inventory");
  return value.map((item) => {
    if (
      !object(item) ||
      typeof item.uri !== "string" ||
      item.uri.length < 1 ||
      item.uri.length > 2048 ||
      /[\u0000-\u001f\u007f]/.test(item.uri) ||
      (item.name !== undefined && (typeof item.name !== "string" || item.name.length > 240)) ||
      (item.description !== undefined &&
        (typeof item.description !== "string" || item.description.length > 2000)) ||
      (item.mimeType !== undefined &&
        (typeof item.mimeType !== "string" || item.mimeType.length > 240))
    )
      invalid("invalid_resource_schema");
    return {
      uri: item.uri,
      name: typeof item.name === "string" ? item.name : "",
      description: typeof item.description === "string" ? item.description : "",
      mimeType: typeof item.mimeType === "string" ? item.mimeType : null,
    };
  });
}
export function parseDiscoveredPrompts(value: unknown): McpDiscoveredPrompt[] {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) invalid("invalid_prompt_inventory");
  return value.map((item) => {
    if (
      !object(item) ||
      typeof item.name !== "string" ||
      !/^[a-zA-Z0-9_.-]{1,128}$/.test(item.name) ||
      (item.description !== undefined &&
        (typeof item.description !== "string" || item.description.length > 2000)) ||
      (item.arguments !== undefined && !Array.isArray(item.arguments))
    )
      invalid("invalid_prompt_schema");
    const args = item.arguments ?? [];
    if (args.length > 100) invalid("invalid_prompt_schema");
    return {
      name: item.name,
      description: typeof item.description === "string" ? item.description : "",
      arguments: args.map((argument) => {
        if (
          !object(argument) ||
          typeof argument.name !== "string" ||
          !/^[a-zA-Z0-9_.-]{1,128}$/.test(argument.name) ||
          (argument.description !== undefined &&
            (typeof argument.description !== "string" || argument.description.length > 2000)) ||
          (argument.required !== undefined && typeof argument.required !== "boolean")
        )
          invalid("invalid_prompt_schema");
        return {
          name: argument.name,
          description: typeof argument.description === "string" ? argument.description : "",
          required: argument.required === true,
        };
      }),
    };
  });
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export const mcpSchemaHash = (value: Record<string, unknown>) => sha256(canonical(value));
export const inventorySnapshotHash = (
  url: string,
  tools: McpDiscoveredTool[],
  resources?: McpDiscoveredResource[],
  prompts?: McpDiscoveredPrompt[]
) =>
  sha256(
    canonical(
      resources === undefined && prompts === undefined
        ? { url, protocolVersion: MCP_PROTOCOL_VERSION, tools }
        : {
            url,
            protocolVersion: MCP_PROTOCOL_VERSION,
            tools,
            resources: resources ?? [],
            prompts: prompts ?? [],
          }
    )
  );
async function boundedBody(response: Response): Promise<unknown> {
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    invalid("unsupported_mcp_transport");
  const reader = response.body?.getReader();
  if (!reader) invalid("invalid_mcp_response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BODY) invalid("mcp_response_too_large");
      chunks.push(chunk.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    invalid("invalid_mcp_response");
  }
}
async function discover(
  url: string,
  send: (request: Request) => Promise<Response>,
  assertCurrent: () => Promise<boolean>
) {
  let session: string | null = null,
    seq = 0;
  async function rpc(
    method:
      | "initialize"
      | "notifications/initialized"
      | "tools/list"
      | "resources/list"
      | "prompts/list",
    params: Record<string, unknown> = {}
  ) {
    if (!(await assertCurrent())) invalid("discovery_claim_changed");
    const notification = method === "notifications/initialized",
      id = ++seq;
    const headers = new Headers({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });
    if (method !== "initialize") headers.set("MCP-Protocol-Version", MCP_PROTOCOL_VERSION);
    if (session) headers.set("Mcp-Session-Id", session);
    const response = await send(
      new Request(url, {
        method: "POST",
        redirect: "manual",
        headers,
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ jsonrpc: "2.0", ...(notification ? {} : { id }), method, params }),
      })
    );
    if (!response.ok)
      invalid(
        response.status === 401 || response.status === 403
          ? "mcp_authorization_required"
          : "mcp_discovery_rejected"
      );
    if (notification) {
      await response.body?.cancel();
      if (response.status !== 202 && response.status !== 204)
        invalid("invalid_mcp_notification_ack");
      return {};
    }
    const value = await boundedBody(response);
    if (
      !object(value) ||
      value.jsonrpc !== "2.0" ||
      value.id !== id ||
      !object(value.result) ||
      "error" in value
    )
      invalid("invalid_mcp_response");
    if (method === "initialize") {
      const offered = response.headers.get("Mcp-Session-Id");
      if (offered && !/^[\x21-\x7e]{1,256}$/.test(offered)) invalid("invalid_mcp_session");
      session = offered;
    }
    return value.result;
  }
  const initialized = await rpc("initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "spine-inventory-discovery", version: "1" },
  });
  if (initialized.protocolVersion !== MCP_PROTOCOL_VERSION) invalid("mcp_protocol_mismatch");
  if (!object(initialized.capabilities) || !object(initialized.capabilities.tools))
    invalid("mcp_tools_not_supported");
  await rpc("notifications/initialized");
  async function pages<T>(
    method: "tools/list" | "resources/list" | "prompts/list",
    key: "tools" | "resources" | "prompts",
    parse: (value: unknown) => T[],
    identity: (value: T) => string
  ): Promise<T[]> {
    const values: T[] = [],
      identities = new Set<string>(),
      cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await rpc(method, cursor ? { cursor } : {});
      for (const value of parse(result[key])) {
        const id = identity(value);
        if (identities.has(id) || values.length === MAX_TOOLS)
          invalid(`duplicate_or_excess_${key}`);
        identities.add(id);
        values.push(value);
      }
      if (result.nextCursor === undefined)
        return values.sort((a, b) => identity(a).localeCompare(identity(b)));
      if (
        typeof result.nextCursor !== "string" ||
        !result.nextCursor ||
        result.nextCursor.length > 1024 ||
        cursors.has(result.nextCursor)
      )
        invalid("invalid_mcp_cursor");
      cursor = result.nextCursor;
      cursors.add(cursor);
    }
    invalid("mcp_pagination_limit");
  }
  const tools = await pages("tools/list", "tools", parseDiscoveredTools, (value) => value.name);
  const resources = object(initialized.capabilities.resources)
    ? await pages("resources/list", "resources", parseDiscoveredResources, (value) => value.uri)
    : [];
  const prompts = object(initialized.capabilities.prompts)
    ? await pages("prompts/list", "prompts", parseDiscoveredPrompts, (value) => value.name)
    : [];
  const serialized = canonical({ tools, resources, prompts });
  if (new TextEncoder().encode(serialized).byteLength > MAX_BODY) invalid("mcp_response_too_large");
  return {
    tools,
    resources,
    prompts,
    hash: await inventorySnapshotHash(url, tools, resources, prompts),
  };
}
/** Private Worker only: no caller-controlled network binding or credentials. */
export async function drainMcpDiscovery(
  env: McpDiscoveryEnv,
  send: (request: Request) => Promise<Response>,
  scope?: McpDiscoveryScope,
  serverId?: string,
  now = () => Date.now()
) {
  if (!env.DB) return { available: false, attempted: 0 };
  const db = env.DB,
    at = () => new Date(now()).toISOString();
  const retired = await db
    .prepare(
      `UPDATE workspace_mcp_inventory SET state='failed',last_error='mcp_authority_revoked',claim_id=NULL,lease_until=NULL,updated_at=?1
    WHERE (tenant_id,workspace_id,server_id) IN (SELECT i.tenant_id,i.workspace_id,i.server_id FROM workspace_mcp_inventory i
    WHERE i.state IN ('queued','discovering') AND (?2 IS NULL OR i.tenant_id=?2 AND i.workspace_id=?3) AND (?4 IS NULL OR i.server_id=?4)
    AND (NOT ${currentMcpAuthority("i.tenant_id", "i.workspace_id", "i.requested_by")} OR NOT EXISTS(SELECT 1 FROM tenant_mcp_servers s WHERE s.tenant_id=i.tenant_id AND s.id=i.server_id AND s.status<>'revoked')) LIMIT 100)`
    )
    .bind(at(), scope?.tenantId ?? null, scope?.workspaceId ?? null, serverId ?? null)
    .run();
  if (retired.success !== true) throw new Error("mcp_store_unavailable");
  const rows = await db
    .prepare(
      `SELECT i.*,s.server_url,s.name FROM workspace_mcp_inventory i JOIN tenant_mcp_servers s ON s.id=i.server_id AND s.tenant_id=i.tenant_id
    WHERE (i.state='queued' AND i.next_attempt_at<=?1 OR i.state='discovering' AND i.lease_until<=?1)
    AND s.status<>'revoked' AND ${currentMcpAuthority("i.tenant_id", "i.workspace_id", "i.requested_by")} AND (?2 IS NULL OR i.tenant_id=?2 AND i.workspace_id=?3) AND (?4 IS NULL OR i.server_id=?4) ORDER BY i.updated_at LIMIT 5`
    )
    .bind(at(), scope?.tenantId ?? null, scope?.workspaceId ?? null, serverId ?? null)
    .all<InventoryRow>();
  if (rows.success !== true || !Array.isArray(rows.results))
    throw new Error("mcp_store_unavailable");
  let attempted = 0;
  for (const row of rows.results) {
    const claim = crypto.randomUUID(),
      lease = new Date(now() + LEASE_MS).toISOString();
    const claimed = await db
      .prepare(
        `UPDATE workspace_mcp_inventory SET state='discovering',attempt=attempt+1,claim_id=?1,lease_until=?2,updated_at=?3
      WHERE tenant_id=?4 AND workspace_id=?5 AND server_id=?6 AND revision=?7 AND attempt=?8
      AND (state='queued' AND next_attempt_at<=?3 OR state='discovering' AND lease_until<=?3)
      AND ${currentMcpAuthority("workspace_mcp_inventory.tenant_id", "workspace_mcp_inventory.workspace_id", "workspace_mcp_inventory.requested_by")}
      AND EXISTS(SELECT 1 FROM tenant_mcp_servers WHERE tenant_id=?4 AND id=?6 AND status<>'revoked' AND server_url=?9)`
      )
      .bind(
        claim,
        lease,
        at(),
        row.tenant_id,
        row.workspace_id,
        row.server_id,
        row.revision,
        row.attempt,
        row.server_url
      )
      .run();
    if (claimed.success !== true) throw new Error("mcp_store_unavailable");
    if (claimed.meta.changes !== 1) continue;
    attempted++;
    async function current() {
      return Boolean(
        await db
          .prepare(
            `SELECT 1 FROM workspace_mcp_inventory i JOIN tenant_mcp_servers s ON s.tenant_id=i.tenant_id AND s.id=i.server_id WHERE i.tenant_id=? AND i.workspace_id=? AND i.server_id=? AND i.revision=? AND i.claim_id=? AND i.state='discovering' AND i.lease_until>? AND s.status<>'revoked' AND s.server_url=? AND ${currentMcpAuthority("i.tenant_id", "i.workspace_id", "i.requested_by")}`
          )
          .bind(
            row.tenant_id,
            row.workspace_id,
            row.server_id,
            row.revision,
            claim,
            at(),
            row.server_url
          )
          .first()
      );
    }
    try {
      if (row.attempt >= 3) invalid("mcp_retry_limit");
      const url = approvedWebhookUrl(row.server_url, env.MCP_DISCOVERY_ALLOWED_ORIGINS);
      if (!url) invalid("mcp_destination_not_approved");
      const result = await discover(url, send, current);
      const written = await db
        .prepare(
          `UPDATE workspace_mcp_inventory SET state='discovered',snapshot_hash=?1,tools_json=?2,resources_json=?11,prompts_json=?12,protocol_version=?3,discovered_url=?10,last_error=NULL,claim_id=NULL,lease_until=NULL,updated_at=?4
        WHERE tenant_id=?5 AND workspace_id=?6 AND server_id=?7 AND revision=?8 AND claim_id=?9 AND state='discovering' AND lease_until>?4
        AND ${currentMcpAuthority("workspace_mcp_inventory.tenant_id", "workspace_mcp_inventory.workspace_id", "workspace_mcp_inventory.requested_by")}
        AND EXISTS(SELECT 1 FROM tenant_mcp_servers WHERE tenant_id=?5 AND id=?7 AND status<>'revoked' AND server_url=?10)`
        )
        .bind(
          result.hash,
          JSON.stringify(result.tools),
          MCP_PROTOCOL_VERSION,
          at(),
          row.tenant_id,
          row.workspace_id,
          row.server_id,
          row.revision,
          claim,
          row.server_url,
          JSON.stringify(result.resources),
          JSON.stringify(result.prompts)
        )
        .run();
      if (written.success !== true) throw new Error("mcp_store_unavailable");
    } catch (error) {
      const code = error instanceof DiscoveryError ? error.message : "mcp_discovery_unavailable";
      const retry = code === "mcp_discovery_unavailable" && row.attempt < 2;
      const failed = await db
        .prepare(
          `UPDATE workspace_mcp_inventory SET state=?,last_error=?,next_attempt_at=?,claim_id=NULL,lease_until=NULL,updated_at=? WHERE tenant_id=? AND workspace_id=? AND server_id=? AND revision=? AND claim_id=? AND state='discovering'`
        )
        .bind(
          retry ? "queued" : "failed",
          code,
          new Date(now() + 60_000).toISOString(),
          at(),
          row.tenant_id,
          row.workspace_id,
          row.server_id,
          row.revision,
          claim
        )
        .run();
      if (failed.success !== true) throw new Error("mcp_store_unavailable");
    }
  }
  return { available: true, attempted };
}
