/**
 * Stable UI-facing capability shapes.
 *
 * The Capability Fabric has richer internal contracts. These types keep legacy
 * Workbench components decoupled from that implementation while they migrate to
 * the governed execution-plan contract.
 */
export interface Capability {
  id: string;
  name: string;
  description: string;
  domain: string;
  requiresApproval: boolean;
  aiSteps?: unknown[];
}

export interface ExecutionContext {
  userRole: string;
  organizationId: string;
  input: Record<string, unknown>;
}

export interface ExecutionResult {
  success: boolean;
  capabilityId: string;
  output: Record<string, unknown>;
  error?: string;
}
