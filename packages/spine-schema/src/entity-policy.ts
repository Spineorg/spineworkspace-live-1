import type { CanonicalObjectDefinition } from "./object-kind.js";

export function isCanonicalEntity(definition: CanonicalObjectDefinition): boolean {
  return definition.kind === "entity" && definition.hasDurableIdentity && definition.hasLifecycle;
}

export function assertCanonicalEntityAdmission(definition: CanonicalObjectDefinition): void {
  if (definition.kind === "entity" && !isCanonicalEntity(definition)) {
    throw new Error("Canonical entities require durable identity and lifecycle metadata");
  }
}
