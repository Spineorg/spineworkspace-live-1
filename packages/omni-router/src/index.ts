/**
 * Omni Router — Main Entry Point
 *
 * Provider-agnostic tool execution layer.
 * Routes any agent call → correct connector, regardless of caller.
 */

import type {
  ToolCall,
  ToolResult,
  AgentIdentity,
  ConnectorRegistration,
  ConnectorCredentials,
  OmniRouterConfig,
  RouterStats,
  ConnectorExecutor,
} from "./types";
import { connectorRegistry } from "./registry";
import { executionEngine as _executionEngine, ExecutionEngine } from "./engine";
import { BaseConnectorExecutor } from "./base-executor";

export class OmniRouter {
  private engine: ExecutionEngine;

  constructor(config: Partial<OmniRouterConfig> = {}) {
    this.engine = new ExecutionEngine(config);
  }

  /** Execute a tool call from any agent */
  async execute(call: ToolCall): Promise<ToolResult> {
    return this.engine.execute(call);
  }

  /** Register a connector with its executor */
  registerConnector(connector: ConnectorRegistration, executor: ConnectorExecutor): void {
    connectorRegistry.register(connector);
    this.engine.registerExecutor(connector.id, executor);
  }

  /** Unregister a connector */
  unregisterConnector(connectorId: string): boolean {
    connectorRegistry.unregister(connectorId);
    return this.engine.unregisterExecutor(connectorId);
  }

  /** Store user credentials for a connector */
  setCredentials(userId: string, connectorId: string, credentials: ConnectorCredentials): void {
    connectorRegistry.setCredentials(userId, connectorId, credentials);
  }

  /** Get user credentials for a connector */
  getCredentials(userId: string, connectorId: string): ConnectorCredentials | undefined {
    return connectorRegistry.getCredentials(userId, connectorId);
  }

  /** Remove user credentials */
  removeCredentials(userId: string, connectorId: string): boolean {
    return connectorRegistry.removeCredentials(userId, connectorId);
  }

  /** Get all connectors a user has configured */
  getUserConnectors(userId: string): ConnectorRegistration[] {
    return connectorRegistry.getUserConnectors(userId);
  }

  /** Find connector by tool name */
  findConnectorByTool(toolName: string): ConnectorRegistration | undefined {
    return connectorRegistry.findByTool(toolName);
  }

  /** List all registered connectors */
  listConnectors(): ConnectorRegistration[] {
    return connectorRegistry.list();
  }

  /** Get router statistics */
  getStats(): RouterStats {
    return this.engine.getStats();
  }

  /** Clear execution cache */
  clearCache(): void {
    this.engine.clearCache();
  }

  /** Get active executions */
  getActiveExecutions() {
    return this.engine.getActiveExecutions();
  }

  /** Cancel an active execution */
  cancelExecution(requestId: string): boolean {
    return this.engine.cancelExecution(requestId);
  }

  /** Update connector health */
  updateConnectorHealth(connectorId: string, healthy: boolean): void {
    connectorRegistry.updateHealth(connectorId, healthy);
  }

  /** Get the underlying execution engine (for advanced use) */
  getEngine(): ExecutionEngine {
    return this.engine;
  }
}

/** Default router instance */
export const omniRouter = new OmniRouter();

/** Helper to create a tool call with proper structure */
export function createToolCall(
  tool: string,
  args: Record<string, unknown>,
  caller: AgentIdentity,
  options?: { requestId?: string; timeoutMs?: number; priority?: "low" | "normal" | "high" }
): ToolCall {
  return {
    tool,
    args,
    caller,
    requestId: options?.requestId,
    timeoutMs: options?.timeoutMs,
    priority: options?.priority || "normal",
  };
}

/** Helper to create agent identity */
export function createAgentIdentity(
  agent: string,
  userId: string,
  options?: { sessionId?: string; tenantId?: string; metadata?: Record<string, unknown> }
): AgentIdentity {
  return {
    agent,
    userId,
    sessionId: options?.sessionId,
    tenantId: options?.tenantId,
    metadata: options?.metadata,
  };
}

// Re-export base executor for connector implementations
export { BaseConnectorExecutor };

// Re-export connector registrations
export {
  createSalesforceConnector,
  createGitHubConnector,
  createSlackConnector,
  registerBuiltinConnectors,
} from "./connector-registrations";

// Re-export executors
export { SalesforceExecutor } from "./executors/salesforce";
export { GitHubExecutor } from "./executors/github";
export { SlackExecutor } from "./executors/slack";
