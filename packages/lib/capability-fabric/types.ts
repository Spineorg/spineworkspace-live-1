/**
 * Capability Fabric Core Types
 *
 * No doctrines. Doctrine-free capability system.
 * Capabilities are executable, composable, measurable units of work.
 */

export type CapabilityState = "idle" | "detecting" | "executing" | "learning" | "error";

export interface CapabilityContext {
  userId: string;
  workspaceId: string;
  organizationId?: string;
  spine: Record<string, any>;
  twin: Record<string, any>;
  signals: Record<string, any>;
  metadata?: Record<string, any>;
}

export interface CapabilityInput {
  context: CapabilityContext;
  params?: Record<string, any>;
  metadata?: Record<string, any>;
}

export interface CapabilityOutput {
  success: boolean;
  data?: any;
  error?: string;
  metrics?: CapabilityMetrics;
}

export interface CapabilityMetrics {
  executionTime: number;
  confidence?: number;
  costEstimate?: number;
  learnings?: string[];
}

export interface CapabilityDefinition {
  id: string;
  name: string;
  description: string;
  version: string;
  category: "automation" | "intelligence" | "integration" | "governance" | "analytics";
  triggers: CapabilityTrigger[];
  handlers: CapabilityHandler[];
  metadata?: Record<string, any>;
}

export interface CapabilityTrigger {
  type: "event" | "schedule" | "manual" | "signal" | "user-action";
  condition?: string | ((context: CapabilityContext) => boolean);
  priority?: number;
}

export interface CapabilityHandler {
  name: string;
  execute: (input: CapabilityInput) => Promise<CapabilityOutput>;
  requiredFields?: string[];
  isAsync?: boolean;
}

export interface CapabilityChain {
  id: string;
  name: string;
  capabilities: string[];
  orchestration: "sequential" | "parallel" | "conditional";
  context?: Record<string, any>;
}

export interface CapabilityMetricData {
  capabilityId: string;
  executionTime: number;
  success: boolean;
  timestamp: number;
  context?: Record<string, any>;
}

export interface CapabilityLearning {
  capabilityId: string;
  pattern: string;
  confidence: number;
  recommendation?: string;
  timestamp: number;
}
