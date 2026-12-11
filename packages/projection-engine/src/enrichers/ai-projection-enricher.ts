// ═══════════════════════════════════════════════════════════════════════════════
// AI Projection Enricher
//
// Enriches canonical entities with AI-generated insights from the
// ai_entity_projection table. This is the bridge between business truth
// (Canonical Spine) and AI insights (what MIGHT BE / WHAT TO DO).
//
// Ownership: packages/projection-engine
// Consumers: ProjectionEngine.compose()
// ═══════════════════════════════════════════════════════════════════════════════

import type { LegacyProjectionRequest, SpineEntity } from "../types";

/**
 * AI Projection fields — stored in ai_entity_projection table,
 * cross-linked to canonical entities via entity_id + entity_type.
 *
 * These fields are NEVER in the canonical spine. They are always
 * in the projection table and projected at render time.
 */
export interface AIProjection {
  // Identity
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;

  // Health & Risk
  health_score: number | null;
  health_trend: "improving" | "stable" | "declining" | null;
  health_drivers: Array<{
    factor: string;
    impact: "positive" | "negative";
    direction: "up" | "down" | "stable";
  }> | null;
  risk_score: number | null;
  risk_factors: Array<{
    factor: string;
    severity: "low" | "medium" | "high" | "critical";
    evidence: string;
  }> | null;
  risk_escalation: "none" | "watch" | "alert" | "critical" | null;

  // Prediction
  predicted_outcome: string | null;
  predicted_probability: number | null;
  predicted_value: number | null;
  predicted_date: string | null;
  prediction_model: string | null;
  prediction_confidence: number | null;

  // Recommendation
  next_best_action: string | null;
  action_priority: "urgent" | "high" | "medium" | "low" | null;
  action_deadline: string | null;
  action_rationale: string | null;

  // Context Assembly
  ai_summary: string | null;
  ai_briefing: string | null;
  relevant_history: Array<{
    event: string;
    date: string;
    relevance: string;
  }> | null;
  similar_entities: Array<{
    entity_type: string;
    entity_id: string;
    similarity: number;
    reason: string;
  }> | null;
  cross_domain_impact: Array<{
    domain: string;
    impact: string;
    severity: "low" | "medium" | "high" | "critical";
  }> | null;

  // Scoring
  engagement_score: number | null;
  momentum_score: number | null;
  value_score: number | null;
  composite_score: number | null;

  // Audit
  projected_at: string;
  expires_at: string | null;
  model_version: string | null;
}

/**
 * AI Projection Enricher — fetches AI projections for entities
 * and merges them into the canonical entity shapes.
 */
export class AIProjectionEnricher {
  private env: any;

  constructor(env: any) {
    this.env = env;
  }

  /**
   * Enrich a list of canonical entities with their AI projections.
   * Returns a map of entity_id → AIProjection.
   */
  async enrich(
    entities: SpineEntity[],
    request: LegacyProjectionRequest
  ): Promise<Map<string, AIProjection>> {
    const projections = new Map<string, AIProjection>();

    if (!entities.length) return projections;

    // Group entities by type for batch fetch
    const byType = new Map<string, string[]>();
    for (const entity of entities) {
      const type = entity.entity_type;
      const id = entity.id;
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type)!.push(id);
    }

    // Fetch projections in parallel by entity type
    const fetches: Promise<void>[] = [];
    for (const [entityType, entityIds] of byType) {
      fetches.push(
        this.fetchProjectionsByType(request.tenant_id, entityType, entityIds, projections)
      );
    }

    await Promise.all(fetches);

    return projections;
  }

  /**
   * Fetch AI projections for a batch of entities of the same type.
   */
  private async fetchProjectionsByType(
    tenantId: string,
    entityType: string,
    entityIds: string[],
    projections: Map<string, AIProjection>
  ): Promise<void> {
    try {
      // Query ai_entity_projection table for this batch
      const placeholders = entityIds.map(() => "?").join(",");
      const query = `
        SELECT * FROM ai_entity_projection
        WHERE tenant_id = ?
          AND entity_type = ?
          AND entity_id IN (${placeholders})
          AND (expires_at IS NULL OR expires_at > datetime('now'))
      `;

      const result = await this.env.CANONICAL_SPINE_DB.prepare(query)
        .bind(tenantId, entityType, ...entityIds)
        .all();

      if (result.results) {
        for (const row of result.results) {
          const projection = this.rowToProjection(row);
          projections.set(`${projection.entity_type}:${projection.entity_id}`, projection);
        }
      }
    } catch (error) {
      // If table doesn't exist or query fails, return empty projections
      // This allows the system to work without AI projections
      console.warn(`AI projection fetch failed for ${entityType}:`, error);
    }
  }

  /**
   * Fetch a single AI projection by entity type and ID.
   */
  async fetchOne(
    tenantId: string,
    entityType: string,
    entityId: string
  ): Promise<AIProjection | null> {
    try {
      const query = `
        SELECT * FROM ai_entity_projection
        WHERE tenant_id = ?
          AND entity_type = ?
          AND entity_id = ?
          AND (expires_at IS NULL OR expires_at > datetime('now'))
      `;

      const result = await this.env.CANONICAL_SPINE_DB.prepare(query)
        .bind(tenantId, entityType, entityId)
        .first();

      if (result) {
        return this.rowToProjection(result);
      }
    } catch (error) {
      console.warn(`AI projection fetch failed for ${entityType}:${entityId}:`, error);
    }

    return null;
  }

  /**
   * Write or update an AI projection.
   */
  async upsert(projection: Omit<AIProjection, "id" | "projected_at">): Promise<void> {
    const id = crypto.randomUUID();
    const projectedAt = new Date().toISOString();

    const query = `
      INSERT INTO ai_entity_projection (
        id, tenant_id, entity_type, entity_id,
        health_score, health_trend, health_drivers,
        risk_score, risk_factors, risk_escalation,
        predicted_outcome, predicted_probability, predicted_value,
        predicted_date, prediction_model, prediction_confidence,
        next_best_action, action_priority, action_deadline, action_rationale,
        ai_summary, ai_briefing, relevant_history, similar_entities,
        cross_domain_impact,
        engagement_score, momentum_score, value_score, composite_score,
        projected_at, expires_at, model_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id, entity_type, entity_id) DO UPDATE SET
        health_score = excluded.health_score,
        health_trend = excluded.health_trend,
        health_drivers = excluded.health_drivers,
        risk_score = excluded.risk_score,
        risk_factors = excluded.risk_factors,
        risk_escalation = excluded.risk_escalation,
        predicted_outcome = excluded.predicted_outcome,
        predicted_probability = excluded.predicted_probability,
        predicted_value = excluded.predicted_value,
        predicted_date = excluded.predicted_date,
        prediction_model = excluded.prediction_model,
        prediction_confidence = excluded.prediction_confidence,
        next_best_action = excluded.next_best_action,
        action_priority = excluded.action_priority,
        action_deadline = excluded.action_deadline,
        action_rationale = excluded.action_rationale,
        ai_summary = excluded.ai_summary,
        ai_briefing = excluded.ai_briefing,
        relevant_history = excluded.relevant_history,
        similar_entities = excluded.similar_entities,
        cross_domain_impact = excluded.cross_domain_impact,
        engagement_score = excluded.engagement_score,
        momentum_score = excluded.momentum_score,
        value_score = excluded.value_score,
        composite_score = excluded.composite_score,
        projected_at = excluded.projected_at,
        expires_at = excluded.expires_at,
        model_version = excluded.model_version
    `;

    await this.env.CANONICAL_SPINE_DB.prepare(query)
      .bind(
        id,
        projection.tenant_id,
        projection.entity_type,
        projection.entity_id,
        projection.health_score,
        projection.health_trend,
        JSON.stringify(projection.health_drivers),
        projection.risk_score,
        JSON.stringify(projection.risk_factors),
        projection.risk_escalation,
        projection.predicted_outcome,
        projection.predicted_probability,
        projection.predicted_value,
        projection.predicted_date,
        projection.prediction_model,
        projection.prediction_confidence,
        projection.next_best_action,
        projection.action_priority,
        projection.action_deadline,
        projection.action_rationale,
        projection.ai_summary,
        projection.ai_briefing,
        JSON.stringify(projection.relevant_history),
        JSON.stringify(projection.similar_entities),
        JSON.stringify(projection.cross_domain_impact),
        projection.engagement_score,
        projection.momentum_score,
        projection.value_score,
        projection.composite_score,
        projectedAt,
        projection.expires_at,
        projection.model_version
      )
      .run();
  }

  /**
   * Merge AI projection fields into a canonical entity.
   * The entity gets a new `ai` field containing the projection.
   */
  mergeIntoEntity(
    entity: SpineEntity,
    projection: AIProjection | null
  ): SpineEntity & { ai: AIProjection | null } {
    return {
      ...entity,
      ai: projection,
    };
  }

  /**
   * Convert a D1 row to an AIProjection.
   */
  private rowToProjection(row: any): AIProjection {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      health_score: row.health_score,
      health_trend: row.health_trend,
      health_drivers: this.parseJson(row.health_drivers),
      risk_score: row.risk_score,
      risk_factors: this.parseJson(row.risk_factors),
      risk_escalation: row.risk_escalation,
      predicted_outcome: row.predicted_outcome,
      predicted_probability: row.predicted_probability,
      predicted_value: row.predicted_value,
      predicted_date: row.predicted_date,
      prediction_model: row.prediction_model,
      prediction_confidence: row.prediction_confidence,
      next_best_action: row.next_best_action,
      action_priority: row.action_priority,
      action_deadline: row.action_deadline,
      action_rationale: row.action_rationale,
      ai_summary: row.ai_summary,
      ai_briefing: row.ai_briefing,
      relevant_history: this.parseJson(row.relevant_history),
      similar_entities: this.parseJson(row.similar_entities),
      cross_domain_impact: this.parseJson(row.cross_domain_impact),
      engagement_score: row.engagement_score,
      momentum_score: row.momentum_score,
      value_score: row.value_score,
      composite_score: row.composite_score,
      projected_at: row.projected_at,
      expires_at: row.expires_at,
      model_version: row.model_version,
    };
  }

  private parseJson(value: any): any {
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    }
    return value;
  }
}
