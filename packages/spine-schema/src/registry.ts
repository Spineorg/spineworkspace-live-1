// packages/spine-schema/src/registry.ts

import { ROOT_CONCEPTS, type RootConcept } from "./entities.js";
import { assertCanonicalEntityAdmission, isCanonicalEntity } from "./entity-policy.js";
import type { FieldDefinition, FieldSemantics } from "./field-semantics.js";
import type { CanonicalObjectDefinition } from "./object-kind.js";
import type { WorkbenchDefinition, WorkbenchId } from "./workbenches.js";
import { WORKBENCH_DEFINITIONS } from "./workbenches.js";

export interface ResolvedField {
  definition: FieldDefinition;
}

export interface ResolvedWorkbench {
  workbench: WorkbenchId;
  entityTypes: RootConcept[];
  capabilities: WorkbenchDefinition["capabilities"];
  fieldsByEntity: Record<string, ResolvedField[]>;
}

const FIELD_DEFINITIONS: FieldDefinition[] = [];
const CANONICAL_OBJECTS = new Map<string, CanonicalObjectDefinition>(
  Object.values(ROOT_CONCEPTS).map((definition) => [definition.id, definition])
);

function isRootConcept(entityType: string): entityType is RootConcept {
  return Object.prototype.hasOwnProperty.call(ROOT_CONCEPTS, entityType);
}

export function registerField(definition: FieldDefinition): void {
  FIELD_DEFINITIONS.push(definition);
}

/**
 * Registers every canonical object definition while admitting only durable
 * lifecycle entities to the entity registry.
 */
export function registerCanonicalObject(definition: CanonicalObjectDefinition): void {
  assertCanonicalEntityAdmission(definition);
  CANONICAL_OBJECTS.set(definition.id, definition);
}

export function getCanonicalObject(id: string): CanonicalObjectDefinition | undefined {
  return CANONICAL_OBJECTS.get(id);
}

export function getCanonicalEntities(): CanonicalObjectDefinition[] {
  return [...CANONICAL_OBJECTS.values()].filter(isCanonicalEntity);
}

export function getFieldsForEntity(entityType: RootConcept): ResolvedField[] {
  return FIELD_DEFINITIONS.filter((field) => field.entity_type === entityType).map((field) => ({
    definition: field,
  }));
}

export function getWorkbenches(): ResolvedWorkbench[] {
  return WORKBENCH_DEFINITIONS.map((workbench) => {
    const entityTypes = workbench.entities.filter(isRootConcept);

    return {
      ...workbench,
      entityTypes,
      fieldsByEntity: entityTypes.reduce<Record<string, ResolvedField[]>>((acc, entityType) => {
        acc[entityType] = getFieldsForEntity(entityType);
        return acc;
      }, {}),
    };
  });
}

export function getWorkbench(workbenchId: WorkbenchId): ResolvedWorkbench | undefined {
  return getWorkbenches().find((workbench) => workbench.workbench === workbenchId);
}

export function getFieldSemantics(
  fieldId: string,
  entityType: RootConcept
): FieldSemantics | undefined {
  const field = FIELD_DEFINITIONS.find(
    (item) => item.entity_type === entityType && item.field.id === fieldId
  );
  return field?.field;
}
