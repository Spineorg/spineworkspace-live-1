/**
 * Precedence and permitted overrides for the tenant view lane (ADR-2026-11-05-01, addendum).
 *
 * Precedence is fixed: base → organization → user, later layer wins.
 * Permission is separate from precedence: a layer may only write paths its level is
 * permitted to write, and may never write a path an earlier layer locked.
 */

export type ViewLevel = "base" | "organization" | "user";

export const VIEW_LOCKS_KEY = "locks";

/**
 * Paths a user-level view may write. Everything else — infrastructure, deployment,
 * features, projections — is decided by the organization or the platform.
 * A user view is a presentation preference, not a deployment decision.
 */
export const USER_PERMITTED_PATHS = [
  "navigation",
  "preferences",
  "surfaces",
  "development.logLevel",
] as const;

const PATH_PATTERN = /^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)*$/;

export function isValidConfigPath(path: string): boolean {
  return PATH_PATTERN.test(path);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Leaf paths written by a view body. Arrays and scalars are leaves; objects recurse. */
export function writtenPaths(body: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(body)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      out.push(...writtenPaths(value, path));
    } else {
      out.push(path);
    }
  }
  return out.sort();
}

/** True when `outer` is `inner` or an ancestor of it. */
export function pathCovers(outer: string, inner: string): boolean {
  return outer === inner || inner.startsWith(`${outer}.`);
}

/** Two paths collide when either contains the other. */
export function pathsCollide(a: string, b: string): boolean {
  return pathCovers(a, b) || pathCovers(b, a);
}

export function isPermittedForLevel(level: ViewLevel, path: string): boolean {
  if (level !== "user") return true;
  return USER_PERMITTED_PATHS.some((allowed) => pathCovers(allowed, path));
}

export function levelPermissionViolations(level: ViewLevel, body: Record<string, unknown>): string[] {
  return writtenPaths(body).filter((path) => !isPermittedForLevel(level, path));
}

/**
 * Secret hygiene. Configuration holds protected references, never values.
 * A key that names a secret must be a `secretRef` whose value is an environment-style
 * reference name, and no string may look like an embedded credential.
 */
const SECRET_KEY_PATTERN =
  /(secret|password|passwd|api[_-]?key|private[_-]?key|credential|access[_-]?token|auth[_-]?token|bearer)/i;
const SECRET_REF_KEY_PATTERN = /(^|[a-z_])secretRef$/i;
const REFERENCE_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

const CREDENTIAL_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/:\/\/[^/\s:@]+:[^/\s@]+@/, "URL with embedded credentials"],
  [/^(sk|pk|rk)_(live|test)_/, "payment provider key"],
  [/^gh[pousr]_[A-Za-z0-9]{20,}/, "GitHub token"],
  [/^AKIA[0-9A-Z]{16}$/, "AWS access key id"],
  [/^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, "JWT"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key block"],
];

export type SecretViolation = { path: string; reason: string };

export function findSecretViolations(value: unknown, path = "spec"): SecretViolation[] {
  const issues: SecretViolation[] = [];
  if (typeof value === "string") {
    for (const [pattern, label] of CREDENTIAL_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        issues.push({ path, reason: `value looks like a ${label}; commit a secretRef, never the value` });
      }
    }
    return issues;
  }
  if (value === null || typeof value !== "object") return issues;
  if (Array.isArray(value)) {
    value.forEach((item, i) => issues.push(...findSecretViolations(item, `${path}[${i}]`)));
    return issues;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = `${path}.${key}`;
    if (SECRET_KEY_PATTERN.test(key)) {
      const isRef = SECRET_REF_KEY_PATTERN.test(key);
      if (!isRef) {
        issues.push({
          path: childPath,
          reason: "secret-named key must be a secretRef (protected reference), not an inline value",
        });
        continue;
      }
      if (typeof child !== "string" || !REFERENCE_NAME_PATTERN.test(child)) {
        issues.push({
          path: childPath,
          reason: "secretRef must be a reference name such as ACME_DATABASE_URL",
        });
      }
      continue;
    }
    issues.push(...findSecretViolations(child, childPath));
  }
  return issues;
}
