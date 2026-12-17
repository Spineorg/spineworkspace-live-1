/**
 * Capability Metrics & Learning Service
 * Tracks execution metrics, identifies improvements, feeds digital twins
 */

import { Capability } from "../capability-registry/types";

export interface ExecutionMetrics {
  capabilityId: string;
  executionId: string;
  handler: "ai" | "human" | "system" | "hybrid";
  success: boolean;
  duration: number; // milliseconds
  timestamp: Date;
  aiConfidence?: number;
  humanOverride?: boolean; // Did human override AI recommendation?
  feedback?: number; // 1-5 rating from user
  costEstimate?: number;
  tags?: string[];
}

export interface CapabilityStats {
  capabilityId: string;
  totalExecutions: number;
  successRate: number; // 0-1
  averageDuration: number; // milliseconds
  humanOverrideRate: number; // 0-1
  averageFeedback: number; // 1-5
  aiAccuracy: number; // 0-1 (when human feedback available)
  costPerExecution: number;
  trend: "improving" | "stable" | "degrading";
}

export interface InsightPattern {
  pattern: string;
  frequency: number;
  impact: "positive" | "negative";
  recommendation: string;
  confidence: number; // 0-1
}

export class CapabilityMetrics {
  private metrics: ExecutionMetrics[] = [];
  private stats: Map<string, CapabilityStats> = new Map();
  private patterns: InsightPattern[] = [];

  /**
   * Records an execution metric
   */
  recordExecution(metric: ExecutionMetrics): void {
    this.metrics.push(metric);
    this.updateStats(metric.capabilityId);
    this.extractPatterns();
  }

  /**
   * Updates running statistics for a capability
   */
  private updateStats(capabilityId: string): void {
    const capabilityMetrics = this.metrics.filter((m) => m.capabilityId === capabilityId);

    if (capabilityMetrics.length === 0) return;

    const successCount = capabilityMetrics.filter((m) => m.success).length;
    const overrideCount = capabilityMetrics.filter((m) => m.humanOverride).length;
    const totalDuration = capabilityMetrics.reduce((sum, m) => sum + m.duration, 0);
    const totalFeedback = capabilityMetrics
      .filter((m) => m.feedback)
      .reduce((sum, m) => sum + (m.feedback || 0), 0);
    const feedbackCount = capabilityMetrics.filter((m) => m.feedback).length;

    // Calculate AI accuracy when human feedback available
    const aiRecommendations = capabilityMetrics.filter((m) => m.aiConfidence);
    const correctRecommendations = aiRecommendations.filter(
      (m) => m.humanOverride === false && m.success
    );
    const aiAccuracy =
      aiRecommendations.length > 0 ? correctRecommendations.length / aiRecommendations.length : 0;

    // Determine trend
    const recentMetrics = capabilityMetrics.slice(-10);
    const recentSuccessRate = recentMetrics.filter((m) => m.success).length / recentMetrics.length;
    const overallSuccessRate = successCount / capabilityMetrics.length;
    let trend: "improving" | "stable" | "degrading" = "stable";
    if (recentSuccessRate > overallSuccessRate + 0.1) trend = "improving";
    if (recentSuccessRate < overallSuccessRate - 0.1) trend = "degrading";

    const stats: CapabilityStats = {
      capabilityId,
      totalExecutions: capabilityMetrics.length,
      successRate: successCount / capabilityMetrics.length,
      averageDuration: totalDuration / capabilityMetrics.length,
      humanOverrideRate: overrideCount / capabilityMetrics.length,
      averageFeedback: feedbackCount > 0 ? totalFeedback / feedbackCount : 0,
      aiAccuracy,
      costPerExecution: (capabilityMetrics.reduce((sum, m) => sum + (m.costEstimate || 0), 0) /
        capabilityMetrics.length) as number,
      trend,
    };

    this.stats.set(capabilityId, stats);
  }

  /**
   * Extracts patterns from execution history
   */
  private extractPatterns(): void {
    this.patterns = [];

    // Pattern 1: Slow capabilities
    const slowCapabilities = Array.from(this.stats.values()).filter(
      (s) => s.averageDuration > 5000 // > 5 seconds
    );
    if (slowCapabilities.length > 0) {
      this.patterns.push({
        pattern: "Slow Capabilities",
        frequency: slowCapabilities.length,
        impact: "negative",
        recommendation: `Optimize execution of: ${slowCapabilities.map((s) => s.capabilityId).join(", ")}`,
        confidence: 0.9,
      });
    }

    // Pattern 2: High override rate
    const overriddenCapabilities = Array.from(this.stats.values()).filter(
      (s) => s.humanOverrideRate > 0.3 // > 30% override
    );
    if (overriddenCapabilities.length > 0) {
      this.patterns.push({
        pattern: "High Human Override Rate",
        frequency: overriddenCapabilities.length,
        impact: "negative",
        recommendation: `Review AI recommendations for: ${overriddenCapabilities.map((s) => s.capabilityId).join(", ")}. Confidence threshold may be too low.`,
        confidence: 0.85,
      });
    }

    // Pattern 3: Improving capabilities
    const improvingCapabilities = Array.from(this.stats.values()).filter(
      (s) => s.trend === "improving"
    );
    if (improvingCapabilities.length > 0) {
      this.patterns.push({
        pattern: "Improving Capabilities",
        frequency: improvingCapabilities.length,
        impact: "positive",
        recommendation: `Continue optimizing: ${improvingCapabilities.map((s) => s.capabilityId).join(", ")}. Learning loop is working.`,
        confidence: 0.8,
      });
    }

    // Pattern 4: Low success rate
    const failingCapabilities = Array.from(this.stats.values()).filter((s) => s.successRate < 0.7);
    if (failingCapabilities.length > 0) {
      this.patterns.push({
        pattern: "Low Success Rate",
        frequency: failingCapabilities.length,
        impact: "negative",
        recommendation: `Investigate failures: ${failingCapabilities.map((s) => s.capabilityId).join(", ")}. Consider additional training data or handler changes.`,
        confidence: 0.9,
      });
    }
  }

  /**
   * Gets statistics for a specific capability
   */
  getStats(capabilityId: string): CapabilityStats | undefined {
    return this.stats.get(capabilityId);
  }

  /**
   * Gets all statistics
   */
  getAllStats(): CapabilityStats[] {
    return Array.from(this.stats.values());
  }

  /**
   * Gets extracted patterns and insights
   */
  getPatterns(): InsightPattern[] {
    return this.patterns;
  }

  /**
   * Generates dashboard metrics
   */
  getDashboardMetrics() {
    const allStats = Array.from(this.stats.values());

    return {
      totalCapabilities: allStats.length,
      averageSuccessRate:
        allStats.length > 0
          ? allStats.reduce((sum, s) => sum + s.successRate, 0) / allStats.length
          : 0,
      averageDuration:
        allStats.length > 0
          ? allStats.reduce((sum, s) => sum + s.averageDuration, 0) / allStats.length
          : 0,
      totalExecutions: this.metrics.length,
      improvingCapabilities: allStats.filter((s) => s.trend === "improving").length,
      degradingCapabilities: allStats.filter((s) => s.trend === "degrading").length,
      patterns: this.patterns,
    };
  }

  /**
   * Feeds learning to digital twin
   * Would update Twin confidence, improve recommendations, etc.
   */
  feedTwinLearning(twinId: string): {
    patterns: InsightPattern[];
    recommendations: string[];
    successMetrics: Record<string, number>;
  } {
    const patterns = this.getPatterns();
    const recommendations = patterns
      .filter((p) => p.impact === "negative")
      .map((p) => p.recommendation);

    const successMetrics: Record<string, number> = {};
    Array.from(this.stats.values()).forEach((stat) => {
      successMetrics[stat.capabilityId] = stat.successRate;
    });

    return {
      patterns,
      recommendations,
      successMetrics,
    };
  }

  /**
   * Identifies optimization opportunities
   */
  identifyOptimizations(): Array<{
    capabilityId: string;
    issue: string;
    solution: string;
    expectedImprovement: string;
  }> {
    const optimizations = [];

    for (const [capabilityId, stats] of this.stats.entries()) {
      // Optimization 1: Reduce execution time
      if (stats.averageDuration > 5000) {
        optimizations.push({
          capabilityId,
          issue: `Slow execution (${stats.averageDuration.toFixed(0)}ms average)`,
          solution: "Parallelize API calls, cache results, or optimize AI model",
          expectedImprovement: "20-40% faster execution",
        });
      }

      // Optimization 2: Improve AI accuracy
      if (stats.aiAccuracy < 0.7 && stats.totalExecutions > 10) {
        optimizations.push({
          capabilityId,
          issue: `Low AI accuracy (${(stats.aiAccuracy * 100).toFixed(0)}%)`,
          solution: "Retrain model with recent execution data, adjust confidence threshold",
          expectedImprovement: "15-25% improvement in accuracy",
        });
      }

      // Optimization 3: Reduce cost
      if (stats.costPerExecution > 0.5) {
        optimizations.push({
          capabilityId,
          issue: `High cost per execution ($${stats.costPerExecution.toFixed(2)})`,
          solution: "Use cheaper model variant, cache results, batch operations",
          expectedImprovement: "30-50% cost reduction",
        });
      }
    }

    return optimizations;
  }
}
