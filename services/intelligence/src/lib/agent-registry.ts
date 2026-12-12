import { AGENT_REGISTRY_VERSION, parseAgentRegistry } from "@spineworkspace/contracts";
import { AGENT_GARDEN_REGISTRY } from "../agents/registry";

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * GET /internal/agents/registry — the runtime's registered agent definitions for trusted consoles.
 *
 * Service-secret only: the Gateway verifies the member and workspace, then reads this to render
 * the Agent Registry. Definitions are published as registered; live runs stay with execution records.
 */
export function handleAgentRegistry(request: Request, env: { SERVICE_SECRET?: string }): Response {
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  const secret = env.SERVICE_SECRET?.trim();
  if (!secret || request.headers.get("x-service-secret") !== secret)
    return reply({ error: "forbidden" }, 403);
  const evidence = parseAgentRegistry({
    version: AGENT_REGISTRY_VERSION,
    observedAt: new Date().toISOString(),
    agents: AGENT_GARDEN_REGISTRY.map(({ id, name, type, description, inputs }) => ({
      id,
      name,
      type,
      description,
      inputs,
    })),
  });
  return evidence ? reply(evidence) : reply({ error: "agent_registry_invalid" }, 500);
}
