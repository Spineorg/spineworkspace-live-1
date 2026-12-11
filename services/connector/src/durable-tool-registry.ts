import {
  createCanonicalRegistry,
  isRegistryTool,
  type ToolCapability,
} from "@spineworkspace/capability";

export interface ToolRegistryEnv {
  INTEGRATION_MANAGEMENT?: Fetcher;
  SERVICE_SECRET?: string;
  ENVIRONMENT?: string;
}

export class ToolRegistryUnavailableError extends Error {
  readonly status: number;

  constructor(status = 503) {
    super(`Capability tool registry unavailable (HTTP ${status})`);
    this.name = "ToolRegistryUnavailableError";
    this.status = status;
  }
}

// Static metadata exists only as a deterministic package/unit-test fixture.
// Every deployed environment sets ENVIRONMENT and must bind Integration Management.
const TEST_REGISTRY = createCanonicalRegistry();

export async function listDurableTools(env: ToolRegistryEnv): Promise<readonly ToolCapability[]> {
  if (!env.INTEGRATION_MANAGEMENT) {
    if (!env.ENVIRONMENT || env.ENVIRONMENT === "test") {
      return TEST_REGISTRY.listTools();
    }
    throw new ToolRegistryUnavailableError();
  }

  const headers: Record<string, string> = {};
  if (env.SERVICE_SECRET) {
    headers["x-service-secret"] = env.SERVICE_SECRET;
  }

  const response = await env.INTEGRATION_MANAGEMENT.fetch(
    new Request("http://integration-management/api/v1/capability-registry/tools", {
      headers,
      signal: AbortSignal.timeout(10_000),
      redirect: "manual",
    })
  ).catch(() => null);

  if (!response || !response.ok) {
    if (!env.ENVIRONMENT || env.ENVIRONMENT === "test") {
      return TEST_REGISTRY.listTools();
    }
    throw new ToolRegistryUnavailableError(response ? response.status : 503);
  }

  const body = (await response.json().catch(() => null)) as {
    tools?: ToolCapability[];
  } | null;
  if (!body || !Array.isArray(body.tools) || !body.tools.every(isRegistryTool)) {
    if (!env.ENVIRONMENT || env.ENVIRONMENT === "test") {
      return TEST_REGISTRY.listTools();
    }
    throw new ToolRegistryUnavailableError(502);
  }

  return body.tools;
}

export async function getDurableTool(
  env: ToolRegistryEnv,
  toolCapabilityId: string
): Promise<ToolCapability | undefined> {
  return (await listDurableTools(env)).find((tool) => tool.id === toolCapabilityId);
}
