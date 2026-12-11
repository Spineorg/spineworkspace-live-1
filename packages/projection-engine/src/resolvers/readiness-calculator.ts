import type { LegacyProjectionRequest } from "../types";

/**
 * Readiness Calculator — Computes department operational readiness from Spine state.
 *
 * Readiness is a composite metric: coverage × completeness × freshness × confidence.
 */
export class ReadinessCalculator {
  constructor(_env: any) {}

  async calculate(
    entities: any[],
    _signals: any[],
    request: LegacyProjectionRequest
  ): Promise<any> {
    const department = request.department;

    // Calculate readiness buckets per capability
    const buckets = await this.calculateBuckets(entities, department);

    // Overall score is weighted average
    const overallScore = buckets.reduce((sum, b) => sum + b.score, 0) / Math.max(buckets.length, 1);

    // Overall state derived from score
    let overallState: "off" | "adding" | "seeded" | "live";
    if (overallScore === 0) overallState = "off";
    else if (overallScore < 0.3) overallState = "adding";
    else if (overallScore < 0.7) overallState = "seeded";
    else overallState = "live";

    return {
      department,
      overall_score: overallScore,
      overall_state: overallState,
      buckets,
      calculated_at: new Date().toISOString(),
    };
  }

  private async calculateBuckets(entities: any[], _department: string): Promise<any[]> {
    const buckets: any[] = [];

    const requiredTypes = ["account", "person", "task", "activity", "document", "event"];

    for (const entityType of requiredTypes) {
      const count = entities.filter((e) => e.entity_type === entityType).length;
      const coverage = count > 0 ? 1 : 0;
      const completeness = this.estimateCompleteness(
        entities.filter((e) => e.entity_type === entityType)
      );
      const freshness = this.estimateFreshness(
        entities.filter((e) => e.entity_type === entityType)
      );
      const score = coverage * 0.3 + completeness * 0.4 + freshness * 0.3;
      const state = score === 0 ? "off" : score < 0.3 ? "adding" : score < 0.7 ? "seeded" : "live";

      buckets.push({
        capability: entityType,
        state,
        score,
        coverage,
        completeness,
        freshness,
        confidence: 0.8,
        blockers: count === 0 ? [`No ${entityType} entities in Spine`] : [],
      });
    }

    return buckets;
  }

  private estimateCompleteness(entities: any[]): number {
    if (entities.length === 0) return 0;
    // Check how many have required fields filled
    let filled = 0;
    let total = 0;
    for (const entity of entities) {
      total += 3; // name, status, metadata
      if (entity.name) filled++;
      if (entity.status) filled++;
      if (entity.metadata && Object.keys(entity.metadata).length > 0) filled++;
    }
    return total > 0 ? filled / total : 0;
  }

  private estimateFreshness(entities: any[]): number {
    if (entities.length === 0) return 0;
    const now = Date.now();
    let freshCount = 0;
    for (const entity of entities) {
      const updatedAt = new Date(entity.updated_at || entity.created_at).getTime();
      const daysSince = (now - updatedAt) / (1000 * 60 * 60 * 24);
      if (daysSince < 7) freshCount++;
    }
    return freshCount / entities.length;
  }
}
