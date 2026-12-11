import { FabricValidationError, type FabricValidationIssue } from "./errors.ts";
import {
  isSecretRefShape,
  kindSpecSchemas,
  manifestEnvelopeSchema,
  type FabricManifest,
} from "./manifest-envelope.ts";
import type { LoadedManifest } from "./load-manifests.ts";

const REF_SUFFIXES = ["Ref", "Refs", "ref", "refs"] as const;

const FORBIDDEN_SECRET_KEYS = new Set([
  "secret",
  "apiKey",
  "api_key",
  "token",
  "password",
  "privateKey",
  "private_key",
  "clientSecret",
  "client_secret",
]);

function manifestKey(m: FabricManifest): string {
  return `${m.kind}/${m.metadata.id}`;
}

const BOOTSTRAP_MANIFEST_PREFIX = "config/fabric/manifests/";

function isBootstrapFabricManifest(relativePath: string): boolean {
  return relativePath.replace(/\\/g, "/").includes(BOOTSTRAP_MANIFEST_PREFIX);
}

/** Discovery-owned kinds must not appear in Bootstrap Fabric tree (doctrine). */
const DISCOVERY_ONLY_KINDS = new Set(["Connector", "MCPServer"]);

/** Tenant view lane owns these; they belong in config/fabric/views/ (ADR-2026-11-05-01). */
const TENANT_VIEW_LANE_KINDS = new Set(["ConfigurationView"]);

function validateBootstrapFabricRules(
  file: string,
  relativePath: string,
  manifest: FabricManifest,
  issues: FabricValidationIssue[]
): void {
  if (!isBootstrapFabricManifest(relativePath)) return;

  if (DISCOVERY_ONLY_KINDS.has(manifest.kind)) {
    issues.push({
      file,
      kind: manifest.kind,
      id: manifest.metadata.id,
      path: "kind",
      reason:
        "Connector/MCPServer manifests belong to Discovery Fabric (host-derived), not Bootstrap Fabric",
    });
  }

  if (TENANT_VIEW_LANE_KINDS.has(manifest.kind)) {
    issues.push({
      file,
      kind: manifest.kind,
      id: manifest.metadata.id,
      path: "kind",
      reason:
        "ConfigurationView manifests belong to the tenant view lane (config/fabric/views/), not Bootstrap Fabric",
    });
  }

  if (manifest.kind === "Capability") {
    const providerRefs = manifest.spec.providerRefs;
    if (Array.isArray(providerRefs) && providerRefs.length > 0) {
      issues.push({
        file,
        kind: manifest.kind,
        id: manifest.metadata.id,
        path: "spec.providerRefs",
        reason:
          "hardcoded provider/connector bindings are banned in Bootstrap Fabric; use Discovery Fabric + Spine activation",
      });
    }
  }
}

function collectRefStrings(spec: Record<string, unknown>, path = "spec"): string[] {
  const refs: string[] = [];
  for (const [key, value] of Object.entries(spec)) {
    const childPath = `${path}.${key}`;
    if (REF_SUFFIXES.some((s) => key.endsWith(s)) || key === "extends") {
      if (typeof value === "string") refs.push(value);
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string") refs.push(item);
        }
      }
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      refs.push(...collectRefStrings(value as Record<string, unknown>, childPath));
    }
  }
  return refs;
}

function scanEmbeddedSecrets(
  value: unknown,
  file: string,
  kind: string,
  id: string,
  path: string,
  issues: FabricValidationIssue[]
): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanEmbeddedSecrets(item, file, kind, id, `${path}[${i}]`, issues));
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const [key, child] of Object.entries(obj)) {
    const childPath = `${path}.${key}`;
    if (FORBIDDEN_SECRET_KEYS.has(key) && typeof child === "string" && child.length > 0) {
      if (!isSecretRefShape(child)) {
        issues.push({
          file,
          kind,
          id,
          path: childPath,
          reason: "embedded secret value forbidden; use secretRef object",
        });
      }
    }
    if (key === "secretRef" && typeof child === "string" && child.length > 0) {
      // allowed shape at leaf
    } else {
      scanEmbeddedSecrets(child, file, kind, id, childPath, issues);
    }
  }
}

function validateHostTemplate(
  template: string,
  file: string,
  kind: string,
  id: string,
  path: string,
  issues: FabricValidationIssue[]
): void {
  if (!template.includes("${") && !/^[a-z0-9.*-]+$/i.test(template.replace(/\./g, ""))) {
    issues.push({
      file,
      kind,
      id,
      path,
      reason: "host template must use ${domain.root} / ${env.deploy} or be a valid hostname pattern",
    });
  }
}

function detectCycles(extendsGraph: Map<string, string[]>, issues: FabricValidationIssue[]): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (node: string, stack: string[]): void => {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      issues.push({
        file: "(extends)",
        path: "extends",
        reason: `cyclic extends: ${[...stack, node].join(" → ")}`,
      });
      return;
    }
    visiting.add(node);
    const next = extendsGraph.get(node) ?? [];
    for (const ext of next) {
      dfs(ext, [...stack, node]);
    }
    visiting.delete(node);
    visited.add(node);
  };

  for (const node of extendsGraph.keys()) {
    dfs(node, []);
  }
}

export function validateManifests(loaded: LoadedManifest[]): FabricManifest[] {
  const issues: FabricValidationIssue[] = [];
  const parsed: Array<{ file: string; manifest: FabricManifest }> = [];

  for (const entry of loaded) {
    const { relativePath, raw } = entry;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      issues.push({
        file: relativePath,
        path: "(root)",
        reason: "malformed YAML: expected mapping",
      });
      continue;
    }

    const envelope = manifestEnvelopeSchema.safeParse(raw);
    if (!envelope.success) {
      for (const err of envelope.error.issues) {
        issues.push({
          file: relativePath,
          path: err.path.join(".") || "(root)",
          reason: err.message,
        });
      }
      continue;
    }

    const manifest = envelope.data;
    const specSchema = kindSpecSchemas[manifest.kind];
    if (!specSchema) {
      issues.push({
        file: relativePath,
        kind: manifest.kind,
        id: manifest.metadata.id,
        path: "kind",
        reason: "unsupported kind",
      });
      continue;
    }

    const specResult = specSchema.safeParse(manifest.spec);
    if (!specResult.success) {
      for (const err of specResult.error.issues) {
        issues.push({
          file: relativePath,
          kind: manifest.kind,
          id: manifest.metadata.id,
          path: `spec.${err.path.join(".")}`,
          reason: err.message,
        });
      }
      continue;
    }

    scanEmbeddedSecrets(manifest.spec, relativePath, manifest.kind, manifest.metadata.id, "spec", issues);

    if (manifest.kind === "Service" && typeof manifest.spec.hostTemplate === "string") {
      validateHostTemplate(
        manifest.spec.hostTemplate,
        relativePath,
        manifest.kind,
        manifest.metadata.id,
        "spec.hostTemplate",
        issues
      );
    }
    if (manifest.kind === "Route" && typeof manifest.spec.hostTemplate === "string") {
      validateHostTemplate(
        manifest.spec.hostTemplate,
        relativePath,
        manifest.kind,
        manifest.metadata.id,
        "spec.hostTemplate",
        issues
      );
    }

    validateBootstrapFabricRules(relativePath, relativePath, manifest, issues);
    parsed.push({ file: relativePath, manifest });
  }

  const idIndex = new Map<string, string>();
  for (const { file, manifest } of parsed) {
    const key = manifestKey(manifest);
    const prior = idIndex.get(key);
    if (prior) {
      issues.push({
        file,
        kind: manifest.kind,
        id: manifest.metadata.id,
        path: "metadata.id",
        reason: `duplicate id (also in ${prior})`,
      });
    } else {
      idIndex.set(key, file);
    }
  }

  const extendsGraph = new Map<string, string[]>();
  for (const { manifest } of parsed) {
    if (manifest.extends?.length) {
      extendsGraph.set(manifestKey(manifest), manifest.extends);
    }
  }
  detectCycles(extendsGraph, issues);

  const refIndex = new Set<string>();
  for (const { manifest } of parsed) {
    const key = manifestKey(manifest);
    refIndex.add(key);
    refIndex.add(manifest.metadata.id);
    if (manifest.kind === "Policy") {
      refIndex.add(`governance/${manifest.metadata.id}`);
    }
  }

  const refExists = (ref: string): boolean => {
    if (refIndex.has(ref)) return true;
    const parts = ref.split("/");
    if (parts.length === 2) {
      const kindGuess = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
      if (refIndex.has(`${kindGuess}/${parts[1]}`)) return true;
    }
    return false;
  };

  for (const { file, manifest } of parsed) {
    const refs = collectRefStrings(manifest.spec);
    if (manifest.extends) {
      for (const ext of manifest.extends) {
        if (!refExists(ext)) {
          issues.push({
            file,
            kind: manifest.kind,
            id: manifest.metadata.id,
            path: "extends",
            reason: `reference not found: ${ext}`,
          });
        }
      }
    }
    for (const ref of refs) {
      if (ref.includes("${")) continue;
      if (!refExists(ref)) {
        issues.push({
          file,
          kind: manifest.kind,
          id: manifest.metadata.id,
          path: "spec (reference)",
          reason: `reference not found: ${ref}`,
        });
      }
    }
  }

  const routePatterns = new Map<string, string>();
  for (const { file, manifest } of parsed) {
    if (manifest.kind !== "Route") continue;
    const pattern = manifest.spec.pattern as string;
    const prior = routePatterns.get(pattern);
    if (prior) {
      issues.push({
        file,
        kind: manifest.kind,
        id: manifest.metadata.id,
        path: "spec.pattern",
        reason: `duplicate/conflicting route pattern (also in ${prior})`,
      });
    } else {
      routePatterns.set(pattern, file);
    }
  }

  if (issues.length > 0) {
    throw new FabricValidationError(issues);
  }

  return parsed.map((p) => p.manifest);
}
