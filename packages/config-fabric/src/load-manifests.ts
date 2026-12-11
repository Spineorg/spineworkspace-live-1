import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";

import type { FabricManifest } from "./manifest-envelope.ts";

export type LoadedManifest = {
  file: string;
  relativePath: string;
  raw: unknown;
  manifest?: FabricManifest;
};

export function findFabricManifestRoot(configRoot: string): string {
  const dir = join(configRoot, "config", "fabric", "manifests");
  if (!existsSync(dir)) {
    throw new Error(`Fabric manifest directory missing: ${dir}`);
  }
  return dir;
}

function walkYamlFiles(dir: string, base: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkYamlFiles(full, base));
    } else if (entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))) {
      files.push(full);
    }
  }
  return files.sort();
}

export function loadManifestFiles(configRoot: string): LoadedManifest[] {
  const root = findFabricManifestRoot(configRoot);
  const paths = walkYamlFiles(root, root);
  return paths.map((file) => {
    const relativePath = file.slice(configRoot.length + 1);
    const raw = parseYaml(readFileSync(file, "utf8"));
    return { file, relativePath, raw };
  });
}
