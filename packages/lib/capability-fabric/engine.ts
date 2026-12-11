/**
 * Capability Engine
 *
 * State machine that:
 * 1. Detects what capability is needed
 * 2. Routes to appropriate handler
 * 3. Executes the capability
 * 4. Learns from results
 */

import type {
  CapabilityContext,
  CapabilityDefinition,
  CapabilityInput,
  CapabilityOutput,
  CapabilityState,
} from "./types";
import { CapabilityRegistry } from "./registry";
import { MetricsCollector } from "./metrics";

export class CapabilityEngine {
  private registry: CapabilityRegistry;
  private metricsCollector: MetricsCollector;
  private state: CapabilityState = "idle";
  private currentCapability: CapabilityDefinition | null = null;

  constructor(registry: CapabilityRegistry, metricsCollector?: MetricsCollector) {
    this.registry = registry;
    this.metricsCollector = metricsCollector || new MetricsCollector();
  }

  /**
   * Get metrics collector for analysis
   */
  getMetricsCollector(): MetricsCollector {
    return this.metricsCollector;
  }

  /**
   * Detect which capability should execute based on context
   */
  detect(context: CapabilityContext): CapabilityDefinition | null {
    this.state = "detecting";

    // Detect based on signals in context
    const capabilities = this.registry.getAll();

    // Simple heuristic: match on available signals/conditions
    for (const capability of capabilities) {
      for (const trigger of capability.triggers) {
        if (typeof trigger.condition === "function") {
          try {
            if (trigger.condition(context)) {
              this.currentCapability = capability;
              return capability;
            }
          } catch (e) {
            console.error(`[Engine] Trigger check failed for ${capability.id}:`, e);
          }
        }
      }
    }

    return null;
  }

  /**
   * Execute a capability
   */
  async execute(capabilityId: string, input: CapabilityInput): Promise<CapabilityOutput> {
    this.state = "executing";

    try {
      const capability = this.registry.get(capabilityId);
      if (!capability) {
        return {
          success: false,
          error: `Capability not found: ${capabilityId}`,
        };
      }

      const handler = this.registry.getHandler(capabilityId);
      if (!handler) {
        return {
          success: false,
          error: `No handler for capability: ${capabilityId}`,
        };
      }

      const startTime = Date.now();

      // Execute handler
      const result = await handler(input);

      // Attach metrics
      const executionTime = Date.now() - startTime;
      result.metrics = {
        executionTime,
        ...result.metrics,
      };

      this.state = "learning";
      this.learn(capabilityId, result);

      this.state = "idle";
      return result;
    } catch (error) {
      this.state = "error";
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Execute a capability chain
   */
  async executeChain(
    capabilities: string[],
    context: CapabilityContext
  ): Promise<CapabilityOutput[]> {
    const results: CapabilityOutput[] = [];

    for (const capabilityId of capabilities) {
      const input: CapabilityInput = {
        context,
        params: {
          previousResults: results,
        },
      };

      const result = await this.execute(capabilityId, input);
      results.push(result);

      // Stop chain if capability fails
      if (!result.success) {
        break;
      }
    }

    return results;
  }

  /**
   * Learn from capability execution
   */
  private learn(capabilityId: string, result: CapabilityOutput): void {
    if (!result.metrics) return;

    // Record metric to collector
    this.metricsCollector.recordMetric({
      capabilityId,
      success: result.success,
      executionTime: result.metrics.executionTime,
      timestamp: Date.now(),
      metadata: result.metrics,
    });

    if (result.metrics?.learnings) {
      console.log(`[Engine] Learning from ${capabilityId}:`, result.metrics.learnings);
    }
  }

  /**
   * Get current state
   */
  getState(): CapabilityState {
    return this.state;
  }

  /**
   * Get current capability
   */
  getCurrentCapability(): CapabilityDefinition | null {
    return this.currentCapability;
  }
}
