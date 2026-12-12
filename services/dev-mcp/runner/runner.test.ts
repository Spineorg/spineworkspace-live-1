// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error — plain ESM module without type declarations
import { createRunner, patchPaths } from "./runner.mjs";

const REPO = "SpineInnovTech/spineworkspace-live";
const SECRET = "runner-test-secret";
let root: string;
let runner: {
  handle(op: string, body: unknown, auth?: string): Promise<{ status: number; json: any }>;
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
const call = (op: string, body: unknown) => runner.handle(op, body, `Bearer ${SECRET}`);

const PATCH = `diff --git a/src/greeting.ts b/src/greeting.ts
--- a/src/greeting.ts
+++ b/src/greeting.ts
@@ -1 +1 @@
-export const greeting = "hello";
+export const greeting = "hello, Spine";
`;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "devmcp-runner-"));
  const origin = join(root, "origin.git");
  const seed = join(root, "seed");
  git(root, "init", "--quiet", "--bare", "-b", "main", origin);
  git(root, "init", "--quiet", "-b", "main", seed);
  mkdirSync(join(seed, "src"));
  mkdirSync(join(seed, ".github", "workflows"), { recursive: true });
  writeFileSync(join(seed, "src", "greeting.ts"), 'export const greeting = "hello";\n');
  writeFileSync(join(seed, ".env"), "TOKEN=should-never-be-read\n");
  writeFileSync(join(seed, ".github", "workflows", "ci.yml"), "name: ci\n");
  git(seed, "add", "-A");
  git(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "seed");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "--quiet", "origin", "main");
  const clone = join(root, "clone");
  git(root, "clone", "--quiet", origin, clone);
  runner = createRunner({
    secret: SECRET,
    workspace: join(root, "work"),
    repos: { [REPO]: { source: clone } },
    branchPrefix: "dev-mcp/",
  });
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("runner authorization and allowlists", () => {
  it("requires the runner secret", async () => {
    expect((await runner.handle("read", {}, "Bearer wrong")).status).toBe(401);
    expect((await runner.handle("read", {}, undefined)).status).toBe(401);
  });

  it("refuses repositories it was not configured with and unknown operations", async () => {
    expect(
      (await call("read", { repo: "evil/repo", ref: "main", path: "src/greeting.ts" })).json.error
    ).toBe("repo_not_allowed");
    expect((await call("shell", { command: "id" })).status).toBe(404);
  });

  it("never reads secret or CI files", async () => {
    for (const path of [".env", ".github/workflows/ci.yml", "../outside", "/etc/passwd"]) {
      const result = await call("read", { repo: REPO, ref: "main", path });
      expect(result.json.error, path).toBe("path_not_allowed");
    }
    const tree = await call("tree", { repo: REPO, ref: "main", path: "" });
    expect(tree.json.entries.map((entry: any) => entry.path)).not.toContain(".env");
  });
});

describe("runner reads", () => {
  it("reads, lists and searches at a ref", async () => {
    expect(
      (await call("read", { repo: REPO, ref: "main", path: "src/greeting.ts" })).json.content
    ).toContain("hello");
    expect((await call("tree", { repo: REPO, ref: "main", path: "src" })).json.entries).toEqual([
      { path: "src/greeting.ts", type: "file", size: 33 },
    ]);
    const search = await call("search", { repo: REPO, ref: "main", query: "greeting", path: "" });
    expect(search.json.matches[0]).toMatchObject({ path: "src/greeting.ts", line: 1 });
  });

  it("checks a patch against a ref without writing anything", async () => {
    expect(
      (await call("patch_check", { repo: REPO, ref: "main", patch: PATCH })).json
    ).toMatchObject({
      applies: true,
      paths: ["src/greeting.ts"],
    });
    const stale = PATCH.replace(
      '-export const greeting = "hello";',
      '-export const greeting = "bye";'
    );
    expect(
      (await call("patch_check", { repo: REPO, ref: "main", patch: stale })).json.applies
    ).toBe(false);
  });
});

describe("runner writes", () => {
  it("writes only dev branches, applies validated patches, commits only patched files and pushes", async () => {
    expect(
      (await call("branch_create", { repo: REPO, base: "main", branch: "main" })).json.error
    ).toBe("branch_not_allowed");
    const created = await call("branch_create", {
      repo: REPO,
      base: "main",
      branch: "dev-mcp/greeting",
    });
    expect(created.json).toMatchObject({ branch: "dev-mcp/greeting", base: "main" });
    expect(
      (await call("branch_create", { repo: REPO, base: "main", branch: "dev-mcp/greeting" })).json
        .error
    ).toBe("branch_exists");

    const ciPatch = `--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n@@ -1 +1 @@\n-name: ci\n+name: pwned\n`;
    expect(
      (await call("patch_apply", { repo: REPO, branch: "dev-mcp/greeting", patch: ciPatch })).json
        .error
    ).toBe("path_not_allowed");

    const applied = await call("patch_apply", {
      repo: REPO,
      branch: "dev-mcp/greeting",
      patch: PATCH,
    });
    expect(applied.json).toMatchObject({ applied: true, paths: ["src/greeting.ts"] });

    // Stray output from a check must not be committed.
    writeFileSync(
      join(
        root,
        "work",
        "SpineInnovTech__spineworkspace-live",
        "dev-mcp__greeting",
        "build-output.txt"
      ),
      "x"
    );
    const pushed = await call("commit_push", {
      repo: REPO,
      branch: "dev-mcp/greeting",
      message: "feat: greet Spine users",
    });
    expect(pushed.json).toMatchObject({ pushed: true, committedFiles: ["src/greeting.ts"] });
    const files = git(
      join(root, "origin.git"),
      "show",
      "--name-only",
      "--format=",
      "dev-mcp/greeting"
    ).trim();
    expect(files).toBe("src/greeting.ts");
    expect(git(join(root, "origin.git"), "show", "dev-mcp/greeting:src/greeting.ts")).toContain(
      "hello, Spine"
    );
    expect(git(join(root, "origin.git"), "show", "main:src/greeting.ts")).toContain('"hello"');
  });

  it("limits checks to the four allowlisted scripts of one package", async () => {
    expect(
      (
        await call("checks", {
          repo: REPO,
          branch: "dev-mcp/greeting",
          package: "x; rm -rf /",
          checks: ["test"],
        })
      ).json.error
    ).toBe("invalid_package");
    expect(
      (
        await call("checks", {
          repo: REPO,
          branch: "dev-mcp/greeting",
          package: "@spineworkspace/web",
          checks: ["deploy"],
        })
      ).json.error
    ).toBe("invalid_checks");
  });

  it("reports a compare link when no GitHub credential is configured, and opens a draft PR when one is", async () => {
    const unconfigured = await call("pr_create", {
      repo: REPO,
      branch: "dev-mcp/greeting",
      base: "main",
      title: "Greeting",
      body: "b",
    });
    expect(unconfigured.json).toMatchObject({ created: false, reason: "pr_backend_unavailable" });

    const fetchImpl = vi.fn(async () =>
      Response.json(
        { number: 7, html_url: "https://github.com/x/pull/7", draft: true },
        { status: 201 }
      )
    );
    const withToken = createRunner({
      secret: SECRET,
      workspace: join(root, "work"),
      repos: { [REPO]: { source: join(root, "clone") } },
      githubToken: "test-token",
      fetchImpl,
    });
    const opened = await withToken.handle(
      "pr_create",
      { repo: REPO, branch: "dev-mcp/greeting", base: "main", title: "Greeting", body: "b" },
      `Bearer ${SECRET}`
    );
    expect(opened.json).toEqual({
      created: true,
      number: 7,
      url: "https://github.com/x/pull/7",
      draft: true,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      head: "dev-mcp/greeting",
      base: "main",
      draft: true,
    });
  });
});

describe("patch validation", () => {
  it("refuses binary, link and secret-touching patches", () => {
    expect(() =>
      patchPaths("diff --git a/x.png b/x.png\nBinary files a/x.png and b/x.png differ\n")
    ).toThrow();
    expect(() =>
      patchPaths("diff --git a/l b/l\nnew file mode 120000\n--- /dev/null\n+++ b/l\n")
    ).toThrow();
    expect(() => patchPaths("--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-a\n+b\n")).toThrow();
  });
});

describe("model-generated diffs", () => {
  it("accepts a diff whose hunk line counts are wrong when the context matches", async () => {
    const miscounted = PATCH.replace("@@ -1 +1 @@", "@@ -1,7 +1,9 @@");
    expect(
      (await call("patch_check", { repo: REPO, ref: "main", patch: miscounted })).json.applies
    ).toBe(true);
  });
});
