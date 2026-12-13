/**
 * Spine Dev MCP policy: who may call which tool, on which repository, path and
 * branch. Everything here fails closed.
 */

export interface DevPolicy {
  /** owner/name repositories Dev MCP may touch. */
  repos: string[];
  /** Every branch Dev MCP writes to starts with this prefix. Default branches are never written. */
  branchPrefix: string;
  /** Tenants allowed to use Dev MCP. Empty means none. */
  tenants: string[];
}

export interface PolicyEnv {
  DEV_REPO_ALLOWLIST?: string;
  DEV_BRANCH_PREFIX?: string;
  DEV_ALLOWED_TENANTS?: string;
}

const list = (value?: string) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export function policyFrom(env: PolicyEnv): DevPolicy {
  return {
    repos: list(env.DEV_REPO_ALLOWLIST),
    branchPrefix: (env.DEV_BRANCH_PREFIX ?? "dev-mcp/").trim() || "dev-mcp/",
    tenants: list(env.DEV_ALLOWED_TENANTS),
  };
}

/**
 * read: inspect repositories, deployments and models.
 * write: create dev branches, apply patches, run checks, commit and push dev branches.
 * review: open a pull request for human review.
 * No tool merges, deletes, force-pushes or deploys.
 */
export type Tier = "read" | "write" | "review";

const TIER_PERMISSION: Record<Tier, string> = {
  read: "dev:read",
  write: "dev:write",
  review: "dev:write",
};

export interface Caller {
  tenantId: string;
  userId: string;
  permissions: string[];
  correlationId: string;
}

export class PolicyError extends Error {
  constructor(
    readonly code:
      | "identity_required"
      | "tenant_not_allowed"
      | "permission_denied"
      | "repo_not_allowed"
      | "path_not_allowed"
      | "branch_not_allowed"
      | "patch_not_allowed",
    message: string
  ) {
    super(message);
    this.name = "PolicyError";
  }
}

export function authorize(policy: DevPolicy, caller: Partial<Caller>, tier: Tier): Caller {
  if (!caller.tenantId || !caller.userId)
    throw new PolicyError(
      "identity_required",
      "A tenant and user from the trusted ingress are required"
    );
  if (!policy.tenants.includes(caller.tenantId))
    throw new PolicyError("tenant_not_allowed", "This tenant may not use Spine Dev MCP");
  const permissions = caller.permissions ?? [];
  if (!permissions.includes(TIER_PERMISSION[tier]))
    throw new PolicyError("permission_denied", `This operation needs ${TIER_PERMISSION[tier]}`);
  return {
    tenantId: caller.tenantId,
    userId: caller.userId,
    permissions,
    correlationId: caller.correlationId || crypto.randomUUID(),
  };
}

export function allowedTools(caller: Partial<Caller>): Tier[] {
  const permissions = caller.permissions ?? [];
  return (Object.keys(TIER_PERMISSION) as Tier[]).filter((tier) =>
    permissions.includes(TIER_PERMISSION[tier])
  );
}

export function checkRepo(policy: DevPolicy, repo: unknown): string {
  if (typeof repo !== "string" || !policy.repos.includes(repo))
    throw new PolicyError("repo_not_allowed", "That repository is not on the Dev MCP allowlist");
  return repo;
}

/** Files Dev MCP never reads or changes: secrets, credentials, git internals and CI definitions. */
const DENIED_PATH = [
  /(^|\/)\.env(\.[^/]*)?$/i,
  /(^|\/)\.dev\.vars(\.[^/]*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.netrc$/i,
  /\.(pem|key|p12|pfx|keystore)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)[^/]*$/i,
  /(^|\/)\.git(\/|$)/,
  /^\.github\//,
  /^\.husky\//,
  /^\.circleci\//,
  /(^|\/)secrets?(\/|\.)/i,
];

export function checkPath(path: unknown, { allowRoot = false } = {}): string {
  if (typeof path !== "string")
    throw new PolicyError("path_not_allowed", "A repository-relative path is required");
  const clean = path.replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (allowRoot && clean === "") return "";
  if (
    !clean ||
    clean.length > 512 ||
    clean.startsWith("/") ||
    clean.includes("\0") ||
    clean.includes("\\") ||
    clean.split("/").some((part) => part === ".." || part === "")
  )
    throw new PolicyError("path_not_allowed", "Paths must stay inside the repository");
  if (DENIED_PATH.some((pattern) => pattern.test(clean)))
    throw new PolicyError("path_not_allowed", `Dev MCP does not read or change ${clean}`);
  return clean;
}

const BRANCH_CHARS = /^[A-Za-z0-9._/-]+$/;

export function checkRef(ref: unknown): string {
  if (
    typeof ref !== "string" ||
    !ref ||
    ref.length > 200 ||
    !BRANCH_CHARS.test(ref) ||
    ref.startsWith("-") ||
    ref.includes("..") ||
    ref.endsWith(".lock") ||
    ref.endsWith("/")
  )
    throw new PolicyError("branch_not_allowed", "That is not a valid branch or ref name");
  return ref;
}

/** A branch Dev MCP may write: it must carry the dev prefix. */
export function checkDevBranch(policy: DevPolicy, branch: unknown): string {
  const ref = checkRef(branch);
  if (!ref.startsWith(policy.branchPrefix) || ref.length <= policy.branchPrefix.length)
    throw new PolicyError(
      "branch_not_allowed",
      `Dev MCP writes only to branches starting with ${policy.branchPrefix}`
    );
  return ref;
}

/** Paths a unified diff touches. Refuses binary patches and any denied path. */
export function checkPatch(patch: unknown): { patch: string; paths: string[] } {
  if (typeof patch !== "string" || !patch.trim() || patch.length > 400_000)
    throw new PolicyError("patch_not_allowed", "A unified diff of at most 400 KB is required");
  if (/^GIT binary patch$|^Binary files /m.test(patch))
    throw new PolicyError("patch_not_allowed", "Binary patches are not accepted");
  const paths = new Set<string>();
  for (const line of patch.split("\n")) {
    const header = /^(?:---|\+\+\+) (?:[ab]\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (header && header[1] !== "/dev/null") paths.add(checkPath(header[1]));
    const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (git) {
      paths.add(checkPath(git[1]));
      paths.add(checkPath(git[2]));
    }
    if (/^(?:old|new) mode 1[02]0000$|^new file mode 120000$/.test(line))
      throw new PolicyError("patch_not_allowed", "Symbolic links and submodules are not accepted");
  }
  if (paths.size === 0) throw new PolicyError("patch_not_allowed", "The diff names no files");
  return { patch, paths: [...paths] };
}

const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-or-v1-[A-Za-z0-9]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /xox[abpr]-[A-Za-z0-9-]{10,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(authorization:\s*bearer\s+)[^\s"']+/gi,
];

/** Remove credential-shaped values before anything reaches a model, a client or a log. */
export function scrub<T>(value: T): T {
  const text = JSON.stringify(value);
  if (text === undefined) return value;
  let clean = text;
  for (const pattern of SECRET_PATTERNS)
    clean = clean.replace(pattern, (_match, prefix) =>
      typeof prefix === "string" && /bearer/i.test(prefix) ? `${prefix}[redacted]` : "[redacted]"
    );
  return clean === text ? value : (JSON.parse(clean) as T);
}
