import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { FabricValidationError, type FabricValidationIssue } from "./errors.ts";
import {
  USER_PERMITTED_PATHS,
  VIEW_LOCKS_KEY,
  findSecretViolations,
  isValidConfigPath,
  levelPermissionViolations,
} from "./view-policy.ts";

export const CONFIGURATION_VIEW_LEVELS = ["base", "organization", "user"] as const;

export type ConfigurationViewLevel = (typeof CONFIGURATION_VIEW_LEVELS)[number];

/**
 * Authority vocabulary a view may never declare. A view decides what a scope sees,
 * never what it may do — grants, activation and roles stay Spine facts (ADR-2026-11-05-01).
 */
export const FORBIDDEN_VIEW_AUTHORITY_KEYS = [
  "grants",
  "roles",
  "authority",
  "activation",
  "entitlements",
  "permissions",
  "scopes",
] as const;

const forbiddenKeySet = new Set<string>(FORBIDDEN_VIEW_AUTHORITY_KEYS);

const scopeSchema = z
  .object({
    level: z.enum(CONFIGURATION_VIEW_LEVELS),
    organizationId: z.string().min(1).optional(),
    userId: z.string().min(1).optional(),
  })
  .strict();

const configurationViewSchema = z
  .object({
    apiVersion: z.literal("spineworkspace.io/v1"),
    kind: z.literal("ConfigurationView"),
    metadata: z
      .object({
        id: z
          .string()
          .min(1)
          .regex(/^[a-z0-9][a-z0-9.-]*$/, "metadata.id must be lowercase stable id"),
        version: z.string().optional(),
        owner: z.string().optional(),
        labels: z.record(z.string(), z.string()).optional(),
      })
      .strict(),
    extends: z.array(z.string().min(1)).optional(),
    spec: z.object({ scope: scopeSchema }).passthrough(),
  })
  .strict();

export type ConfigurationViewManifest = z.infer<typeof configurationViewSchema>;

export type LoadedConfigurationView = {
  file: string;
  relativePath: string;
  manifest: ConfigurationViewManifest;
};

export function findConfigurationViewRoot(configRoot: string): string {
  return join(configRoot, "config", "fabric", "views");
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

function scanForbiddenAuthority(
  value: unknown,
  path: string,
  file: string,
  id: string,
  issues: FabricValidationIssue[]
): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanForbiddenAuthority(item, `${path}[${i}]`, file, id, issues));
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = `${path}.${key}`;
    if (forbiddenKeySet.has(key)) {
      issues.push({
        file,
        kind: "ConfigurationView",
        id,
        path: childPath,
        reason:
          "authority keys are forbidden in a ConfigurationView; grants/activation/roles are Spine facts decided by Governance",
      });
    }
    scanForbiddenAuthority(child, childPath, file, id, issues);
  }
}

function validateScope(
  manifest: ConfigurationViewManifest,
  file: string,
  issues: FabricValidationIssue[]
): void {
  const { level, organizationId, userId } = manifest.spec.scope;
  const id = manifest.metadata.id;

  if (level === "base" && (organizationId || userId)) {
    issues.push({
      file,
      kind: "ConfigurationView",
      id,
      path: "spec.scope",
      reason: "level: base must not declare organizationId or userId",
    });
  }
  if (level === "organization" && !organizationId) {
    issues.push({
      file,
      kind: "ConfigurationView",
      id,
      path: "spec.scope.organizationId",
      reason: "level: organization requires organizationId",
    });
  }
  if (level === "organization" && userId) {
    issues.push({
      file,
      kind: "ConfigurationView",
      id,
      path: "spec.scope.userId",
      reason: "level: organization must not declare userId; use a separate user view",
    });
  }
  if (level === "user" && (!organizationId || !userId)) {
    issues.push({
      file,
      kind: "ConfigurationView",
      id,
      path: "spec.scope",
      reason: "level: user requires both organizationId and userId",
    });
  }
}

function validatePolicy(
  manifest: ConfigurationViewManifest,
  file: string,
  issues: FabricValidationIssue[]
): void {
  const id = manifest.metadata.id;
  const { level } = manifest.spec.scope;
  const { scope: _scope, [VIEW_LOCKS_KEY]: locks, ...body } = manifest.spec;

  if (locks !== undefined) {
    if (level === "user") {
      issues.push({
        file,
        kind: "ConfigurationView",
        id,
        path: `spec.${VIEW_LOCKS_KEY}`,
        reason: "a user view may not declare locks; locks are set by the platform or the organization",
      });
    } else if (
      !Array.isArray(locks) ||
      locks.some((p) => typeof p !== "string" || !isValidConfigPath(p))
    ) {
      issues.push({
        file,
        kind: "ConfigurationView",
        id,
        path: `spec.${VIEW_LOCKS_KEY}`,
        reason: "locks must be an array of dotted config paths, e.g. deployment.failClosed",
      });
    }
  }

  for (const path of levelPermissionViolations(level, body)) {
    issues.push({
      file,
      kind: "ConfigurationView",
      id,
      path: `spec.${path}`,
      reason: `a ${level} view may not write this path; permitted: ${USER_PERMITTED_PATHS.join(", ")}`,
    });
  }

  for (const violation of findSecretViolations(body, "spec")) {
    issues.push({ file, kind: "ConfigurationView", id, path: violation.path, reason: violation.reason });
  }
}

function detectExtendsCycles(
  graph: Map<string, string[]>,
  issues: FabricValidationIssue[]
): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (node: string, stack: string[]): void => {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      issues.push({
        file: "(extends)",
        kind: "ConfigurationView",
        path: "extends",
        reason: `cyclic extends: ${[...stack, node].join(" → ")}`,
      });
      return;
    }
    visiting.add(node);
    for (const next of graph.get(node) ?? []) {
      dfs(next, [...stack, node]);
    }
    visiting.delete(node);
    visited.add(node);
  };

  for (const node of graph.keys()) {
    dfs(node, []);
  }
}

export function validateConfigurationViews(
  loaded: Array<{ file: string; relativePath: string; raw: unknown }>
): LoadedConfigurationView[] {
  const issues: FabricValidationIssue[] = [];
  const parsed: LoadedConfigurationView[] = [];

  for (const entry of loaded) {
    const result = configurationViewSchema.safeParse(entry.raw);
    if (!result.success) {
      for (const err of result.error.issues) {
        issues.push({
          file: entry.relativePath,
          kind: "ConfigurationView",
          path: err.path.join(".") || "(root)",
          reason: err.message,
        });
      }
      continue;
    }
    const manifest = result.data;
    validateScope(manifest, entry.relativePath, issues);
    scanForbiddenAuthority(
      manifest.spec,
      "spec",
      entry.relativePath,
      manifest.metadata.id,
      issues
    );
    validatePolicy(manifest, entry.relativePath, issues);
    parsed.push({ file: entry.file, relativePath: entry.relativePath, manifest });
  }

  const orgIdsWithView = new Set(
    parsed
      .filter((p) => p.manifest.spec.scope.level === "organization")
      .map((p) => p.manifest.spec.scope.organizationId)
  );
  for (const { relativePath, manifest } of parsed) {
    const { level, organizationId } = manifest.spec.scope;
    if (level === "user" && !orgIdsWithView.has(organizationId)) {
      issues.push({
        file: relativePath,
        kind: "ConfigurationView",
        id: manifest.metadata.id,
        path: "spec.scope.organizationId",
        reason: `user view references organization ${organizationId} which has no organization view`,
      });
    }
  }

  const idIndex = new Map<string, string>();
  for (const { relativePath, manifest } of parsed) {
    const prior = idIndex.get(manifest.metadata.id);
    if (prior) {
      issues.push({
        file: relativePath,
        kind: "ConfigurationView",
        id: manifest.metadata.id,
        path: "metadata.id",
        reason: `duplicate id (also in ${prior})`,
      });
    } else {
      idIndex.set(manifest.metadata.id, relativePath);
    }
  }

  const extendsGraph = new Map<string, string[]>();
  for (const { relativePath, manifest } of parsed) {
    for (const ext of manifest.extends ?? []) {
      if (!idIndex.has(ext)) {
        issues.push({
          file: relativePath,
          kind: "ConfigurationView",
          id: manifest.metadata.id,
          path: "extends",
          reason: `reference not found: ${ext}`,
        });
      }
    }
    if (manifest.extends?.length) {
      extendsGraph.set(manifest.metadata.id, manifest.extends);
    }
  }
  detectExtendsCycles(extendsGraph, issues);

  if (issues.length > 0) {
    throw new FabricValidationError(issues);
  }

  return parsed;
}

/** Tenant view lane. An absent or empty tree is valid and yields a stable empty-set hash. */
export function loadConfigurationViewFiles(configRoot: string): LoadedConfigurationView[] {
  const root = findConfigurationViewRoot(configRoot);
  if (!existsSync(root)) return [];

  const loaded = walkYamlFiles(root).map((file) => ({
    file,
    relativePath: file.slice(configRoot.length + 1),
    raw: parseYaml(readFileSync(file, "utf8")),
  }));

  return validateConfigurationViews(loaded);
}
