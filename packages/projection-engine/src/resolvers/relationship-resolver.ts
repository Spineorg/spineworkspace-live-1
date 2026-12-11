import type { LegacyProjectionRequest } from "../types";

/**
 * Relationship Resolver — Builds the relationship graph from Spine entities.
 *
 * Sources of relationships:
 * 1. Explicit Spine relationships (account-person, person-activity, etc.)
 * 2. Knowledge-derived relationships (topic co-occurrence, entity references)
 * 3. Signal-derived relationships (alerts linking entities)
 */
export class RelationshipResolver {
  constructor(_env: any) {}

  async resolve(entities: any[], _request: LegacyProjectionRequest): Promise<any[]> {
    if (entities.length === 0) return [];

    const relationships: any[] = [];

    // 1. Build entity-to-entity relationships from Spine
    const spineRels = this.buildSpineRelationships(entities);
    relationships.push(...spineRels);

    // TODO: knowledge-derived relationships (IQ Hub) and signal-derived
    // relationships (Intelligence) are not queried yet.

    return relationships;
  }

  private buildSpineRelationships(entities: any[]): any[] {
    const rels: any[] = [];

    // Map entities by ID for quick lookup
    const entityMap = new Map(entities.map((e) => [e.id, e]));

    // Build relationships from entity metadata references
    for (const entity of entities) {
      // Check for parent/child relationships in metadata
      if (entity.metadata?.parent_id && entityMap.has(entity.metadata.parent_id)) {
        rels.push({
          source_entity_id: entity.metadata.parent_id,
          target_entity_id: entity.id,
          relationship_type: "parent_child",
          strength: 1.0,
          source: "spine",
        });
      }

      // Check for owner relationships
      if (entity.metadata?.owner_id && entityMap.has(entity.metadata.owner_id)) {
        rels.push({
          source_entity_id: entity.metadata.owner_id,
          target_entity_id: entity.id,
          relationship_type: "owns",
          strength: 0.8,
          source: "spine",
        });
      }

      // Check for account-person relationships
      if (entity.entity_type === "person" && entity.metadata?.account_id) {
        const accountId = entity.metadata.account_id;
        if (entityMap.has(accountId)) {
          rels.push({
            source_entity_id: accountId,
            target_entity_id: entity.id,
            relationship_type: "belongs_to",
            strength: 0.9,
            source: "spine",
          });
        }
      }
    }

    return rels;
  }
}
