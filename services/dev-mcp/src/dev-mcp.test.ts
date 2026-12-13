import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./index";

// Secret-shaped fixture assembled at runtime: scrub tests still see a ghp_ credential,
// while the repository and build output never contain a contiguous token literal.
const GITHUB_TOKEN_FIXTURE = ["ghp_", "testfixture", "0".repeat(20)].join("");

const REPO = "SpineInnovTech/spineworkspace-live";
const runnerCalls: { op: string; body: any; auth: string | null }[] = [];
let runnerReplies: Record<string, (body: any) => unknown>;
const auditRows: unknown[][] = [];

function env(overrides: Partial<Env> = {}): Env {
  return {
    DEV_REPO_ALLOWLIST: REPO,
    DEV_BRANCH_PREFIX: "dev-mcp/",
    DEV_ALLOWED_TENANTS: "tenant-a",
    DEV_MCP_INGRESS_SECRET: "ingress-secret",
    DEV_RUNNER_SECRET: "runner-secret",
    DEV_RUNNER: {
      fetch: vi.fn(async (request: Request) => {
        const op = new URL(request.url).pathname.replace("/v1/", "");
        const body = await request.json();
        runnerCalls.push({ op, body, auth: request.headers.get("authorization") });
        const reply = runnerReplies[op];
        return reply
          ? Response.json(reply(body))
          : Response.json({ error: "unknown_operation" }, { status: 404 });
      }),
    } as unknown as Fetcher,
    AUDIT_DB: {
      prepare: (sql: string) => ({
        run: async () => ({}),
        bind: (...args: unknown[]) => ({
          run: async () => {
            if (sql.startsWith("INSERT")) auditRows.push(args);
            return {};
          },
        }),
      }),
    } as unknown as D1Database,
    ...overrides,
  };
}

const identity = { tenant: "tenant-a", user: "user-1", permissions: "dev:read,dev:write" };

function mcp(
  body: unknown,
  options: { secret?: string; tenant?: string; permissions?: string } = {},
  e = env()
) {
  return worker.fetch(
    new Request("https://dev-mcp/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dev-mcp-ingress": options.secret ?? "ingress-secret",
        "x-spine-tenant-id": options.tenant ?? identity.tenant,
        "x-spine-user-id": identity.user,
        "x-spine-dev-permissions": options.permissions ?? identity.permissions,
      },
      body: JSON.stringify(body),
    }),
    e
  );
}

async function callTool(
  name: string,
  args: unknown,
  options: Parameters<typeof mcp>[1] = {},
  e = env()
) {
  const response = await mcp(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    options,
    e
  );
  return ((await response.json()) as any).result as { isError: boolean; structuredContent: any };
}

beforeEach(() => {
  runnerCalls.length = 0;
  auditRows.length = 0;
  runnerReplies = {
    read: (body) => ({
      path: body.path,
      ref: body.ref,
      size: 40,
      content: 'export const label = "Accounts";\n',
    }),
    patch_check: () => ({ applies: true, paths: ["apps/web/x.tsx"], detail: "" }),
    branch_create: (body) => ({ branch: body.branch, base: body.base, head: "abc" }),
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("transport and protocol", () => {
  it("answers health without identity", async () => {
    const response = await worker.fetch(new Request("https://dev-mcp/health"), env());
    expect(await response.json()).toMatchObject({ status: "ok", service: "spine-dev-mcp" });
  });

  it("requires the ingress secret on /mcp and is closed when it is not configured", async () => {
    expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { secret: "wrong" })).status).toBe(
      401
    );
    expect(
      (
        await mcp(
          { jsonrpc: "2.0", id: 1, method: "ping" },
          {},
          env({ DEV_MCP_INGRESS_SECRET: "" })
        )
      ).status
    ).toBe(503);
  });

  it("initializes as an MCP server with tools", async () => {
    const response = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(((await response.json()) as any).result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "spine-dev-mcp" },
    });
    expect((await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
  });

  it("lists only the tools the caller's permissions allow, with JSON schemas", async () => {
    const list = async (permissions: string) =>
      (
        (await (
          await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { permissions })
        ).json()) as any
      ).result.tools as any[];
    const readOnly = await list("dev:read");
    expect(readOnly.map((tool) => tool.name)).toContain("file_read");
    expect(readOnly.map((tool) => tool.name)).not.toContain("commit_push");
    expect(readOnly.find((tool) => tool.name === "file_read").inputSchema).toMatchObject({
      type: "object",
    });
    expect((await list("dev:read,dev:write")).map((tool) => tool.name)).toContain(
      "pull_request_create"
    );
    expect(await list("")).toEqual([]);
  });
});

describe("authorization and policy", () => {
  it("reads through the runner with its secret and scrubs credentials from results", async () => {
    runnerReplies.read = () => ({
      path: "a.ts",
      content: `const token = '${GITHUB_TOKEN_FIXTURE}';`,
    });
    const result = await callTool("file_read", { repo: REPO, ref: "main", path: "a.ts" });
    expect(result.isError).toBe(false);
    expect(result.structuredContent.result.content).toContain("[redacted]");
    expect(result.structuredContent.result.content).not.toContain("ghp_");
    expect(runnerCalls[0]).toMatchObject({ op: "read", auth: "Bearer runner-secret" });
  });

  it.each([
    [
      "a tenant that is not allowed",
      "file_read",
      { repo: REPO, ref: "main", path: "a.ts" },
      { tenant: "tenant-b" },
      "tenant_not_allowed",
    ],
    [
      "a write without dev:write",
      "branch_create",
      { repo: REPO, base: "main", branch: "dev-mcp/x" },
      { permissions: "dev:read" },
      "permission_denied",
    ],
    [
      "a repository off the allowlist",
      "file_read",
      { repo: "evil/repo", ref: "main", path: "a.ts" },
      {},
      "repo_not_allowed",
    ],
    [
      "a secret file",
      "file_read",
      { repo: REPO, ref: "main", path: "services/gateway/.dev.vars" },
      {},
      "path_not_allowed",
    ],
    [
      "a CI workflow",
      "file_read",
      { repo: REPO, ref: "main", path: ".github/workflows/gate.yml" },
      {},
      "path_not_allowed",
    ],
    [
      "a non-dev branch",
      "branch_create",
      { repo: REPO, base: "main", branch: "main" },
      {},
      "branch_not_allowed",
    ],
    [
      "path traversal",
      "file_read",
      { repo: REPO, ref: "main", path: "../../etc/passwd" },
      {},
      "path_not_allowed",
    ],
  ])("refuses %s before reaching the runner", async (_label, tool, args, options, code) => {
    const result = await callTool(tool as string, args, options as any);
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error.code).toBe(code);
    expect(runnerCalls).toHaveLength(0);
  });

  it("records every call, allowed or denied, with a digest of the arguments", async () => {
    await callTool("file_read", { repo: REPO, ref: "main", path: "a.ts" });
    await callTool("file_read", { repo: REPO, ref: "main", path: ".env" });
    expect(auditRows.map((row) => [row[5], row[7]])).toEqual([
      ["file_read", "allowed"],
      ["file_read", "denied"],
    ]);
    expect(String(auditRows[0][10])).toMatch(/^[a-f0-9]{64}$/);
  });

  it("reports an unconfigured runner explicitly", async () => {
    const result = await callTool(
      "file_read",
      { repo: REPO, ref: "main", path: "a.ts" },
      {},
      env({ DEV_RUNNER: undefined, DEV_RUNNER_URL: "" })
    );
    expect(result.structuredContent.error.code).toBe("runner_unavailable");
  });
});

describe("free-model patch proposal", () => {
  const diff = "--- a/apps/web/x.tsx\n+++ b/apps/web/x.tsx\n@@ -1 +1 @@\n-a\n+b\n";
  function models(content: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/models"))
          return Response.json({
            data: [
              {
                id: "acme/coder:free",
                context_length: 64000,
                pricing: { prompt: "0", completion: "0" },
                supported_parameters: ["tools"],
              },
            ],
          });
        return Response.json({
          model: "acme/coder:free",
          choices: [{ message: { role: "assistant", content } }],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, cost: 0 },
        });
      })
    );
  }

  it("reads the files, asks a free model for a diff and checks it against the base", async () => {
    models("```diff\n" + diff + "```");
    const result = await callTool(
      "patch_propose",
      {
        repo: REPO,
        ref: "main",
        task: "Change a to b in the component",
        files: ["apps/web/x.tsx"],
      },
      {},
      env({ OPENROUTER_API_KEY: "or-test" })
    );
    expect(result.isError).toBe(false);
    expect(result.structuredContent.result).toMatchObject({
      proposed: true,
      paths: ["apps/web/x.tsx"],
      check: { applies: true },
      model: { model: "acme/coder:free", costUsd: 0, usage: { totalTokens: 150 } },
    });
    expect(runnerCalls.map((call) => call.op)).toEqual(["read", "patch_check"]);
  });

  it("rejects a proposed diff that touches files it was not given", async () => {
    models("```diff\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-a\n+b\n```");
    const result = await callTool(
      "patch_propose",
      {
        repo: REPO,
        ref: "main",
        task: "Change a to b in the component",
        files: ["apps/web/x.tsx"],
      },
      {},
      env({ OPENROUTER_API_KEY: "or-test" })
    );
    expect(result.structuredContent.result).toMatchObject({
      proposed: false,
      reason: "patch_touches_other_files",
    });
  });

  it("reports no free-model endpoint instead of using another model", async () => {
    const result = await callTool("model_free_chat", {
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.structuredContent.error.code).toBe("model_no_endpoint");
  });
});

describe("inspection", () => {
  it("is explicit about unsupported deployment providers and missing credentials", async () => {
    expect(
      (await callTool("deploy_status", { provider: "replit", target: "x" })).structuredContent
        .result
    ).toMatchObject({ supported: false });
    expect(
      (await callTool("deploy_status", { provider: "cloudflare", target: "spineworkspace-web" }))
        .structuredContent.result
    ).toMatchObject({ supported: false });
  });
});

describe("MCP Pool invocation", () => {
  const invoke = (body: unknown) =>
    worker.fetch(
      new Request("https://dev-mcp/invoke", { method: "POST", body: JSON.stringify(body) }),
      env()
    );

  it("runs a tool for the pool's trusted identity", async () => {
    const response = await invoke({
      capability: "dev.code.read",
      args: { arguments: { repo: REPO, ref: "main", path: "a.ts" } },
      context: { tenantId: "tenant-a", userId: "user-1", devPermissions: ["dev:read"] },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, tool: "file_read" });
  });

  it("asks for a tool name when a capability has several tools", async () => {
    const response = await invoke({
      capability: "dev.git.action",
      args: {},
      context: { tenantId: "tenant-a", userId: "user-1", devPermissions: ["dev:write"] },
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as any).tools).toEqual([
      "branch_create",
      "commit_push",
      "pull_request_create",
    ]);
  });

  it("fails closed on /invoke in production without configured secret or valid bearer", async () => {
    const noSecretRes = await worker.fetch(
      new Request("https://dev-mcp/invoke", {
        method: "POST",
        body: JSON.stringify({
          capability: "dev.agent.discover",
          args: { arguments: {} },
          context: { tenantId: "tenant-a", userId: "user-1", devPermissions: ["dev:read"] },
        }),
      }),
      env({ ENVIRONMENT: "production", DEV_MCP_INGRESS_SECRET: "" })
    );
    expect(noSecretRes.status).toBe(503);

    const missingAuthRes = await worker.fetch(
      new Request("https://dev-mcp/invoke", {
        method: "POST",
        body: JSON.stringify({
          capability: "dev.agent.discover",
          args: { arguments: {} },
          context: { tenantId: "tenant-a", userId: "user-1", devPermissions: ["dev:read"] },
        }),
      }),
      env({ ENVIRONMENT: "production", MCP_POOL_API_KEY: "pool-key" })
    );
    expect(missingAuthRes.status).toBe(401);

    const validAuthRes = await worker.fetch(
      new Request("https://dev-mcp/invoke", {
        method: "POST",
        headers: { Authorization: "Bearer pool-key" },
        body: JSON.stringify({
          capability: "dev.agent.discover",
          args: { arguments: {} },
          context: { tenantId: "tenant-a", userId: "user-1", devPermissions: ["dev:read"] },
        }),
      }),
      env({ ENVIRONMENT: "production", MCP_POOL_API_KEY: "pool-key" })
    );
    expect(validAuthRes.status).toBe(200);
  });
});

describe("delegation and contract evidence tools", () => {
  it("discovers agents, delegates bounded tasks, reads status/result, and computes contract SHA-256 evidence", async () => {
    runnerReplies.agent_delegate = (body) => ({
      taskId: body.taskId,
      status: "queued",
    });
    runnerReplies.task_status = (body) => ({
      taskId: body.taskId,
      status: "completed",
      checks: { typecheck: "passed" },
    });
    runnerReplies.task_result = (body) => ({
      taskId: body.taskId,
      status: "completed",
      diffSummary: "1 file changed",
      tokenLeak: GITHUB_TOKEN_FIXTURE,
    });

    const discovered = await callTool("agent_discover", {});
    expect(discovered.isError).toBe(false);
    expect(discovered.structuredContent.result.agents.length).toBe(3);

    const listed = await callTool("agent_list", {});
    expect(listed.isError).toBe(false);
    expect(listed.structuredContent.result.agents.length).toBe(3);

    const delegated = await callTool("agent_delegate", {
      repo: REPO,
      ref: "main",
      branch: "dev-mcp/fix-tests",
      task: "Run typecheck and update registry contracts safely",
      targetPaths: ["services/dev-mcp/src/tools.ts"],
      checks: ["typecheck", "test"],
    });
    expect(delegated.isError).toBe(false);
    const taskId = delegated.structuredContent.result.taskId;
    expect(taskId).toMatch(/^devtask_/);

    const taskDelegated = await callTool("task_delegate", {
      repo: REPO,
      ref: "main",
      branch: "dev-mcp/fix-tests-2",
      task: "Run typecheck via task_delegate alias cleanly",
      targetPaths: ["services/dev-mcp/src/tools.ts"],
      checks: ["typecheck"],
    });
    expect(taskDelegated.isError).toBe(false);
    expect(taskDelegated.structuredContent.result.taskId).toMatch(/^devtask_/);

    const status = await callTool("task_status", { taskId });
    expect(status.isError).toBe(false);
    expect(status.structuredContent.result.status).toBe("completed");

    const result = await callTool("task_result", { taskId });
    expect(result.isError).toBe(false);
    expect(result.structuredContent.result.tokenLeak).toBe("[redacted]");
    expect(JSON.stringify(result.structuredContent.result)).not.toContain(GITHUB_TOKEN_FIXTURE);

    const evidence = await callTool("contract_evidence", {
      repo: REPO,
      ref: "main",
      paths: ["packages/contracts/src/mcp-effective-tools.ts"],
    });
    expect(evidence.isError).toBe(false);
    expect(evidence.structuredContent.result.files[0].sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses delegation targeting main or sensitive files", async () => {
    const mainRes = await callTool("agent_delegate", {
      repo: REPO,
      ref: "main",
      branch: "main",
      task: "Try to bypass dev-mcp branch guard",
      targetPaths: ["services/dev-mcp/src/tools.ts"],
    });
    expect(mainRes.isError).toBe(true);
    expect(mainRes.structuredContent.error.code).toBe("branch_not_allowed");

    const envRes = await callTool("agent_delegate", {
      repo: REPO,
      ref: "main",
      branch: "dev-mcp/bad-path",
      task: "Try to touch env secrets",
      targetPaths: [".env.production"],
    });
    expect(envRes.isError).toBe(true);
    expect(envRes.structuredContent.error.code).toBe("path_not_allowed");
  });
});
