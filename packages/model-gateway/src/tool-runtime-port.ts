/**
 * Tool Runtime Port — the canonical AI/tool runtime adapter interface
 * (canon v2 § 21 Runtime Adapter Layer, GATE-13).
 *
 * Canonical surfaces depend on THIS port, never on a specific runtime.
 * OmniRoute is one implementor behind this port; a direct adapter is another.
 * The port is structurally typed — it imports nothing from any runtime, so
 * removing OmniRoute and substituting another adapter changes no canonical
 * contract (GATE-13 replaceability invariant).
 */

/** Identity of the agent invoking a tool. */
export interface ToolCallerIdentity {
  agentId: string;
  userId: string;
  tenantId?: string;
}

/** A single governed tool invocation request. */
export interface ToolInvocationRequest {
  tool: {
    id: string;
    name: string;
    /** Connector/executor binding that serves this tool. */
    connectorId: string;
  };
  args: Record<string, unknown>;
  caller: ToolCallerIdentity;
}

/** The runtime's execution result. */
export interface ToolInvocationResult {
  ok: boolean;
  result?: unknown;
  error?: { code: string; message: string };
}

/**
 * The port Hermes-adjacent canonical surfaces program against.
 * Implementations: OmniRoute adapter, direct runtime adapters.
 */
export interface ToolRuntimePort {
  /** Execute one tool invocation through the bound runtime. */
  invoke(request: ToolInvocationRequest): Promise<ToolInvocationResult>;
}

/** Runtime-agnostic factory: bind the port to the environment's adapter. */
export type ToolRuntimePortFactory = () => ToolRuntimePort;
