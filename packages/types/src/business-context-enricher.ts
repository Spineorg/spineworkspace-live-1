/**
 * Business Context Enricher
 *
 * Uses the Universal Semantic Field System to provide rich business context
 * for AI reasoning and decision-making. Transforms raw field values into
 * Business Context with provenance, temporal history, and semantic meaning.
 */

import type {
  SemanticFieldValue,
  TemporalValue,
  DerivedFieldDefinition,
  KPIDefinition,
  GoalDefinition,
} from "./merge-fields";
import {
  DERIVED_FIELD_REGISTRY,
  KPI_REGISTRY,
  calculateDerivedFields,
  calculateKPIContributions,
} from "./merge-fields";

/**
 * Enriched entity with full semantic context.
 */
export interface EnrichedEntity {
  /** The original entity data */
  entity: Record<string, unknown>;
  /** Provenance metadata for each field */
  provenance: Record<string, SemanticFieldValue>;
  /** Complete temporal history for all fields */
  history: Record<string, TemporalValue>;
  /** Derived business context fields */
  derived_fields: Record<string, unknown>;
  /** KPI contributions */
  kpi_contributions: Record<
    string,
    { value: number; target?: number; achievement_percentage?: number }
  >;
  /** Calculated business context scores */
  context_scores: {
    customer_health?: number;
    revenue_forecast?: number;
    win_probability?: number;
    churn_risk?: number;
    [key: string]: number | undefined;
  };
}

/**
 * Context enrichment options.
 */
export interface EnrichmentOptions {
  /** Tenant ID */
  tenant_id: string;
  /** Entity type */
  entity_type: string;
  /** Source system */
  source_system?: string;
  /** Include derived fields */
  include_derived?: boolean;
  /** Include KPI contributions */
  include_kpis?: boolean;
  /** Derived field registry override */
  derived_registry?: DerivedFieldDefinition[];
  /** KPI registry override */
  kpi_registry?: KPIDefinition[];
  /** Goal registry override */
  goal_registry?: GoalDefinition[];
}

/**
 * Enrich an entity with complete business context.
 *
 * Takes raw entity data (which may already have provenance and history)
 * and calculates all derived fields, KPI contributions, and context scores.
 */
export function enrichEntityWithContext(
  entity: Record<string, unknown>,
  provenance: Record<string, SemanticFieldValue> = {},
  history: Record<string, TemporalValue> = {},
  options: EnrichmentOptions
): EnrichedEntity {
  const {
    entity_type,
    include_derived = true,
    include_kpis = true,
    derived_registry = DERIVED_FIELD_REGISTRY,
    kpi_registry = KPI_REGISTRY,
  } = options;

  // Initialize enriched result
  const enriched: EnrichedEntity = {
    entity: { ...entity },
    provenance: { ...provenance },
    history: { ...history },
    derived_fields: {},
    kpi_contributions: {},
    context_scores: {},
  };

  // Calculate derived fields
  if (include_derived) {
    const derived = calculateDerivedFields(entity_type, entity, derived_registry);
    enriched.derived_fields = derived;

    // Extract context scores from derived fields
    if (typeof derived.customer_health === "number") {
      enriched.context_scores.customer_health = derived.customer_health;
    }
    if (typeof derived.revenue_forecast === "number") {
      enriched.context_scores.revenue_forecast = derived.revenue_forecast;
    }
    if (typeof derived.win_rate === "number") {
      enriched.context_scores.win_probability = derived.win_rate;
    }
    if (typeof derived.churn_risk === "number") {
      enriched.context_scores.churn_risk = derived.churn_risk;
    }
  }

  // Calculate KPI contributions
  if (include_kpis) {
    const rawContributions = calculateKPIContributions(entity, kpi_registry);
    for (const item of rawContributions) {
      enriched.kpi_contributions[item.kpi_id] = {
        value: item.contribution_value,
        target: item.target,
        achievement_percentage: item.achievement_percentage,
      };
    }
  }

  return enriched;
}

/**
 * Format business context for AI consumption.
 *
 * Formats the enriched entity into a clear, structured context string
 * that gives AI models immediate access to business facts, lineage, and confidence.
 */
export function formatBusinessContextForAI(enriched: EnrichedEntity): string {
  const sections: string[] = [];

  // Section 1: Core Facts with Confidence and Source
  const facts: string[] = [];
  for (const [key, value] of Object.entries(enriched.entity)) {
    if (key.startsWith("_") || value === undefined || value === null) continue;

    const prov = enriched.provenance[key];
    if (prov) {
      const conf = prov.confidence !== undefined ? Math.round(prov.confidence * 100) : 100;
      facts.push(
        `- **${key}**: ${JSON.stringify(value)} (source: ${prov.source_system}.${prov.source_field}, confidence: ${conf}%)`
      );
    } else {
      facts.push(`- **${key}**: ${JSON.stringify(value)}`);
    }
  }
  if (facts.length > 0) {
    sections.push(`### Business Facts\n${facts.join("\n")}`);
  }

  // Section 2: Calculated Context Scores
  const scores: string[] = [];
  for (const [scoreName, scoreValue] of Object.entries(enriched.context_scores)) {
    if (scoreValue !== undefined) {
      scores.push(`- **${formatScoreName(scoreName)}**: ${scoreValue}/100`);
    }
  }
  if (scores.length > 0) {
    sections.push(`### Context Scores\n${scores.join("\n")}`);
  }

  // Section 3: KPI Impact
  const kpis: string[] = [];
  for (const [kpiId, contribution] of Object.entries(enriched.kpi_contributions)) {
    kpis.push(`- Contributes **${contribution.value}** to **${formatKpiName(kpiId)}**`);
  }
  if (kpis.length > 0) {
    sections.push(`### KPI Contributions\n${kpis.join("\n")}`);
  }

  // Section 4: Notable History (changes in last 30 days)
  const historyItems: string[] = [];
  for (const [field, tempVal] of Object.entries(enriched.history)) {
    if (tempVal.valid_to) {
      historyItems.push(
        `- **${field}** changed from ${JSON.stringify(tempVal.value)} (source: ${tempVal.source_system})`
      );
    }
  }
  if (historyItems.length > 0) {
    sections.push(`### Recent Changes\n${historyItems.join("\n")}`);
  }

  return sections.join("\n\n");
}

function formatScoreName(name: string): string {
  return name
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function formatKpiName(id: string): string {
  return id
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
