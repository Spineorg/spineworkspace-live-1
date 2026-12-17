/**
 * Spine MCP Gateway — Connector Adapter Interface
 *
 * All existing MCP handlers become internal connector adapters.
 * They are NOT exposed directly to the outside world.
 * The gateway routes to them through the Spine governance layer.
 */

export interface ConnectorAdapter {
  /** Unique connector identifier */
  id: string;

  /** Human-readable name */
  name: string;

  /** Connector category */
  category:
    | "crm"
    | "support"
    | "billing"
    | "communication"
    | "project_management"
    | "analytics"
    | "infrastructure"
    | "other";

  /** Whether this adapter is currently available */
  available: boolean;

  /** Execute a tool call through this connector */
  execute(
    toolName: string,
    args: Record<string, unknown>,
    context: ConnectorContext
  ): Promise<ConnectorResult>;

  /** List available tools from this connector */
  listTools(): ConnectorTool[];
}

export interface ConnectorContext {
  tenantId: string;
  userId: string;
  accountId?: string;
  requestId: string;
}

export interface ConnectorResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

export interface ConnectorTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/**
 * Registry of all connector adapters.
 * Current handlers become adapters here.
 */
export class ConnectorAdapterRegistry {
  private adapters = new Map<string, ConnectorAdapter>();

  register(adapter: ConnectorAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: string): ConnectorAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): ConnectorAdapter[] {
    return Array.from(this.adapters.values());
  }

  listAvailable(): ConnectorAdapter[] {
    return this.list().filter((a) => a.available);
  }
}

// Singleton registry
export const connectorRegistry = new ConnectorAdapterRegistry();
