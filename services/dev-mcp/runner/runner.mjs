#!/usr/bin/env node
import { resolveSourceProvider } from "./source/index.mjs";
/**
 * Spine Dev MCP sandboxed runner.
 *
 * Runs inside an isolated container (never inside the Gateway or Dev MCP
 * Worker). It holds repository checkouts, applies validated patches to dev
 * branches, runs allowlisted package scripts and pushes dev branches.
 *
 * Rules:
 * - Commands are fixed argument arrays (no shell). A model never supplies a command.
 * - Checks are limited to the scripts lint, typecheck, test and build of one workspace package.
 * - Writes happen only in a dev branch's own worktree; only dev branches are pushed; never --force.
 * - Child processes get a minimal environment without the runner's secrets.
 *
 * Configuration (environment):
 *   RUNNER_SECRET        bearer secret shared with the Dev MCP Worker (required)
 *   RUNNER_WORKSPACE     directory for worktrees (required)
 *   RUNNER_REPOS         JSON {"owner/name": {"source": "/path/to/clone"}} (required)
 *   RUNNER_BRANCH_PREFIX dev-branch prefix (default dev-mcp/)
 *   DEV_SOURCE_PROVIDER  bitbucket | github (default: bitbucket when a Bitbucket
 *                        credential is present, else github for compatibility)
 *   BITBUCKET_ACCESS_TOKEN / BITBUCKET_API_TOKEN + BITBUCKET_USERNAME
 *                        Bitbucket OAuth token or Atlassian API token. App
 *                        Passwords are deprecated and unsupported.
 *   GITHUB_TOKEN         mirror role: distribution pull requests and build
 *                        status only (never delivery)
 *   PORT                 default 8788
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { tmpdir } from "node:os";

const CHECKS = new Set(["lint", "typecheck", "test", "build"]);
const PACKAGE = /^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]{0,100}$/;
const REF = /^[A-Za-z0-9._/-]+$/;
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
const CHILD_ENV_KEYS = [
  "PATH",
  "HOME",
  "LANG",
  "TZ",
  "TMPDIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "GIT_SSL_CAINFO",
  "PNPM_HOME",
  "npm_config_store_dir",
];
const MAX_OUTPUT = 12_000;

export class RunnerFailure extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(status, code, message) {
  throw new RunnerFailure(status, code, message);
}

export function checkPath(path, { allowRoot = false } = {}) {
  if (typeof path !== "string")
    fail(400, "path_not_allowed", "A repository-relative path is required");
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
    fail(400, "path_not_allowed", "Paths must stay inside the repository");
  if (DENIED_PATH.some((pattern) => pattern.test(clean)))
    fail(403, "path_not_allowed", `Not allowed: ${clean}`);
  return clean;
}

function checkRef(ref) {
  if (
    typeof ref !== "string" ||
    !ref ||
    ref.length > 200 ||
    !REF.test(ref) ||
    ref.startsWith("-") ||
    ref.includes("..") ||
    ref.endsWith(".lock") ||
    ref.endsWith("/")
  )
    fail(400, "ref_not_allowed", "Invalid ref");
  return ref;
}

function childEnv(extra = {}) {
  const env = { CI: "1", GIT_TERMINAL_PROMPT: "0", ...extra };
  for (const key of CHILD_ENV_KEYS) if (process.env[key] !== undefined) env[key] = process.env[key];
  return env;
}

/** Run a fixed command (no shell). */
export function run(command, args, { cwd, input, timeoutMs = 120_000, env } = {}) {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const child = spawn(command, args, {
      cwd,
      env: env ?? childEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > 4_000_000) stdout = stdout.slice(-2_000_000);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (stderr.length > 4_000_000) stderr = stderr.slice(-2_000_000);
    });
    child.on("error", (error) => {
      stderr += String(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({
        code: timedOut ? null : code,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - started,
      });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

const tail = (text) => (text.length > MAX_OUTPUT ? `…${text.slice(-MAX_OUTPUT)}` : text);

const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-or-v1-[A-Za-z0-9]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/g,
];
function scrubText(text) {
  let clean = text;
  for (const pattern of SECRET_PATTERNS)
    clean = clean.replace(pattern, (match, prefix) =>
      typeof prefix === "string" && prefix.startsWith("http")
        ? `${prefix}[redacted]@`
        : "[redacted]"
    );
  return clean;
}

export function patchPaths(patch) {
  if (typeof patch !== "string" || !patch.trim() || patch.length > 400_000)
    fail(400, "patch_not_allowed", "A unified diff is required");
  if (/^GIT binary patch$|^Binary files /m.test(patch))
    fail(400, "patch_not_allowed", "Binary patches are not accepted");
  const paths = new Set();
  for (const line of patch.split("\n")) {
    const header = /^(?:---|\+\+\+) (?:[ab]\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (header && header[1] !== "/dev/null") paths.add(checkPath(header[1]));
    const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (git) {
      paths.add(checkPath(git[1]));
      paths.add(checkPath(git[2]));
    }
    if (/^(?:old|new) mode 1[02]0000$|^new file mode 120000$/.test(line))
      fail(400, "patch_not_allowed", "Links and submodules are not accepted");
  }
  if (paths.size === 0) fail(400, "patch_not_allowed", "The diff names no files");
  return [...paths];
}

export function createRunner(config) {
  const prefix = config.branchPrefix || "dev-mcp/";
  const git = config.git || "git";
  const pnpm = config.pnpm || "pnpm";
  const fetchImpl = config.fetchImpl || fetch;
  const locks = new Map();
  /** Files each dev worktree's validated patches changed: the only files committed. */
  const patched = new Map();

  function repoSource(repo) {
    const entry = typeof repo === "string" ? config.repos[repo] : undefined;
    if (!entry?.source)
      fail(403, "repo_not_allowed", "Repository is not configured on this runner");
    return entry.source;
  }
  function devBranch(branch) {
    const ref = checkRef(branch);
    if (!ref.startsWith(prefix) || ref.length <= prefix.length)
      fail(403, "branch_not_allowed", `Only ${prefix}* branches are written`);
    return ref;
  }
  // ---- source providers (Bitbucket canonical, GitHub mirror) ----------------
  // Canonical repositories are Bitbucket. A repository is only ever treated as a
  // GitHub mirror when it is explicitly listed as one; there is no silent
  // fallback, because a canonical write redirected to the mirror would land in
  // the wrong authority and look like success.
  function isMirrorRepo(repo) {
    return (config.mirrorRepos ?? []).includes(repo);
  }

  function sourceProviderFor(repo) {
    if (repo && isMirrorRepo(repo)) {
      if (!config.githubToken)
        fail(
          409,
          "mirror_credential_missing",
          `${repo} is a GitHub mirror and GITHUB_TOKEN is not configured`
        );
      return resolveSourceProvider({ name: "github", config, fetchImpl });
    }
    // Canonical path. DEV_SOURCE_PROVIDER may name the canonical provider, but a
    // missing Bitbucket credential is a refusal, never a redirect.
    const name = config.sourceProvider === "github" ? "github" : "bitbucket";
    if (name === "github")
      fail(
        409,
        "provider_not_canonical",
        "GitHub is not the canonical source; set DEV_SOURCE_PROVIDER=bitbucket or list the repository as a mirror"
      );
    if (!config.bitbucketAccessToken && !config.bitbucketApiToken)
      fail(
        409,
        "bitbucket_credential_missing",
        "Canonical repository operations require Bitbucket authorization; this runner will not fall back to GitHub"
      );
    return resolveSourceProvider({ name, config, fetchImpl });
  }

  function compareUrlFor(provider, repo, target, source) {
    if (provider === "bitbucket") {
      const ref = (branch) => encodeURIComponent(`${repo}::${branch}`);
      return `https://bitbucket.org/${repo}/pull-requests/new?source=${ref(source)}&dest=${ref(target)}&t=1`;
    }
    return `https://github.com/${repo}/compare/${encodeURIComponent(target)}...${encodeURIComponent(source)}?expand=1`;
  }

  function checkQuery(query) {
    if (query === undefined || query === null || query === "") return "";
    if (typeof query !== "string" || !/^\?[A-Za-z0-9_%&=.,:+-]{0,200}$/u.test(query))
      fail(400, "query_not_allowed", "Pipeline queries are limited to a plain query string");
    return query;
  }

  function checkUuid(value) {
    if (typeof value !== "string" || !/^\{?[0-9a-fA-F-]{8,40}\}?$/u.test(value))
      fail(400, "invalid_identifier", "A pipeline or step identifier is required");
    return value;
  }

  function checkVariables(variables) {
    if (variables === undefined) return [];
    if (!Array.isArray(variables) || variables.length > 20)
      fail(400, "invalid_variables", "At most 20 pipeline variables are accepted");
    return variables.map((variable) => {
      if (
        !variable ||
        typeof variable.key !== "string" ||
        !/^[A-Z][A-Z0-9_]{1,40}$/u.test(variable.key)
      )
        fail(400, "invalid_variables", "Pipeline variable keys are upper-case identifiers");
      if (typeof variable.value !== "string" || variable.value.length > 500)
        fail(400, "invalid_variables", "Pipeline variable values are strings up to 500 characters");
      return { key: variable.key, value: variable.value, secured: Boolean(variable.secured) };
    });
  }

  const slug = (value) => value.replace(/[^A-Za-z0-9._-]+/g, "__");
  const worktreePath = (repo, branch) => resolve(config.workspace, slug(repo), slug(branch));

  async function gitOk(cwd, args, options = {}) {
    const result = await run(git, args, { cwd, ...options });
    if (result.code !== 0)
      fail(
        409,
        "git_failed",
        scrubText(tail(result.stderr || result.stdout)).trim() || `git ${args[0]} failed`
      );
    return result.stdout;
  }
  async function existingWorktree(repo, branch) {
    const path = worktreePath(repo, branch);
    try {
      await stat(join(path, ".git"));
    } catch {
      fail(409, "branch_not_prepared", "Create the dev branch first");
    }
    return path;
  }
  function locked(key, work) {
    const previous = locks.get(key) || Promise.resolve();
    const next = previous.then(work);
    const settled = next.then(
      () => {},
      () => {}
    );
    locks.set(key, settled);
    settled.then(() => {
      if (locks.get(key) === settled) locks.delete(key);
    });
    return next;
  }
  async function resolveRef(source, ref) {
    for (const candidate of [ref, `origin/${ref}`]) {
      const result = await run(git, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], {
        cwd: source,
      });
      if (result.code === 0) return candidate;
    }
    await run(git, ["fetch", "--quiet", "origin", ref], { cwd: source, timeoutMs: 180_000 });
    const fetched = await run(git, ["rev-parse", "--verify", "--quiet", "FETCH_HEAD^{commit}"], {
      cwd: source,
    });
    if (fetched.code === 0) return fetched.stdout.trim();
    fail(404, "ref_not_found", `Unknown ref ${ref}`);
  }

  const ops = {
    async branches({ repo, prefix: wanted }) {
      const source = repoSource(repo);
      const out = await gitOk(source, [
        "for-each-ref",
        "--format=%(refname:short)",
        "refs/heads",
        "refs/remotes/origin",
      ]);
      const names = [
        ...new Set(
          out
            .split("\n")
            .map((line) => line.replace(/^origin\//, "").trim())
            .filter((line) => line && line !== "origin" && line !== "HEAD")
        ),
      ];
      return { branches: names.filter((name) => !wanted || name.startsWith(wanted)).slice(0, 300) };
    },
    async tree({ repo, ref, path }) {
      const source = repoSource(repo);
      const at = await resolveRef(source, checkRef(ref));
      const dir = checkPath(path ?? "", { allowRoot: true });
      const out = await gitOk(source, ["ls-tree", "-l", at, "--", dir ? `${dir}/` : "."]);
      const entries = out
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [meta, name] = line.split("\t");
          const [, type, , size] = meta.split(/\s+/);
          return {
            path: name,
            type: type === "tree" ? "dir" : "file",
            size: size === "-" ? null : Number(size),
          };
        })
        .filter((entry) => !DENIED_PATH.some((pattern) => pattern.test(entry.path)));
      return { ref, entries };
    },
    async search({ repo, ref, query, path }) {
      if (typeof query !== "string" || query.length < 2 || query.length > 200)
        fail(400, "invalid_query", "Query must be 2–200 characters");
      const source = repoSource(repo);
      const at = await resolveRef(source, checkRef(ref));
      const dir = checkPath(path ?? "", { allowRoot: true });
      const result = await run(
        git,
        ["grep", "-n", "-I", "-i", "-F", "--max-count", "20", "-e", query, at, "--", dir || "."],
        { cwd: source }
      );
      if (result.code !== 0 && result.code !== 1) fail(409, "search_failed", tail(result.stderr));
      const matches = result.stdout
        .split("\n")
        .filter(Boolean)
        .slice(0, 200)
        .map((line) => {
          const rest = line.slice(at.length + 1);
          const [file, lineNo, ...text] = rest.split(":");
          return {
            path: file,
            line: Number(lineNo),
            text: scrubText(text.join(":").slice(0, 300)),
          };
        })
        .filter((match) => !DENIED_PATH.some((pattern) => pattern.test(match.path)));
      return { ref, matches };
    },
    async read({ repo, ref, path }) {
      const source = repoSource(repo);
      const at = await resolveRef(source, checkRef(ref));
      const file = checkPath(path);
      const type = (
        await run(git, ["cat-file", "-t", `${at}:${file}`], { cwd: source })
      ).stdout.trim();
      if (type !== "blob") fail(404, "file_not_found", `${file} is not a file at ${ref}`);
      const size = Number((await gitOk(source, ["cat-file", "-s", `${at}:${file}`])).trim());
      if (size > 400_000) fail(413, "file_too_large", "Files over 400 KB are not returned");
      return { path: file, ref, size, content: await gitOk(source, ["show", `${at}:${file}`]) };
    },
    async patch_check({ repo, ref, patch }) {
      const source = repoSource(repo);
      const paths = patchPaths(patch);
      const at = await resolveRef(source, checkRef(ref));
      const scratch = await mkdtemp(join(tmpdir(), "devmcp-index-"));
      const env = childEnv({ GIT_INDEX_FILE: join(scratch, "index") });
      try {
        await gitOk(source, ["read-tree", at], { env });
        const result = await run(
          git,
          ["apply", "--cached", "--check", "--recount", "--verbose", "-"],
          {
            cwd: source,
            env,
            input: patch,
          }
        );
        return {
          applies: result.code === 0,
          paths,
          detail: scrubText(tail(result.stderr || result.stdout)).trim(),
        };
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    },
    async branch_create({ repo, base, branch }) {
      const source = repoSource(repo);
      const name = devBranch(branch);
      const path = worktreePath(repo, name);
      return locked(path, async () => {
        const exists = await run(git, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], {
          cwd: source,
        });
        if (exists.code === 0) fail(409, "branch_exists", `${name} already exists`);
        const at = await resolveRef(source, checkRef(base));
        await mkdir(resolve(config.workspace, slug(repo)), { recursive: true });
        await gitOk(source, ["worktree", "add", "--quiet", "-b", name, path, at], {
          timeoutMs: 300_000,
        });
        const head = (await gitOk(path, ["rev-parse", "HEAD"])).trim();
        return { branch: name, base, head };
      });
    },
    async patch_apply({ repo, branch, patch }) {
      repoSource(repo);
      const name = devBranch(branch);
      const paths = patchPaths(patch);
      const path = await existingWorktree(repo, name);
      return locked(path, async () => {
        const check = await run(git, ["apply", "--check", "--recount", "--verbose", "-"], {
          cwd: path,
          input: patch,
        });
        if (check.code !== 0)
          fail(409, "patch_does_not_apply", scrubText(tail(check.stderr)).trim());
        await gitOk(path, ["apply", "--recount", "--whitespace=nowarn", "-"], { input: patch });
        const files = patched.get(path) || new Set();
        for (const file of paths) files.add(file);
        patched.set(path, files);
        return {
          applied: true,
          branch: name,
          paths,
          diffStat: (await gitOk(path, ["diff", "--stat"])).trim(),
        };
      });
    },
    async checks({ repo, branch, package: pkg, checks, testFiles = [] }) {
      repoSource(repo);
      const name = devBranch(branch);
      if (typeof pkg !== "string" || !PACKAGE.test(pkg))
        fail(400, "invalid_package", "A workspace package name is required");
      if (!Array.isArray(checks) || !checks.length || checks.some((check) => !CHECKS.has(check)))
        fail(400, "invalid_checks", "Checks are limited to lint, typecheck, test and build");
      const files = (Array.isArray(testFiles) ? testFiles : []).map((file) => checkPath(file));
      const path = await existingWorktree(repo, name);
      return locked(path, async () => {
        const install = await run(
          pnpm,
          [
            "install",
            "--frozen-lockfile",
            "--ignore-scripts",
            "--prefer-offline",
            "--filter",
            `${pkg}...`,
          ],
          { cwd: path, timeoutMs: 600_000 }
        );
        const results = [
          {
            step: "install",
            status: install.code === 0 ? "passed" : "failed",
            durationMs: install.durationMs,
            output: scrubText(tail(install.stdout + install.stderr)),
          },
        ];
        if (install.code === 0) {
          for (const check of checks) {
            const args =
              check === "test" && files.length
                ? [
                    "--filter",
                    pkg,
                    "exec",
                    "vitest",
                    "run",
                    ...files.map((file) => resolve(path, file)),
                  ]
                : ["--filter", pkg, "run", check];
            const result = await run(pnpm, args, { cwd: path, timeoutMs: 600_000 });
            const output = result.stdout + result.stderr;
            const missing =
              /None of the selected packages has a "[^"]+" script|Missing script/i.test(output);
            results.push({
              step: check,
              command: [
                "pnpm",
                ...args.map((arg) => (arg.startsWith(path) ? arg.slice(path.length + 1) : arg)),
              ].join(" "),
              status: result.timedOut
                ? "timeout"
                : missing
                  ? "missing_script"
                  : result.code === 0
                    ? "passed"
                    : "failed",
              exitCode: result.code,
              durationMs: result.durationMs,
              output: scrubText(tail(output)),
            });
          }
        }
        const head = (await gitOk(path, ["rev-parse", "HEAD"])).trim();
        const dirty = (await gitOk(path, ["status", "--porcelain"]))
          .trim()
          .split("\n")
          .filter(Boolean).length;
        return {
          branch: name,
          package: pkg,
          head,
          uncommittedFiles: dirty,
          results,
          passed: results.every((item) => item.status === "passed"),
        };
      });
    },
    async commit_push({ repo, branch, message }) {
      repoSource(repo);
      const name = devBranch(branch);
      if (typeof message !== "string" || message.length < 10 || message.length > 2000)
        fail(400, "invalid_message", "A commit message is required");
      const path = await existingWorktree(repo, name);
      return locked(path, async () => {
        // Commit only what validated patches changed; build output and other files stay out.
        const files = [...(patched.get(path) || [])].map((file) => checkPath(file));
        if (files.length) {
          await gitOk(path, ["add", "-A", "--", ...files]);
          const staged = (await gitOk(path, ["diff", "--cached", "--name-only"])).trim();
          if (staged)
            await gitOk(path, [
              "-c",
              "user.name=Spine Dev MCP",
              "-c",
              "user.email=dev-mcp@spineworkspace.com",
              "commit",
              "--quiet",
              "-m",
              message,
            ]);
          patched.delete(path);
        }
        const head = (await gitOk(path, ["rev-parse", "HEAD"])).trim();
        const push = await run(
          git,
          ["push", "--quiet", "--set-upstream", "origin", `${name}:refs/heads/${name}`],
          { cwd: path, timeoutMs: 300_000 }
        );
        if (push.code !== 0) fail(409, "push_failed", scrubText(tail(push.stderr)).trim());
        return { branch: name, commit: head, committedFiles: files, pushed: true };
      });
    },
    async pr_create({ repo, branch, base, title, body }) {
      repoSource(repo);
      const name = devBranch(branch);
      const target = checkRef(base);
      const provider = sourceProviderFor(repo);
      const compareUrl = compareUrlFor(provider.name, repo, target, name);
      try {
        const result = await provider.openPullRequest({
          repo,
          source: name,
          target,
          title,
          description: body,
        });
        return { created: true, provider: provider.name, number: result.id, url: result.url };
      } catch (error) {
        if (error?.code === "missing_credential")
          return { created: false, reason: "pr_backend_unavailable", compareUrl };
        fail(
          error?.status === 403 || error?.status === 401 ? 403 : 502,
          "pr_failed",
          error?.message || "pull request failed"
        );
      }
    },
    async pipelines_list({ repo, query }) {
      repoSource(repo);
      return sourceProviderFor(repo).listPipelines({ repo, query: checkQuery(query) });
    },
    async pipeline_get({ repo, uuid, steps }) {
      repoSource(repo);
      return sourceProviderFor(repo).getPipeline({
        repo,
        uuid: checkUuid(uuid),
        steps: Boolean(steps),
      });
    },
    async pipeline_log({ repo, uuid, step }) {
      repoSource(repo);
      const provider = sourceProviderFor(repo);
      if (typeof provider.getStepLog !== "function")
        fail(501, "unsupported", `${provider.name} does not expose pipeline logs`);
      return {
        log: await provider.getStepLog({ repo, uuid: checkUuid(uuid), stepUuid: checkUuid(step) }),
      };
    },
    async pipeline_trigger({ repo, ref, selector, variables }) {
      repoSource(repo);
      const provider = sourceProviderFor(repo);
      if (provider.role !== "canonical")
        fail(
          409,
          "not_canonical",
          `${provider.name} is the ${provider.role}; delivery builds run in Bitbucket Pipelines`
        );
      return provider.triggerPipeline({
        repo,
        target: {
          refName: checkRef(ref || "main"),
          selector: selector ? String(selector) : undefined,
        },
        variables: checkVariables(variables),
      });
    },
  };

  async function handle(op, body, authorization) {
    const expected = Buffer.from(`Bearer ${config.secret}`);
    const given = Buffer.from(authorization || "");
    if (!config.secret || expected.length !== given.length || !timingSafeEqual(expected, given))
      return { status: 401, json: { error: "unauthorized" } };
    if (!Object.hasOwn(ops, op)) return { status: 404, json: { error: "unknown_operation" } };
    try {
      return { status: 200, json: await ops[op](body || {}) };
    } catch (error) {
      if (error instanceof RunnerFailure)
        return { status: error.status, json: { error: error.code, message: error.message } };
      return { status: 500, json: { error: "runner_failed", message: "The runner failed" } };
    }
  }

  return { handle, ops };
}

export function serve(config, port) {
  const runner = createRunner(config);
  const server = createServer(async (request, response) => {
    const match = /^\/v1\/([a-z_]+)$/.exec(request.url || "");
    if (request.method === "GET" && request.url === "/health") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (request.method !== "POST" || !match) {
      response
        .writeHead(404, { "content-type": "application/json" })
        .end(JSON.stringify({ error: "not_found" }));
      return;
    }
    let raw = "";
    for await (const chunk of request) {
      raw += chunk;
      if (raw.length > 1_000_000) break;
    }
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = null;
    }
    const result =
      body === null
        ? { status: 400, json: { error: "invalid_json" } }
        : await runner.handle(match[1], body, request.headers.authorization);
    response
      .writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(result.json));
  });
  server.listen(port, "127.0.0.1");
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const secret = process.env.RUNNER_SECRET;
  const workspace = process.env.RUNNER_WORKSPACE;
  const repos = JSON.parse(process.env.RUNNER_REPOS || "{}");
  if (!secret || !workspace || !Object.keys(repos).length) {
    console.error("RUNNER_SECRET, RUNNER_WORKSPACE and RUNNER_REPOS are required");
    process.exit(1);
  }
  await mkdir(workspace, { recursive: true });
  const sourceConfig = {
    sourceProvider: process.env.DEV_SOURCE_PROVIDER || undefined,
    githubToken: process.env.GITHUB_TOKEN || undefined,
    bitbucketAccessToken: process.env.BITBUCKET_ACCESS_TOKEN || undefined,
    bitbucketApiToken: process.env.BITBUCKET_API_TOKEN || undefined,
    bitbucketUsername: process.env.BITBUCKET_USERNAME || undefined,
    bitbucketWorkspace: process.env.BITBUCKET_WORKSPACE || undefined,
    // Explicit mirror allowlist: "owner/name,owner/name". Nothing is a mirror by default.
    mirrorRepos: (process.env.RUNNER_MIRROR_REPOS || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  };
  for (const key of [
    "RUNNER_SECRET",
    "GITHUB_TOKEN",
    "BITBUCKET_ACCESS_TOKEN",
    "BITBUCKET_API_TOKEN",
    "BITBUCKET_USERNAME",
    "BITBUCKET_WORKSPACE",
    "DEV_SOURCE_PROVIDER",
    "RUNNER_MIRROR_REPOS",
  ])
    delete process.env[key];
  const port = Number(process.env.PORT || 8788);
  serve(
    { secret, workspace, repos, branchPrefix: process.env.RUNNER_BRANCH_PREFIX, ...sourceConfig },
    port
  );
  console.log(JSON.stringify({ event: "dev_mcp_runner.listening", port }));
}
