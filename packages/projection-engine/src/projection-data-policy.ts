import type {
  Capability,
  KnowledgeContext,
  MemoryRecord,
  Relationship,
  Signal,
  SpineEntity,
} from "./types";
import type {
  ProjectionContextLimits,
  ProjectionProfileFieldPolicy,
} from "@spineworkspace/workbench-config";

export interface ProjectionDataInput {
  entities: SpineEntity[];
  relationships: Relationship[];
  signals: Signal[];
  capabilities: Capability[];
  memory: MemoryRecord[];
  knowledge: KnowledgeContext;
}

export interface ProjectionDataPolicy {
  fieldPolicy: ProjectionProfileFieldPolicy;
  contextLimits: ProjectionContextLimits;
  activeEntityId: string | null;
  permittedCapabilities: string[];
}

export interface ProjectionDataResult extends ProjectionDataInput {}

export function applyProjectionDataPolicy(
  input: ProjectionDataInput,
  policy: ProjectionDataPolicy
): ProjectionDataResult {
  const entities = input.entities
    .slice(0, policy.contextLimits.maxEntities)
    .map((entity) => redactEntity(entity, policy.fieldPolicy, policy.contextLimits.maxFields));
  const entityIds = new Set(entities.map((entity) => entity.id));
  const relationships = limitRelationships(
    input.relationships.filter(
      (relationship) =>
        entityIds.has(relationship.source_entity_id) && entityIds.has(relationship.target_entity_id)
    ),
    entityIds,
    policy.activeEntityId,
    policy.contextLimits.relationshipDepth,
    policy.contextLimits.maxRelationships
  );
  const capabilities = input.capabilities.filter((capability) =>
    policy.permittedCapabilities.some((grant) => matchesCapability(grant, capability.id))
  );

  return enforceByteBudget(
    {
      entities,
      relationships,
      signals: [...input.signals],
      capabilities,
      memory: [...input.memory],
      knowledge: {
        topic_summaries: [...input.knowledge.topic_summaries],
        learnings: [...input.knowledge.learnings],
        recent_conversations: [...input.knowledge.recent_conversations],
        embeddings_available: input.knowledge.embeddings_available,
      },
    },
    policy.contextLimits.maxContextBytes
  );
}

export function projectionDataBytes(result: ProjectionDataResult): number {
  return new TextEncoder().encode(JSON.stringify(result)).byteLength;
}

function redactEntity(
  entity: SpineEntity,
  fieldPolicy: ProjectionProfileFieldPolicy,
  maxFields: number
): SpineEntity {
  const result: Record<string, unknown> = { id: entity.id, entity_type: entity.entity_type };
  let fieldCount = 0;
  const add = (key: string, value: unknown) => {
    if (value === undefined || fieldCount >= maxFields || !allowsPath(key, fieldPolicy)) return;
    const redacted = redactValue(
      value,
      key,
      fieldPolicy,
      () => fieldCount < maxFields,
      () => {
        fieldCount += 1;
      }
    );
    if (redacted !== undefined) result[key] = redacted;
  };

  add("name", entity.name);
  add("status", entity.status);
  add("source_tool", entity.source_tool);
  add("source_id", entity.source_id);
  add("tenant_id", entity.tenant_id);
  add("created_at", entity.created_at);
  add("updated_at", entity.updated_at);
  add("provenance", entity.provenance);
  add("metadata", entity.metadata);
  // The wire contract requires metadata to be a present record; redaction of an
  // empty metadata object must not remove the key.
  if (result.metadata === undefined) result.metadata = {};
  return result as unknown as SpineEntity;
}

function redactValue(
  value: unknown,
  path: string,
  policy: ProjectionProfileFieldPolicy,
  hasCapacity: () => boolean,
  consume: () => void
): unknown {
  if (value === null || typeof value !== "object") {
    if (!hasCapacity() || !allowsPath(path, policy)) return undefined;
    consume();
    return value;
  }
  if (Array.isArray(value)) {
    if (!hasCapacity() || !allowsPath(path, policy)) return undefined;
    consume();
    return value.map((item) => redactNestedSecrets(item, path, policy));
  }

  const result: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    if (!allowsPath(childPath, policy)) continue;
    const redacted = redactValue(nested, childPath, policy, hasCapacity, consume);
    if (redacted !== undefined) result[key] = redacted;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function redactNestedSecrets(
  value: unknown,
  path: string,
  policy: ProjectionProfileFieldPolicy
): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactNestedSecrets(item, path, policy));
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => allowsPath(`${path}.${key}`, policy))
      .map(([key, nested]) => [key, redactNestedSecrets(nested, `${path}.${key}`, policy)])
  );
}

function allowsPath(path: string, policy: ProjectionProfileFieldPolicy): boolean {
  const leaf = path.split(".").at(-1) ?? path;
  if (
    policy.deniedFieldIds.some(
      (denied) => denied === path || denied === leaf || path.startsWith(`${denied}.`)
    )
  ) {
    return false;
  }
  return policy.allowedFieldIds.some(
    (allowed) =>
      allowed === "*" ||
      allowed === path ||
      allowed === leaf ||
      allowed.startsWith(`${path}.`) ||
      path.startsWith(`${allowed}.`)
  );
}

function limitRelationships(
  relationships: Relationship[],
  entityIds: Set<string>,
  activeEntityId: string | null,
  maxDepth: number,
  maxRelationships: number
): Relationship[] {
  if (maxDepth <= 0 || maxRelationships <= 0 || entityIds.size === 0) return [];
  const seed =
    activeEntityId && entityIds.has(activeEntityId)
      ? activeEntityId
      : entityIds.values().next().value;
  if (!seed) return [];

  const selected: Relationship[] = [];
  const visited = new Set([seed]);
  let frontier = new Set([seed]);
  for (let depth = 0; depth < maxDepth && frontier.size > 0; depth += 1) {
    const next = new Set<string>();
    for (const relationship of relationships) {
      const touchesSource = frontier.has(relationship.source_entity_id);
      const touchesTarget = frontier.has(relationship.target_entity_id);
      if (!touchesSource && !touchesTarget) continue;
      if (!selected.includes(relationship)) selected.push(relationship);
      const adjacent = touchesSource
        ? relationship.target_entity_id
        : relationship.source_entity_id;
      if (!visited.has(adjacent)) next.add(adjacent);
      if (selected.length >= maxRelationships) return selected;
    }
    next.forEach((id) => visited.add(id));
    frontier = next;
  }
  return selected;
}

function matchesCapability(grant: string, capabilityId: string): boolean {
  if (grant === "*" || grant === capabilityId) return true;
  return grant.endsWith(".*") && capabilityId.startsWith(grant.slice(0, -1));
}

function enforceByteBudget(result: ProjectionDataResult, maxBytes: number): ProjectionDataResult {
  const entityIds = () => new Set(result.entities.map((entity) => entity.id));
  while (projectionDataBytes(result) > maxBytes) {
    if (result.memory.length > 0) result.memory.pop();
    else if (result.knowledge.recent_conversations.length > 0)
      result.knowledge.recent_conversations.pop();
    else if (result.knowledge.learnings.length > 0) result.knowledge.learnings.pop();
    else if (result.knowledge.topic_summaries.length > 0) result.knowledge.topic_summaries.pop();
    else if (result.signals.length > 0) result.signals.pop();
    else if (result.capabilities.length > 0) result.capabilities.pop();
    else if (result.relationships.length > 0) result.relationships.pop();
    else if (result.entities.length > 0) {
      result.entities.pop();
      const remaining = entityIds();
      result.relationships = result.relationships.filter(
        (relationship) =>
          remaining.has(relationship.source_entity_id) &&
          remaining.has(relationship.target_entity_id)
      );
    } else break;
  }
  return result;
}
