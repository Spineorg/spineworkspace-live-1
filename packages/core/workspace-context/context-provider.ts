/**
 * Workspace Context Provider
 * Manages the current viewing context and enables proactive capability surfacing
 */

import { WorkspaceContext, ProactiveCapability, CompositeField } from "./types";
import { CapabilityRegistry } from "../capability-registry/registry";

export class WorkspaceContextManager {
  private context: WorkspaceContext;
  private registry: CapabilityRegistry;

  constructor(initialContext: Omit<WorkspaceContext, "last_action">, registry: CapabilityRegistry) {
    this.context = {
      ...initialContext,
      last_action: undefined,
    };
    this.registry = registry;
  }

  /**
   * Update the entity user is currently viewing
   * This triggers capability surfacing logic
   */
  setCurrentEntity(entityId: string, entityType: string): void {
    this.context.current_entity_id = entityId;
    this.context.current_entity_type = entityType;
    this.context.last_action = {
      timestamp: new Date().toISOString(),
      action_name: "view_entity",
      entity_id: entityId,
    };
    console.log(`[v0] Workspace context updated: viewing ${entityType}#${entityId}`);
  }

  /**
   * Record a capability execution action
   */
  recordCapabilityExecution(capabilityId: string, entityId: string): void {
    this.context.last_action = {
      timestamp: new Date().toISOString(),
      action_name: "execute_capability",
      entity_id: entityId,
      capability_id: capabilityId,
    };
  }

  /**
   * Get current workspace context
   */
  getContext(): WorkspaceContext {
    return { ...this.context };
  }

  /**
   * Surface proactive capabilities for current entity
   * Uses user role, entity type, and historical behavior
   */
  async getProactiveCapabilities(limit: number = 5): Promise<ProactiveCapability[]> {
    if (!this.context.current_entity_type) {
      return [];
    }

    // Get all capabilities available for this role
    const allCapabilities = this.registry.listAvailableFor(this.context.viewing_role);

    // Score each capability for relevance to current entity type
    const scoredCapabilities: ProactiveCapability[] = allCapabilities
      .map((cap) => this.scoreCapabilityRelevance(cap, this.context))
      .filter((cap) => cap.relevance_score > 0)
      .sort((a, b) => b.relevance_score - a.relevance_score)
      .slice(0, limit);

    return scoredCapabilities;
  }

  /**
   * Score a capability's relevance to current context
   */
  private scoreCapabilityRelevance(
    capability: any,
    context: WorkspaceContext
  ): ProactiveCapability {
    let score = 0;
    let reason = "";

    // Entity type matching (highest weight)
    if (capability.applicable_entities?.includes(context.current_entity_type)) {
      score += 40;
      reason = `Designed for ${context.current_entity_type}s`;
    }

    // Role matching
    if (capability.required_roles?.includes(context.viewing_role)) {
      score += 30;
      reason = `Available for your role (${context.viewing_role})`;
    }

    // Frequency heuristic (mock data; would come from metrics in production)
    const commonCapabilities = ["send_email", "create_task", "update_status", "mark_as_active"];
    if (commonCapabilities.includes(capability.id)) {
      score += 20;
      reason = `You execute this frequently`;
    }

    return {
      capability_id: capability.id,
      name: capability.name,
      description: capability.description,
      relevance_score: Math.min(100, score),
      relevance_reason: reason,
      suggested_inputs: this.generateSuggestedInputs(capability, context),
      quick_actions: (capability.estimated_duration_ms || 5000) < 2000,
      execution_time_estimate: capability.estimated_duration_ms || 1500,
      requires_approval: capability.requires_approval || false,
    };
  }

  /**
   * Pre-fill capability form with suggested values
   */
  private generateSuggestedInputs(capability: any, context: WorkspaceContext): Record<string, any> {
    const inputs: Record<string, any> = {};

    // Auto-populate entity reference
    if (context.current_entity_id) {
      inputs.entity_id = context.current_entity_id;
      inputs.entity_type = context.current_entity_type;
    }

    // Auto-populate user if capability needs it
    if (capability.input_schema?.properties?.assigned_to) {
      inputs.assigned_to = context.user_id;
    }

    return inputs;
  }

  /**
   * Compose fields from multiple sources
   * Returns unified view of a field across connected tools
   */
  async composeFieldFromSources(
    entityId: string,
    fieldName: string,
    sources: string[] // e.g., ["salesforce", "analytics", "contentful"]
  ): Promise<CompositeField> {
    // In production, this would fetch from actual connectors
    // For now, return mock composite data
    const compositeField: CompositeField = {
      field_id: `${entityId}_${fieldName}`,
      field_name: fieldName,
      display_label: this.humanizeFieldName(fieldName),
      values: sources.map((source) => ({
        source,
        source_type: "connector",
        value: this.getMockFieldValue(source, fieldName),
        confidence: 95,
        last_updated: new Date().toISOString(),
        data_type: this.inferDataType(source, fieldName),
      })),
      composition_rule: "merge",
    };

    return compositeField;
  }

  private humanizeFieldName(fieldName: string): string {
    return fieldName
      .replace(/_/g, " ")
      .split(" ")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  private getMockFieldValue(source: string, fieldName: string): any {
    const mockData: Record<string, Record<string, any>> = {
      salesforce: {
        email: "acme@example.com",
        phone: "+1-555-0100",
        website: "acme.com",
      },
      google_analytics: {
        website_visitors: 4221,
        monthly_pageviews: 12453,
        bounce_rate: 0.32,
      },
      contentful: {
        blog_posts: 12,
        featured_articles: ["Scaling React", "Enterprise SaaS"],
        last_published: "2025-02-28",
      },
    };

    return mockData[source]?.[fieldName] || `Data from ${source}`;
  }

  private inferDataType(source: string, fieldName: string): "string" | "number" | "date" | "array" {
    if (source === "google_analytics") return "number";
    if (fieldName.includes("date")) return "date";
    if (fieldName.includes("posts") || fieldName.includes("articles")) return "array";
    return "string";
  }
}

/**
 * React Hook: useWorkspaceContext
 * For use in React components
 */
export function createWorkspaceContextHook(manager: WorkspaceContextManager) {
  return function useWorkspaceContext() {
    return manager.getContext();
  };
}
