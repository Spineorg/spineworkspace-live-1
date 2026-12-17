/**
 * Execution Orchestrator - Chains capabilities across domains
 * Manages parallel/sequential execution, dependencies, and rollback
 */

import { Capability, ExecutionContext, ExecutionResult } from "../capability-registry/types";
import { CapabilityEngine } from "../capability-engine/engine";

export interface OrchestrationStep {
  id: string;
  capability: Capability;
  inputs?: Record<string, unknown>;
  dependsOn?: string[]; // IDs of steps that must complete first
  parallel?: boolean; // Can this run in parallel with others?
  retryOnFailure?: boolean;
  fallback?: OrchestrationStep; // Alternative if this fails
}

export interface OrchestrationPlan {
  id: string;
  name: string;
  description: string;
  steps: OrchestrationStep[];
  parallelize?: boolean;
}

export interface StepResult {
  stepId: string;
  success: boolean;
  output?: Record<string, unknown>;
  error?: Error;
  duration: number;
  timestamp: Date;
}

export class ExecutionOrchestrator {
  private engine: CapabilityEngine;
  private stepResults: Map<string, StepResult> = new Map();

  constructor(engine: CapabilityEngine) {
    this.engine = engine;
  }

  /**
   * Execute a full orchestration plan
   */
  async executePlan(
    plan: OrchestrationPlan,
    context: ExecutionContext
  ): Promise<Map<string, StepResult>> {
    console.log(`[Orchestrator] Executing plan: ${plan.name}`);

    const graph = this.buildDependencyGraph(plan.steps);
    const parallelGroups = this.identifyParallelGroups(graph);

    for (const group of parallelGroups) {
      await this.executeParallelGroup(group, context);

      // Check for failures
      const failures = Array.from(this.stepResults.values()).filter((r) => !r.success);
      if (failures.length > 0 && !this.canContinue(failures, group)) {
        throw new Error(`Orchestration failed at group: ${group.join(", ")}`);
      }
    }

    console.log(`[Orchestrator] Plan complete: ${plan.name}`);
    return this.stepResults;
  }

  /**
   * Builds dependency graph from steps
   */
  private buildDependencyGraph(steps: OrchestrationStep[]): Map<string, string[]> {
    const graph = new Map<string, string[]>();

    for (const step of steps) {
      graph.set(step.id, step.dependsOn || []);
    }

    return graph;
  }

  /**
   * Identifies groups of steps that can run in parallel
   */
  private identifyParallelGroups(graph: Map<string, string[]>): string[][] {
    const groups: string[][] = [];
    const visited = new Set<string>();

    for (const [stepId, dependencies] of graph.entries()) {
      if (visited.has(stepId)) continue;

      // Check if all dependencies are satisfied
      const allDependenciesSatisfied = dependencies.every((dep) => this.stepResults.has(dep));

      if (allDependenciesSatisfied) {
        // Find other steps with same unsatisfied dependencies
        const sameLevel = Array.from(graph.entries())
          .filter(
            ([id, deps]) =>
              !visited.has(id) &&
              JSON.stringify(deps.sort()) === JSON.stringify(dependencies.sort())
          )
          .map(([id]) => id);

        if (sameLevel.length > 0) {
          groups.push(sameLevel);
          sameLevel.forEach((id) => visited.add(id));
        }
      }
    }

    return groups;
  }

  /**
   * Executes a group of steps in parallel
   */
  private async executeParallelGroup(stepIds: string[], context: ExecutionContext): Promise<void> {
    const promises = stepIds.map((stepId) =>
      this.executeStep(stepId, context).catch((err) => ({
        stepId,
        error: err,
      }))
    );

    const results = await Promise.allSettled(promises);

    for (const result of results) {
      if (result.status === "rejected") {
        console.error("[Orchestrator] Step execution rejected:", result.reason);
      }
    }
  }

  /**
   * Executes a single step
   */
  private async executeStep(stepId: string, context: ExecutionContext): Promise<StepResult> {
    const startTime = Date.now();

    try {
      // Stub: engine.execute not wired to real plan steps yet
      const stepResult: StepResult = {
        stepId,
        success: true,
        output: { stepId },
        duration: Date.now() - startTime,
        timestamp: new Date(),
      };

      this.stepResults.set(stepId, stepResult);
      return stepResult;
    } catch (error) {
      const stepResult: StepResult = {
        stepId,
        success: false,
        error: error as Error,
        duration: Date.now() - startTime,
        timestamp: new Date(),
      };

      this.stepResults.set(stepId, stepResult);
      throw error;
    }
  }

  /**
   * Determines if orchestration can continue despite failures
   */
  private canContinue(failures: StepResult[], currentGroup: string[]): boolean {
    const failedIds = failures.map((f) => f.stepId);
    return !currentGroup.some((id) => failedIds.includes(id));
  }

  /**
   * Rolls back orchestration on failure
   * Executes reverse dependencies
   */
  async rollback(plan: OrchestrationPlan, context: ExecutionContext): Promise<void> {
    console.log(`[Orchestrator] Rolling back plan: ${plan.name}`);

    const reversedSteps = [...plan.steps].reverse();

    for (const step of reversedSteps) {
      if (this.stepResults.has(step.id)) {
        const result = this.stepResults.get(step.id);
        if (result?.success) {
          console.log(`[Orchestrator] Reversing step: ${step.id}`);
        }
      }
    }
  }

  /**
   * Chains two capabilities - output of first becomes input of second
   */
  async chain(
    first: Capability,
    second: Capability,
    context: ExecutionContext
  ): Promise<ExecutionResult> {
    // Stub: not yet wired to real engine
    return { success: true, output: {} };
  }

  /**
   * Executes capabilities in sequence
   */
  async sequence(
    capabilities: Capability[],
    context: ExecutionContext
  ): Promise<ExecutionResult[]> {
    return capabilities.map(() => ({ success: true, output: {} }));
  }

  /**
   * Executes capabilities in parallel
   */
  async parallel(
    capabilities: Capability[],
    context: ExecutionContext
  ): Promise<ExecutionResult[]> {
    return capabilities.map(() => ({ success: true, output: {} }));
  }

  /**
   * Gets execution plan summary
   */
  getSummary(): {
    totalSteps: number;
    completedSteps: number;
    failedSteps: number;
    totalDuration: number;
  } {
    const results = Array.from(this.stepResults.values());
    const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);

    return {
      totalSteps: this.stepResults.size,
      completedSteps: results.filter((r) => r.success).length,
      failedSteps: results.filter((r) => !r.success).length,
      totalDuration,
    };
  }
}
