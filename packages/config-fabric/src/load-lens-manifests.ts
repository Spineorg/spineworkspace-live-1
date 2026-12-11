import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";
import { z } from "zod";

import type { LensIndexEntry } from "./load-effective-config.ts";

const lensManifestSchema = z
  .object({
    apiVersion: z.literal("spineworkspace.io/v1"),
    kind: z.literal("Lens"),
    metadata: z.object({
      id: z.string().min(1),
      version: z.string().optional(),
    }),
    spec: z.object({
      label: z.string().min(1),
      projectionId: z.string().min(1),
      hostTemplate: z.string().min(1),
      descopeFlowRef: z.string().optional(),
    }),
  })
  .strict();

export type LoadedLensManifest = {
  relativePath: string;
  entry: LensIndexEntry;
};

export function findLensManifestRoot(configRoot: string): string {
  return join(configRoot, "config", "fabric", "lenses");
}

export function loadLensManifestFiles(configRoot: string): LoadedLensManifest[] {
  const root = findLensManifestRoot(configRoot);
  if (!existsSync(root)) {
    return [];
  }
  const files = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isFile() && (e.name.endsWith(".yaml") || e.name.endsWith(".yml")))
    .map((e) => join(root, e.name))
    .sort();

  const out: LoadedLensManifest[] = [];
  for (const file of files) {
    const raw = parseYaml(readFileSync(file, "utf8"));
    const parsed = lensManifestSchema.parse(raw);
    const relativePath = file.slice(configRoot.length + 1);
    out.push({
      relativePath,
      entry: {
        label: parsed.spec.label,
        projectionId: parsed.spec.projectionId,
        hostTemplate: parsed.spec.hostTemplate,
        descopeFlowRef: parsed.spec.descopeFlowRef,
      },
    });
  }
  return out;
}

export function lensIndexFromManifests(manifests: LoadedLensManifest[]): Record<string, LensIndexEntry> {
  const index: Record<string, LensIndexEntry> = {};
  for (const m of manifests) {
    index[m.entry.label] = m.entry;
  }
  return index;
}
