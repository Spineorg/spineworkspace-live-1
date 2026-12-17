import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";

import { TOOL_CLASSIFICATION } from "./constants.ts";
import type { SemanticCapabilityMapping } from "./schemas/semantic-mapping.ts";

export type SemanticMapDocument = {
  mappings: Record<string, string>;
};

export function loadSemanticMap(configRoot: string, mapId = "platform-default"): SemanticMapDocument {
  const path = join(configRoot, "config", "fabric", "discovery", "semantic-maps", `${mapId}.yaml`);
  if (!existsSync(path)) {
    return { mappings: {} };
  }
  const raw = parseYaml(readFileSync(path, "utf8")) as SemanticMapDocument;
  return { mappings: raw?.mappings ?? {} };
}

export function normalizeImplementation(
  implementationId: string,
  implementationKind: SemanticCapabilityMapping["implementationKind"],
  semanticMap: SemanticMapDocument,
): SemanticCapabilityMapping {
  const semanticCapabilityId = semanticMap.mappings[implementationId];
  if (semanticCapabilityId) {
    return {
      implementationId,
      implementationKind,
      implementationName: implementationId,
      semanticCapabilityId,
      classification: TOOL_CLASSIFICATION.MAPPED,
      routable: false,
    };
  }
  return {
    implementationId,
    implementationKind,
    implementationName: implementationId,
    classification: TOOL_CLASSIFICATION.UNCLASSIFIED,
    routable: false,
  };
}
