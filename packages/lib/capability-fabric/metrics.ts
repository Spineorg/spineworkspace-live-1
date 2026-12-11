/**
 * Metrics & Learning Loop
 *
 * Collects execution metrics, analyzes patterns, and generates learnings.
 */

import type { CapabilityMetricData, CapabilityLearning } from './types'

export class MetricsCollector {
  private metrics: CapabilityMetricData[] = []
  private learnings: CapabilityLearning[] = []
  private patterns: Map<string, PatternData> = new Map()

  /**
   * Record a metric
   */
  recordMetric(data: CapabilityMetricData): void {
    this.metrics.push({
      ...data,
      timestamp: data.timestamp || Date.now(),
    })

    // Analyze for patterns
    this.analyzePattern(data.capabilityId, data)
  }

  /**
   * Analyze patterns in execution data
   */
  private analyzePattern(capabilityId: string, data: CapabilityMetricData): void {
    const key = capabilityId

    if (!this.patterns.has(key)) {
      this.patterns.set(key, {
        capabilityId,
        totalExecutions: 0,
        successfulExecutions: 0,
        totalExecutionTime: 0,
        minExecutionTime: Infinity,
        maxExecutionTime: 0,
      })
    }

    const pattern = this.patterns.get(key)!
    pattern.totalExecutions++

    if (data.success) {
      pattern.successfulExecutions++
    }

    pattern.totalExecutionTime += data.executionTime
    pattern.minExecutionTime = Math.min(pattern.minExecutionTime, data.executionTime)
    pattern.maxExecutionTime = Math.max(pattern.maxExecutionTime, data.executionTime)

    // Generate learnings
    this.generateLearnings(pattern)
  }

  /**
   * Generate learnings from patterns
   */
  private generateLearnings(pattern: PatternData): void {
    const successRate = pattern.successfulExecutions / pattern.totalExecutions
    const avgExecutionTime = pattern.totalExecutionTime / pattern.totalExecutions
    const threshold = 0.75 // Confidence threshold

    const learnings: CapabilityLearning[] = []

    // Learning 1: Success rate
    if (successRate >= 0.95) {
      learnings.push({
        capabilityId: pattern.capabilityId,
        pattern: 'high-success-rate',
        confidence: successRate,
        recommendation: 'This capability is performing well. Consider increasing its priority.',
        timestamp: Date.now(),
      })
    } else if (successRate < 0.5) {
      learnings.push({
        capabilityId: pattern.capabilityId,
        pattern: 'low-success-rate',
        confidence: 1 - successRate,
        recommendation: 'This capability has a low success rate. Investigate failure causes.',
        timestamp: Date.now(),
      })
    }

    // Learning 2: Execution time
    if (avgExecutionTime > 5000) {
      learnings.push({
        capabilityId: pattern.capabilityId,
        pattern: 'slow-execution',
        confidence: Math.min(0.95, avgExecutionTime / 10000),
        recommendation: 'This capability takes a long time to execute. Consider optimization.',
        timestamp: Date.now(),
      })
    } else if (avgExecutionTime < 100) {
      learnings.push({
        capabilityId: pattern.capabilityId,
        pattern: 'fast-execution',
        confidence: Math.min(0.95, 1 - avgExecutionTime / 1000),
        recommendation: 'This capability executes very quickly. Consider increasing its load.',
        timestamp: Date.now(),
      })
    }

    // Learning 3: Execution variance
    const variance = pattern.maxExecutionTime - pattern.minExecutionTime
    if (variance > avgExecutionTime * 2) {
      learnings.push({
        capabilityId: pattern.capabilityId,
        pattern: 'high-variance',
        confidence: Math.min(0.9, variance / (avgExecutionTime * 3)),
        recommendation: 'Execution times vary significantly. Results may be unpredictable.',
        timestamp: Date.now(),
      })
    }

    // Store new learnings
    for (const learning of learnings) {
      const existing = this.learnings.find(
        (l) => l.capabilityId === learning.capabilityId && l.pattern === learning.pattern,
      )

      if (existing) {
        existing.confidence = learning.confidence
        existing.timestamp = learning.timestamp
      } else {
        this.learnings.push(learning)
      }
    }
  }

  /**
   * Get metrics for a capability
   */
  getMetrics(capabilityId?: string): CapabilityMetricData[] {
    if (capabilityId) {
      return this.metrics.filter((m) => m.capabilityId === capabilityId)
    }
    return this.metrics
  }

  /**
   * Get learnings for a capability
   */
  getLearnings(capabilityId?: string): CapabilityLearning[] {
    if (capabilityId) {
      return this.learnings.filter((l) => l.capabilityId === capabilityId)
    }
    return this.learnings
  }

  /**
   * Get pattern analysis
   */
  getPatterns(capabilityId?: string): PatternData[] {
    if (capabilityId) {
      const pattern = this.patterns.get(capabilityId)
      return pattern ? [pattern] : []
    }
    return Array.from(this.patterns.values())
  }

  /**
   * Get performance summary
   */
  getSummary(capabilityId?: string): PerformanceSummary {
    const metrics = this.getMetrics(capabilityId)
    const patterns = this.getPatterns(capabilityId)
    const learnings = this.getLearnings(capabilityId)

    const totalExecutions = metrics.length
    const successfulExecutions = metrics.filter((m) => m.success).length
    const avgExecutionTime = metrics.length > 0 ?
      metrics.reduce((sum, m) => sum + m.executionTime, 0) / metrics.length : 0

    return {
      totalExecutions,
      successfulExecutions,
      failureRate: totalExecutions === 0 ? 0 : ((totalExecutions - successfulExecutions) / totalExecutions) * 100,
      averageExecutionTime: avgExecutionTime,
      patternsDetected: patterns.length,
      learningsGenerated: learnings.length,
      topLearnings: learnings.slice(0, 3),
    }
  }

  /**
   * Clear all metrics and learnings
   */
  clear(): void {
    this.metrics = []
    this.learnings = []
    this.patterns.clear()
  }

  /**
   * Export all metrics
   */
  export(): MetricsExport {
    return {
      metrics: this.metrics,
      learnings: this.learnings,
      patterns: Array.from(this.patterns.values()),
      generatedAt: Date.now(),
    }
  }

  /**
   * Export metrics (alias for export)
   */
  exportMetrics(): MetricsExport {
    return this.export()
  }

  /**
   * Get all learnings
   */
  getLearnings(): CapabilityLearning[] {
    return this.learnings
  }

  /**
   * Get summary statistics
   */
  getSummary(): PerformanceSummary {
    const totalExecutions = this.metrics.length
    const successfulExecutions = this.metrics.filter((m) => m.success).length
    const failureRate = totalExecutions > 0 ? 1 - successfulExecutions / totalExecutions : 0
    const averageExecutionTime =
      totalExecutions > 0
        ? this.metrics.reduce((sum, m) => sum + m.executionTime, 0) / totalExecutions
        : 0

    return {
      totalExecutions,
      successfulExecutions,
      failureRate,
      averageExecutionTime,
      patternsDetected: this.patterns.size,
      learningsGenerated: this.learnings.length,
      topLearnings: this.learnings.slice(0, 5),
    }
  }

  /**
   * Clear all metrics (for testing)
   */
  clear(): void {
    this.metrics = []
    this.learnings = []
    this.patterns.clear()
  }
}
  }
}

// Types
interface PatternData {
  capabilityId: string
  totalExecutions: number
  successfulExecutions: number
  totalExecutionTime: number
  minExecutionTime: number
  maxExecutionTime: number
}

export interface PerformanceSummary {
  totalExecutions: number
  successfulExecutions: number
  failureRate: number
  averageExecutionTime: number
  patternsDetected: number
  learningsGenerated: number
  topLearnings: CapabilityLearning[]
}

export interface MetricsExport {
  metrics: CapabilityMetricData[]
  learnings: CapabilityLearning[]
  patterns: PatternData[]
  generatedAt: number
}

// Global metrics instance
export const globalMetricsCollector = new MetricsCollector()
