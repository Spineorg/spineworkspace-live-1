import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";

export type LoadedDiscoveryManifest = {
  file: string;
  relativePath: string;
  raw: unknown;
};

export function findDiscoveryManifestRoot(configRoot: string): string | null {
  const dir = join(configRoot, "config", "fabric", "discovery", "manifests");
  if (!existsSync(dir)) return null;
  return dir;
}

function walkYamlFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkYamlFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))) {
      files.push(full);
    }
  }
  return files.sort();
}

/** Discovery Fabric manifests (host-derived). Empty tree is valid — yields host_discovery_sha over empty set. */
export function loadDiscoveryManifestFiles(configRoot: string): LoadedDiscoveryManifest[] {
  const root = findDiscoveryManifestRoot(configRoot);
  if (!root) return [];

  const paths = walkYamlFiles(root);
  return paths.map((file) => {
    const relativePath = file.slice(configRoot.length + 1);
    const raw = parseYaml(readFileSync(file, "utf8"));
    return { file, relativePath, raw };
  });
}
