/**
 * Spine Dev MCP acceptance run.
 *
 * Drives the real Dev MCP handler (services/dev-mcp/src/index.ts) as an MCP
 * client over JSON-RPC and the real sandboxed runner (runner/runner.mjs) on
 * loopback, against a real repository checkout and a real free model:
 *
 *   read a Workbench component → free model proposes a patch → isolated dev
 *   branch → baseline checks → apply → checks → commit and push → pull request
 *
 * The Worker handler runs in Node here (not workerd); its outbound requests use
 * the host's HTTPS proxy. Nothing is deployed.
 *
 * Usage (from the repository root):
 *   NODE_USE_ENV_PROXY=1 node_modules/.bin/tsx services/dev-mcp/scripts/acceptance.ts \
 *     --source <clone> --workspace <dir> --branch <prefix+name> --out <evidence.json>
 * Environment: OPENROUTER_API_KEY (may be a placeholder when a proxy injects the key).
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import worker from "../src/index";
// @ts-expect-error — plain ESM module without type declarations
import { serve } from "../runner/runner.mjs";

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    workspace: { type: "string" },
    branch: { type: "string" },
    prefix: { type: "string", default: "claude/dev-mcp-" },
    base: { type: "string", default: "main" },
    out: { type: "string" },
    port: { type: "string", default: "8788" },
  },
});
if (!values.source || !values.workspace || !values.branch || !values.out) {
  console.error("--source, --workspace, --branch and --out are required");
  process.exit(2);
}

const REPO = "SpineInnovTech/spineworkspace-live";
const COMPONENT = "apps/web/components/workbench/workbench-scoped-context-ribbon.tsx";
const TEST = "apps/web/components/workbench/workbench-scoped-context-ribbon.test.tsx";
const TASK = `In ${COMPONENT}, the three setup steps are an array literal written inline inside the JSX, so it is rebuilt on every render. Move that array to a module-level constant named SETUP_STEPS declared above the component, typed as a readonly array of { title: string; body: string; href: string; action: string }, and map over SETUP_STEPS in the JSX. Keep every title, body, href, action, class name and the rendered output exactly the same. Change nothing else.`;

const runnerSecret = randomBytes(24).toString("hex");
const ingressSecret = randomBytes(24).toString("hex");
mkdirSync(values.workspace, { recursive: true });
const server = serve(
  {
    secret: runnerSecret,
    workspace: values.workspace,
    repos: { [REPO]: { source: values.source } },
    branchPrefix: values.prefix,
  },
  Number(values.port)
);

const env = {
  ENVIRONMENT: "acceptance",
  DEV_REPO_ALLOWLIST: REPO,
  DEV_BRANCH_PREFIX: values.prefix,
  DEV_ALLOWED_TENANTS: "acceptance-tenant",
  DEV_MCP_INGRESS_SECRET: ingressSecret,
  DEV_RUNNER_URL: `http://127.0.0.1:${values.port}`,
  DEV_RUNNER_SECRET: runnerSecret,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || "proxy-injected",
  CLOUDFLARE_ACCOUNT_ID: "3b815e3cd31a7ce892c2c65ea8873387",
  CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN || "proxy-injected",
};

interface Step {
  step: string;
  tool: string;
  ok: boolean;
  auditId?: string;
  durationMs: number;
  summary: unknown;
}
const steps: Step[] = [];
const audit: unknown[] = [];
const originalLog = console.log;
console.log = (...args: unknown[]) => {
  const line = String(args[0] ?? "");
  if (line.startsWith('{"event":"dev_mcp.tool"')) audit.push(JSON.parse(line));
  else originalLog(...args);
};

let rpcId = 0;
async function rpc(method: string, params?: unknown) {
  const response = await worker.fetch(
    new Request("https://dev-mcp/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dev-mcp-ingress": ingressSecret,
        "x-spine-tenant-id": "acceptance-tenant",
        "x-spine-user-id": "acceptance-operator",
        "x-spine-dev-permissions": "dev:read,dev:write",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    }),
    env
  );
  return (await response.json()) as any;
}

async function tool(
  step: string,
  name: string,
  args: unknown,
  summarize: (result: any) => unknown = (r) => r
) {
  const started = Date.now();
  const reply = await rpc("tools/call", { name, arguments: args });
  const payload = reply.result?.structuredContent ?? {};
  const ok = reply.result?.isError === false;
  const entry: Step = {
    step,
    tool: name,
    ok,
    auditId: payload.auditId,
    durationMs: Date.now() - started,
    summary: ok ? summarize(payload.result) : payload.error,
  };
  steps.push(entry);
  originalLog(`${ok ? "✓" : "✗"} ${step} (${name}) ${entry.durationMs} ms`);
  if (!ok) originalLog(JSON.stringify(payload.error));
  return { ok, result: payload.result, error: payload.error };
}

const checkSummary = (r: any) => ({
  passed: r.passed,
  head: r.head,
  results: r.results.map((item: any) => ({
    step: item.step,
    command: item.command,
    status: item.status,
    durationMs: item.durationMs,
    outputTail: String(item.output ?? "")
      .split("\n")
      .slice(-12)
      .join("\n"),
  })),
});

const evidence: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  repo: REPO,
  base: values.base,
  branch: values.branch,
  task: TASK,
};
try {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    clientInfo: { name: "dev-mcp-acceptance", version: "1" },
  });
  evidence.server = init.result?.serverInfo;
  const list = await rpc("tools/list");
  evidence.tools = (list.result?.tools ?? []).map((item: any) => item.name);

  await tool(
    "1. read the Workbench component",
    "file_read",
    { repo: REPO, ref: values.base, path: COMPONENT },
    (r) => ({
      path: r.path,
      size: r.size,
      lines: String(r.content).split("\n").length,
    })
  );

  const free = await tool("free models available", "model_free_list", {}, (r) => ({
    count: r.models.length,
    models: r.models.map(
      (m: any) => `${m.model} (${m.contextLength}${m.supportsTools ? ", tools" : ""})`
    ),
  }));
  if (!free.ok) throw new Error("no free models");

  let proposal: any = null;
  for (let attempt = 1; attempt <= 4 && !proposal?.proposed; attempt += 1) {
    const result = await tool(
      `2. free model proposes a patch (attempt ${attempt})`,
      "patch_propose",
      {
        repo: REPO,
        ref: values.base,
        task: TASK,
        files: [COMPONENT],
        preferredModels: [
          "google/gemma-4-31b-it:free",
          "nvidia/nemotron-3-ultra-550b-a55b:free",
          "google/gemma-4-26b-a4b-it:free",
          "nvidia/nemotron-3.5-super-vl:free",
        ],
        maxOutputTokens: 6000,
      },
      (r) => ({
        proposed: r.proposed,
        reason: r.reason,
        paths: r.paths,
        check: r.check,
        model: r.model,
      })
    );
    proposal = result.result;
    if (!proposal?.proposed) await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  if (!proposal?.proposed || !proposal.check?.applies)
    throw new Error("no applicable patch was proposed");
  evidence.patch = proposal.patch;
  evidence.model = proposal.model;

  await tool("3. create the isolated dev branch", "branch_create", {
    repo: REPO,
    base: values.base,
    branch: values.branch,
  });
  await tool(
    "4a. baseline checks before the patch",
    "checks_run",
    {
      repo: REPO,
      branch: values.branch,
      package: "@spineworkspace/web",
      checks: ["test", "lint"],
      testFiles: [TEST],
    },
    checkSummary
  );
  await tool(
    "3b. apply the patch on the dev branch",
    "patch_apply",
    { repo: REPO, branch: values.branch, patch: proposal.patch },
    (r) => ({ paths: r.paths, diffStat: r.diffStat })
  );
  const checks = await tool(
    "4b. checks after the patch",
    "checks_run",
    {
      repo: REPO,
      branch: values.branch,
      package: "@spineworkspace/web",
      checks: ["test", "lint"],
      testFiles: [TEST],
    },
    checkSummary
  );
  evidence.checksPassed = checks.result?.passed ?? false;

  await tool(
    "5a. commit and push the dev branch",
    "commit_push",
    {
      repo: REPO,
      branch: values.branch,
      message:
        "refactor(web): hoist Workbench ribbon setup steps to a module constant\n\nProposed by a free model through Spine Dev MCP (acceptance run).",
    },
    (r) => ({ commit: r.commit, committedFiles: r.committedFiles, pushed: r.pushed })
  );
  await tool("5b. open a pull request for review", "pull_request_create", {
    repo: REPO,
    branch: values.branch,
    base: values.base,
    title: "refactor(web): hoist Workbench ribbon setup steps (Spine Dev MCP acceptance)",
    body: "Proposed by a free model through Spine Dev MCP. See the acceptance evidence.",
  });
  await tool(
    "deployment state (read-only)",
    "deploy_status",
    { provider: "cloudflare", target: "spineworkspace-web" },
    (r) => ({
      supported: r.supported,
      error: r.error,
      latest: r.deployments?.[0] && {
        createdOn: r.deployments[0].createdOn,
        versions: r.deployments[0].versions,
      },
    })
  );
} catch (error) {
  evidence.failure = error instanceof Error ? error.message : String(error);
} finally {
  evidence.finishedAt = new Date().toISOString();
  evidence.steps = steps;
  evidence.audit = audit;
  writeFileSync(values.out, JSON.stringify(evidence, null, 2));
  server.close();
  console.log = originalLog;
  console.log(`evidence: ${values.out}`);
}
