import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";

import { validateHostManifest } from "./validate-discovery.ts";
import type { HostManifest } from "./schemas/host-manifest.ts";

export function findHostManifestRoot(configRoot: string): string {
  return join(configRoot, "config", "fabric", "discovery", "host-manifests");
}

export function loadHostManifestById(configRoot: string, hostManifestId: string): HostManifest {
  const root = findHostManifestRoot(configRoot);
  if (!existsSync(root)) {
    throw new Error(`Host manifest directory missing: ${root}`);
  }

  const files = readdirSync(root).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"));
  for (const file of files) {
    const raw = parseYaml(readFileSync(join(root, file), "utf8"));
    const manifest = validateHostManifest(raw);
    if (manifest.metadata.id === hostManifestId) {
      return manifest;
    }
  }

  throw new Error(`HostManifest not found for id=${hostManifestId}`);
}
