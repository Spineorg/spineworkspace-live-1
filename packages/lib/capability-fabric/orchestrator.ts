/**
 * Execution Orchestrator & Routing System
 *
 * Chains capabilities together, handles complex workflows,
 * and routes execution based on context and signals.
 */

import type {
  CapabilityChain,
  CapabilityContext,
  CapabilityInput,
  CapabilityOutput,
} from "./types";
import { CapabilityEngine } from "./engine";
import { CapabilityRegistry } from "./registry";

export class ExecutionOrchestrator {
  private engine: CapabilityEngine;
  private registry: CapabilityRegistry;
  private chains: Map<string, CapabilityChain> = new Map();
  private executionHistory: ExecutionRecord[] = [];

  constructor(engine: CapabilityEngine, registry: CapabilityRegistry) {
    this.engine = engine;
    this.registry = registry;
  }

  /**
   * Register a capability chain
   */
  registerChain(chain: CapabilityChain): void {
    this.chains.set(chain.id, chain);
  }

  /**
   * Execute a chain of capabilities
   */
  async executeChain(chainId: string, context: CapabilityContext): Promise<ChainExecutionResult> {
    const chain = this.chains.get(chainId);
    if (!chain) {
      return {
        success: false,
        error: `Chain not found: ${chainId}`,
        chainId,
      };
    }

    const startTime = Date.now();
    const results: CapabilityOutput[] = [];
    let currentContext = context;

    console.log(`[Orchestrator] Starting chain: ${chain.name}`);

    try {
      for (const capabilityId of chain.capabilities) {
        const input: CapabilityInput = {
          context: currentContext,
          params: {
            chainId,
            step: chain.capabilities.indexOf(capabilityId),
            totalSteps: chain.capabilities.length,
            previousResults: results,
          },
        };

        const result = await this.engine.execute(capabilityId, input);
        results.push(result);

        // Update context with result data
        if (result.success && result.data) {
          currentContext = {
            ...currentContext,
            metadata: {
              ...currentContext.metadata,
              lastCapabilityResult: result.data,
            },
          };
        }

        // Stop if capability fails
        if (!result.success) {
          console.error(`[Orchestrator] Chain failed at capability: ${capabilityId}`);
          break;
        }
      }

      const executionTime = Date.now() - startTime;

      const record: ExecutionRecord = {
        chainId,
        timestamp: Date.now(),
        executionTime,
        status: results.every((r) => r.success) ? "success" : "partial",
        resultsCount: results.length,
      };

      this.executionHistory.push(record);

      return {
        success: results.every((r) => r.success),
        chainId,
        results,
        executionTime,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
        chainId,
      };
    }
  }

  /**
   * Route context to appropriate capabilities
   */
  async route(context: CapabilityContext): Promise<RoutingResult> {
    console.log(`[Orchestrator] Routing context for user: ${context.userId}`);

    const routableCapabilities: RouteMatch[] = [];

    // Find matching capabilities
    const allCapabilities = this.registry.getAll();
    for (const capability of allCapabilities) {
      for (const trigger of capability.triggers) {
        if (typeof trigger.condition === "function") {
          try {
            if (trigger.condition(context)) {
              routableCapabilities.push({
                capabilityId: capability.id,
                capabilityName: capability.name,
                priority: trigger.priority || 0,
                trigger: trigger.type,
              });
            }
          } catch (e) {
            // Silently skip failed conditions
          }
        }
      }
    }

    // Sort by priority (highest first)
    routableCapabilities.sort((a, b) => (b.priority || 0) - (a.priority || 0));

    return {
      context,
      matchedCapabilities: routableCapabilities,
      primaryCapability: routableCapabilities[0] || null,
    };
  }

  /**
   * Auto-execute based on routing
   */
  async autoExecute(context: CapabilityContext): Promise<CapabilityOutput | null> {
    const routing = await this.route(context);

    if (!routing.primaryCapability) {
      console.log(`[Orchestrator] No matching capability for context`);
      return null;
    }

    console.log(`[Orchestrator] Auto-executing: ${routing.primaryCapability.capabilityName}`);

    const input: CapabilityInput = {
      context,
      params: {
        autoTriggered: true,
      },
    };

    return this.engine.execute(routing.primaryCapability.capabilityId, input);
  }

  /**
   * Get execution history
   */
  getHistory(limit: number = 50): ExecutionRecord[] {
    return this.executionHistory.slice(-limit);
  }

  /**
   * Get execution stats
   */
  getStats(): ExecutionStats {
    const total = this.executionHistory.length;
    const successful = this.executionHistory.filter((r) => r.status === "success").length;
    const avgExecutionTime =
      this.executionHistory.reduce((sum, r) => sum + r.executionTime, 0) / Math.max(total, 1);

    return {
      totalExecutions: total,
      successfulExecutions: successful,
      failureRate: total === 0 ? 0 : ((total - successful) / total) * 100,
      averageExecutionTime: avgExecutionTime,
    };
  }
}

// Types
interface ExecutionRecord {
  chainId: string;
  timestamp: number;
  executionTime: number;
  status: "success" | "partial" | "failure";
  resultsCount: number;
}

export interface ChainExecutionResult {
  success: boolean;
  chainId: string;
  results?: CapabilityOutput[];
  executionTime?: number;
  error?: string;
}

export interface RoutingResult {
  context: CapabilityContext;
  matchedCapabilities: RouteMatch[];
  primaryCapability: RouteMatch | null;
}

interface RouteMatch {
  capabilityId: string;
  capabilityName: string;
  priority?: number;
  trigger: string;
}

interface ExecutionStats {
  totalExecutions: number;
  successfulExecutions: number;
  failureRate: number;
  averageExecutionTime: number;
}
