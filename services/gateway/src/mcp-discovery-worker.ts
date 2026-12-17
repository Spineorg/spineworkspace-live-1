import { WorkerEntrypoint } from "cloudflare:workers";
import { drainMcpDiscovery, type McpDiscoveryEnv, type McpDiscoveryScope } from "./mcp-discovery";
export class McpDiscoveryEntrypoint extends WorkerEntrypoint<McpDiscoveryEnv> {
  async dispatch(scope: McpDiscoveryScope, serverId: string) {
    if (
      !scope ||
      ![scope.tenantId, scope.workspaceId, serverId].every(
        (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
      )
    )
      throw new Error("invalid_discovery_scope");
    return drainMcpDiscovery(this.env, (request) => fetch(request), scope, serverId);
  }
}
export default {
  fetch() {
    return new Response("Not found", { status: 404 });
  },
  async scheduled(_event: ScheduledEvent, env: McpDiscoveryEnv) {
    await drainMcpDiscovery(env, (request) => fetch(request));
  },
};
