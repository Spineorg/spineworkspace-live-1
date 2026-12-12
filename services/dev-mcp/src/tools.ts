/**
 * Spine Dev MCP tools. Each tool belongs to one registered capability
 * (config/capabilities/mcp-global.json → dev-mcp) and one tier. Repository
 * work runs in the sandboxed runner; the Worker validates, authorizes,
 * routes and audits.
 */
import { z } from "zod";
import { FreeModelError } from "@spineworkspace/model-gateway/src/free-models";
import {
  checkDevBranch,
  checkPatch,
  checkPath,
  checkRef,
  checkRepo,
  scrub,
  type Caller,
  type DevPolicy,
  type Tier,
} from "./policy";
import { freeModels, loadDelegatedTask, runner, saveDelegatedTask, type Env } from "./runtime";

export interface ToolContext {
  env: Env;
  policy: DevPolicy;
  caller: Caller;
  fetchImpl: typeof fetch;
}

export interface DevTool {
  name: string;
  capability: string;
  tier: Tier;
  isAlias?: boolean;
  description: string;
  input: z.ZodType;
  run(args: any, context: ToolContext): Promise<unknown>;
}

const repo = z.string().describe("owner/name, from the Dev MCP repository allowlist");
const ref = z.string().default("main").describe("Branch, tag or commit to read");
const CHECKS = ["lint", "typecheck", "test", "build"] as const;

/** A workspace package name such as @spineworkspace/web or spineworkspace-loader-service. */
const packageName = z
  .string()
  .regex(/^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]{0,100}$/)
  .describe("Workspace package name (pnpm --filter)");

const PATCH_INSTRUCTIONS = `You change source code in a TypeScript monorepo.
Answer with exactly one unified diff in a single \`\`\`diff fenced block and nothing else.
Use paths relative to the repository root with a/ and b/ prefixes.
Change only the files you were given. Keep the change minimal and keep existing style.`;

function extractDiff(text: string | null): string | null {
  if (!text) return null;
  const fenced = /```(?:diff|patch)?\s*\n([\s\S]*?)```/.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  return /^(diff --git |--- )/m.test(body) ? `${body}\n` : null;
}

async function cloudflareDeployments(env: Env, script: string, fetchImpl: typeof fetch) {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN)
    return { supported: false, reason: "Cloudflare read-only token is not configured" };
  const response = await fetchImpl(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${encodeURIComponent(script)}/deployments`,
    {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    }
  );
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok || body?.success === false)
    return { supported: true, error: `cloudflare_${response.status}` };
  const deployments: any[] = body?.result?.deployments ?? [];
  return {
    supported: true,
    script,
    deployments: deployments.slice(0, 5).map((item) => ({
      id: item.id,
      createdOn: item.created_on,
      source: item.source,
      versions: (item.versions ?? []).map((version: any) => ({
        versionId: version.version_id,
        percentage: version.percentage,
      })),
    })),
  };
}

function workerName(config: string): string | null {
  const toml = /^\s*name\s*=\s*"([a-z0-9-]+)"/m.exec(config);
  if (toml) return toml[1];
  const json = /"name"\s*:\s*"([a-z0-9-]+)"/.exec(config);
  return json ? json[1] : null;
}

export const TOOLS: DevTool[] = [
  {
    name: "repo_list",
    capability: "dev.repo.discover",
    tier: "read",
    description: "List the repositories Dev MCP may work on and the dev-branch prefix.",
    input: z.object({}).strict(),
    run: async (_args, { policy }) => ({
      repositories: policy.repos,
      branchPrefix: policy.branchPrefix,
    }),
  },
  {
    name: "repo_branches",
    capability: "dev.repo.discover",
    tier: "read",
    description: "List branches of an allowed repository.",
    input: z.object({ repo, prefix: z.string().max(100).optional() }).strict(),
    run: (args, c) =>
      runner(
        c.env,
        "branches",
        { repo: checkRepo(c.policy, args.repo), prefix: args.prefix },
        c.caller
      ),
  },
  {
    name: "repo_tree",
    capability: "dev.repo.discover",
    tier: "read",
    description: "List files under a directory at a ref.",
    input: z.object({ repo, ref, path: z.string().default("") }).strict(),
    run: (args, c) =>
      runner(
        c.env,
        "tree",
        {
          repo: checkRepo(c.policy, args.repo),
          ref: checkRef(args.ref),
          path: checkPath(args.path, { allowRoot: true }),
        },
        c.caller
      ),
  },
  {
    name: "code_search",
    capability: "dev.repo.discover",
    tier: "read",
    description: "Search file contents at a ref (fixed string, case-insensitive).",
    input: z
      .object({ repo, ref, query: z.string().min(2).max(200), path: z.string().default("") })
      .strict(),
    run: (args, c) =>
      runner(
        c.env,
        "search",
        {
          repo: checkRepo(c.policy, args.repo),
          ref: checkRef(args.ref),
          query: args.query,
          path: checkPath(args.path, { allowRoot: true }),
        },
        c.caller
      ),
  },
  {
    name: "file_read",
    capability: "dev.code.read",
    tier: "read",
    description: "Read one source file at a ref. Secret, credential and CI files are refused.",
    input: z.object({ repo, ref, path: z.string() }).strict(),
    run: (args, c) =>
      runner(
        c.env,
        "read",
        {
          repo: checkRepo(c.policy, args.repo),
          ref: checkRef(args.ref),
          path: checkPath(args.path),
        },
        c.caller
      ),
  },
  {
    name: "model_free_list",
    capability: "dev.model.free_infer",
    tier: "read",
    description: "List free models available to Dev MCP, with tool support and context length.",
    input: z.object({ requireTools: z.boolean().default(false) }).strict(),
    run: async (args, c) => {
      const models = await freeModels(c.env, c.fetchImpl).models();
      return { models: args.requireTools ? models.filter((model) => model.supportsTools) : models };
    },
  },
  {
    name: "model_free_chat",
    capability: "dev.model.free_infer",
    tier: "read",
    description: "Run a chat completion on a free model only. Never falls back to a paid model.",
    input: z
      .object({
        messages: z
          .array(
            z.object({
              role: z.enum(["system", "user", "assistant"]),
              content: z.string().max(200_000),
            })
          )
          .min(1)
          .max(50),
        preferredModels: z.array(z.string().max(200)).max(10).optional(),
        maxOutputTokens: z.number().int().min(16).max(16_384).default(2048),
        retryBudget: z.number().int().min(1).max(6).default(3),
      })
      .strict(),
    run: async (args, c) => freeModels(c.env, c.fetchImpl).chat(scrub(args)),
  },
  {
    name: "patch_propose",
    capability: "dev.code.edit",
    tier: "read",
    description:
      "Task → repository context → free-model inference → proposed unified diff, checked against the base ref. Nothing is written.",
    input: z
      .object({
        repo,
        ref,
        task: z.string().min(10).max(4000),
        files: z.array(z.string()).min(1).max(8),
        preferredModels: z.array(z.string().max(200)).max(10).optional(),
        maxOutputTokens: z.number().int().min(256).max(16_384).default(4096),
      })
      .strict(),
    run: async (args, c) => {
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const files = await Promise.all(
        (args.files as string[]).map(async (path) => {
          const file = await runner<{ path: string; content: string }>(
            c.env,
            "read",
            { repo: repoName, ref: base, path: checkPath(path) },
            c.caller
          );
          return file;
        })
      );
      const context = files
        .map((file) => `File: ${file.path}\n\`\`\`\n${file.content}\n\`\`\``)
        .join("\n\n");
      const result = await freeModels(c.env, c.fetchImpl).chat({
        messages: scrub([
          { role: "system" as const, content: PATCH_INSTRUCTIONS },
          { role: "user" as const, content: `Task: ${args.task}\n\n${context}` },
        ]),
        preferredModels: args.preferredModels,
        maxOutputTokens: args.maxOutputTokens,
        temperature: 0.1,
      });
      const diff = extractDiff(result.message.content);
      const usage = {
        endpointId: result.endpointId,
        model: result.model,
        usage: result.usage,
        costUsd: result.costUsd,
        attempts: result.attempts,
      };
      if (!diff)
        return {
          proposed: false,
          reason: "model_returned_no_diff",
          raw: result.message.content?.slice(0, 4000),
          model: usage,
        };
      const allowed = new Set((args.files as string[]).map((path) => checkPath(path)));
      const { paths } = checkPatch(diff);
      const outside = paths.filter((path) => !allowed.has(path));
      if (outside.length)
        return {
          proposed: false,
          reason: "patch_touches_other_files",
          paths: outside,
          model: usage,
        };
      const check = await runner(
        c.env,
        "patch_check",
        { repo: repoName, ref: base, patch: diff },
        c.caller
      );
      return { proposed: true, patch: diff, paths, check, model: usage };
    },
  },
  {
    name: "branch_create",
    capability: "dev.git.action",
    tier: "write",
    description:
      "Create an isolated dev branch (must carry the dev prefix) from a base ref in the sandbox.",
    input: z.object({ repo, base: ref, branch: z.string() }).strict(),
    run: (args, c) =>
      runner(
        c.env,
        "branch_create",
        {
          repo: checkRepo(c.policy, args.repo),
          base: checkRef(args.base),
          branch: checkDevBranch(c.policy, args.branch),
        },
        c.caller
      ),
  },
  {
    name: "patch_apply",
    capability: "dev.code.edit",
    tier: "write",
    description:
      "Apply a unified diff to a dev branch in the sandbox. Secret, CI and binary changes are refused.",
    input: z.object({ repo, branch: z.string(), patch: z.string() }).strict(),
    run: (args, c) => {
      const { patch, paths } = checkPatch(args.patch);
      return runner(
        c.env,
        "patch_apply",
        {
          repo: checkRepo(c.policy, args.repo),
          branch: checkDevBranch(c.policy, args.branch),
          patch,
          paths,
        },
        c.caller
      );
    },
  },
  {
    name: "checks_run",
    capability: "dev.checks.run",
    tier: "write",
    description:
      "Run allowlisted package scripts (lint, typecheck, test, build) on a dev branch in the sandbox.",
    input: z
      .object({
        repo,
        branch: z.string(),
        package: packageName,
        checks: z.array(z.enum(CHECKS)).min(1).max(4),
        testFiles: z.array(z.string()).max(10).optional(),
      })
      .strict(),
    run: (args, c) =>
      runner(
        c.env,
        "checks",
        {
          repo: checkRepo(c.policy, args.repo),
          branch: checkDevBranch(c.policy, args.branch),
          package: args.package,
          checks: args.checks,
          testFiles: (args.testFiles ?? []).map((path: string) => checkPath(path)),
        },
        c.caller
      ),
  },
  {
    name: "commit_push",
    capability: "dev.git.action",
    tier: "write",
    description:
      "Commit the dev branch's changes and push the dev branch. Never pushes any other branch.",
    input: z.object({ repo, branch: z.string(), message: z.string().min(10).max(2000) }).strict(),
    run: (args, c) =>
      runner(
        c.env,
        "commit_push",
        {
          repo: checkRepo(c.policy, args.repo),
          branch: checkDevBranch(c.policy, args.branch),
          message: args.message,
          author: { tenantId: c.caller.tenantId, userId: c.caller.userId },
        },
        c.caller
      ),
  },
  {
    name: "pull_request_create",
    capability: "dev.git.action",
    tier: "review",
    description: "Open a pull request from a dev branch for human review. Dev MCP never merges.",
    input: z
      .object({
        repo,
        branch: z.string(),
        base: ref,
        title: z.string().min(5).max(200),
        body: z.string().max(20_000),
      })
      .strict(),
    run: (args, c) =>
      runner(
        c.env,
        "pr_create",
        {
          repo: checkRepo(c.policy, args.repo),
          branch: checkDevBranch(c.policy, args.branch),
          base: checkRef(args.base),
          title: args.title,
          body: args.body,
        },
        c.caller
      ),
  },
  {
    name: "deploy_status",
    capability: "dev.deploy.inspect",
    tier: "read",
    description:
      "Read deployment state. Cloudflare Workers and Vercel are supported; Replit and Lovable are reported as unsupported.",
    input: z
      .object({
        provider: z.enum(["cloudflare", "vercel", "replit", "lovable"]),
        target: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
      })
      .strict(),
    run: async (args, c) => {
      if (args.provider === "cloudflare")
        return cloudflareDeployments(c.env, args.target, c.fetchImpl);
      if (args.provider === "vercel") {
        if (!c.env.VERCEL_TOKEN)
          return { supported: false, reason: "Vercel token is not configured" };
        const query = new URLSearchParams({
          projectId: args.target,
          limit: "5",
          ...(c.env.VERCEL_TEAM_ID ? { teamId: c.env.VERCEL_TEAM_ID } : {}),
        });
        const response = await c.fetchImpl(`https://api.vercel.com/v6/deployments?${query}`, {
          headers: { authorization: `Bearer ${c.env.VERCEL_TOKEN}` },
          signal: AbortSignal.timeout(20_000),
        });
        const body: any = await response.json().catch(() => ({}));
        if (!response.ok) return { supported: true, error: `vercel_${response.status}` };
        return {
          supported: true,
          deployments: (body.deployments ?? []).map((item: any) => ({
            id: item.uid,
            url: item.url,
            state: item.state ?? item.readyState,
            target: item.target,
            createdAt: item.created,
          })),
        };
      }
      return {
        supported: false,
        reason:
          args.provider === "replit"
            ? "Replit exposes no deployment API to this connector"
            : "Lovable deployments are read through Lovable with the person's own sign-in, not by this server",
      };
    },
  },
  {
    name: "lovable_projects",
    capability: "dev.lovable.inspect",
    tier: "read",
    description:
      "Read the Lovable projects Spine has paired (contracts/frontend-pairing). Lovable's own API needs the person's sign-in.",
    input: z.object({ repo, ref }).strict(),
    run: async (args, c) => {
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const tree = await runner<{ entries: { path: string; type: string }[] }>(
        c.env,
        "tree",
        { repo: repoName, ref: base, path: "contracts/frontend-pairing/environments" },
        c.caller
      );
      const records = await Promise.all(
        tree.entries
          .filter((entry) => entry.type === "file" && entry.path.endsWith(".lovable.json"))
          .map(async (entry) => {
            const file = await runner<{ content: string }>(
              c.env,
              "read",
              { repo: repoName, ref: base, path: entry.path },
              c.caller
            );
            try {
              return { path: entry.path, record: JSON.parse(file.content) };
            } catch {
              return { path: entry.path, error: "invalid_json" };
            }
          })
      );
      return { source: "spine-pairing-records", projects: records };
    },
  },
  {
    name: "design_read",
    capability: "dev.design.inspect",
    tier: "read",
    description:
      "Read design-system sources (packages/design-system, packages/ui) and, when configured, a Figma file summary.",
    input: z
      .object({
        repo,
        ref,
        path: z.string().default("packages/design-system/src"),
        figmaFileKey: z
          .string()
          .regex(/^[A-Za-z0-9]{10,64}$/)
          .optional(),
      })
      .strict(),
    run: async (args, c) => {
      const path = checkPath(args.path);
      if (!/^packages\/(design-system|ui)(\/|$)/.test(path))
        return {
          error: "path_not_allowed",
          reason: "Design reads are limited to packages/design-system and packages/ui",
        };
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const local = /\.[a-z0-9]+$/i.test(path)
        ? await runner(c.env, "read", { repo: repoName, ref: base, path }, c.caller)
        : await runner(c.env, "tree", { repo: repoName, ref: base, path }, c.caller);
      let figma: unknown = undefined;
      if (args.figmaFileKey) {
        if (!c.env.FIGMA_ACCESS_TOKEN)
          figma = { supported: false, reason: "Figma token is not configured" };
        else {
          const response = await c.fetchImpl(
            `https://api.figma.com/v1/files/${args.figmaFileKey}?depth=1`,
            {
              headers: { "x-figma-token": c.env.FIGMA_ACCESS_TOKEN },
              signal: AbortSignal.timeout(20_000),
            }
          );
          const body: any = await response.json().catch(() => ({}));
          figma = response.ok
            ? {
                name: body.name,
                lastModified: body.lastModified,
                pages: (body.document?.children ?? []).map((page: any) => page.name),
              }
            : { error: `figma_${response.status}` };
        }
      }
      return { local, ...(figma ? { figma } : {}) };
    },
  },
  {
    name: "deploy_manifest_prepare",
    capability: "dev.manifest.prepare",
    tier: "read",
    description:
      "Prepare a deployment manifest and rollback plan from config/deployments/deployment-ownership.json. It deploys nothing; every production step needs human approval.",
    input: z
      .object({
        repo,
        ref,
        units: z
          .array(z.string().regex(/^[a-z0-9-]{1,64}$/))
          .min(1)
          .max(30),
      })
      .strict(),
    run: async (args, c) => {
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const file = await runner<{ content: string }>(
        c.env,
        "read",
        { repo: repoName, ref: base, path: "config/deployments/deployment-ownership.json" },
        c.caller
      );
      const ownership = JSON.parse(file.content) as {
        units: any[];
        deployers: any[];
        sharedGate?: unknown;
      };
      const primary = ownership.deployers.find(
        (d) => d.status === "primary" && d.environments?.includes("production")
      );
      const steps = await Promise.all(
        (args.units as string[]).map(async (id) => {
          const unit = ownership.units.find((item) => item.id === id);
          if (!unit) return { unit: id, error: "unknown_unit" };
          if (unit.external || !unit.releaseTarget || !unit.config)
            return {
              unit: id,
              releaseTarget: false,
              note: unit.note ?? "Not released from this repository",
            };
          const config = await runner<{ content: string }>(
            c.env,
            "read",
            { repo: repoName, ref: base, path: checkPath(unit.config) },
            c.caller
          );
          const worker = workerName(config.content);
          const live = worker
            ? await cloudflareDeployments(c.env, worker, c.fetchImpl)
            : { supported: false };
          const current = (live as any).deployments?.[0]?.versions?.[0]?.versionId ?? null;
          return {
            unit: id,
            tier: unit.tier,
            worker,
            config: unit.config,
            deployer: primary?.id ?? null,
            currentVersion: current,
            rollback:
              current && worker
                ? {
                    command: ["wrangler", "rollback", current, "--name", worker],
                    note: "Roll back to the version live before this release",
                  }
                : { note: "Record the live version before release; it is the rollback target" },
          };
        })
      );
      return {
        ref: base,
        approvalRequired: true,
        gates: ownership.sharedGate ?? null,
        deployer: primary ?? null,
        steps,
        note: "Dev MCP prepares this plan only. Deployment runs through the release authority after human approval.",
      };
    },
  },
  {
    name: "agent_discover",
    capability: "dev.agent.discover",
    tier: "read",
    description:
      "Discover available Spine Dev MCP development agents, free-model routing capabilities, and allowlisted repository targets.",
    input: z
      .object({
        capability: z.string().max(120).optional(),
      })
      .strict(),
    run: async (args, c) => {
      const runnerConfigured = Boolean(c.env.DEV_RUNNER || c.env.DEV_RUNNER_URL?.trim());
      const configuredEndpoints = [
        ...(c.env.OPENROUTER_API_KEY?.trim() ? ["openrouter"] : []),
        ...(c.env.OLLAMA_BASE_URL?.trim() ? ["ollama"] : []),
        ...(c.env.FREE_MODEL_ENDPOINTS?.trim() ? ["openai-compatible"] : []),
      ];
      let modelCount = 0;
      if (configuredEndpoints.length > 0) {
        const models = await freeModels(c.env, c.fetchImpl)
          .models()
          .catch(() => []);
        modelCount = models.length;
      }
      const freeModelStatus = {
        configured: configuredEndpoints.length > 0,
        endpoints: configuredEndpoints,
        availableFreeModels: modelCount,
      };

      const agents = [
        {
          id: "free-model-patch-agent",
          role: "Code Patch & Check Agent",
          plane: "development",
          requiresApprovalToMerge: true,
          capabilities: [
            "dev.repo.discover",
            "dev.code.read",
            "dev.code.edit",
            "dev.git.action",
            "dev.checks.run",
            "dev.model.free_infer",
          ],
          status: runnerConfigured ? "ready" : "runner_unconfigured",
        },
        {
          id: "contract-evidence-agent",
          role: "Contract & Deployment Evidence Inspector",
          plane: "development",
          requiresApprovalToMerge: true,
          capabilities: [
            "dev.deploy.inspect",
            "dev.design.inspect",
            "dev.manifest.prepare",
            "dev.contract.evidence",
          ],
          status: runnerConfigured ? "ready" : "runner_unconfigured",
        },
        {
          id: "lovable-sync-agent",
          role: "Lovable Consumer Contract Verifier",
          plane: "development",
          requiresApprovalToMerge: true,
          capabilities: ["dev.lovable.inspect", "dev.contract.evidence"],
          status: "ready",
        },
      ];

      const filtered = args.capability
        ? agents.filter((a) => a.capabilities.includes(args.capability))
        : agents;

      return {
        plane: "development",
        allowlistedRepos: c.policy.repos,
        branchPrefix: c.policy.branchPrefix,
        runnerConfigured,
        freeModels: freeModelStatus,
        agents: filtered,
      };
    },
  },
  {
    name: "agent_delegate",
    capability: "dev.agent.delegate",
    tier: "write",
    description:
      "Delegate a bounded coding task on an allowlisted repo and isolated dev-mcp/ branch to the sandboxed runner for human-reviewed PR output.",
    input: z
      .object({
        repo,
        ref,
        branch: z.string().min(1),
        task: z.string().min(5).max(4000),
        targetPaths: z.array(z.string()).min(1).max(30),
        checks: z.array(z.enum(CHECKS)).max(4).default(["typecheck", "test"]),
        agentId: z.string().min(1).max(80).default("free-model-patch-agent"),
      })
      .strict(),
    run: async (args, c) => {
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const branch = checkDevBranch(c.policy, args.branch);
      const safePaths = args.targetPaths.map(checkPath);
      const taskId = `devtask_${crypto.randomUUID()}`;
      const delegated = await runner<{ status?: string; runId?: string; detail?: string }>(
        c.env,
        "agent_delegate",
        {
          taskId,
          agentId: args.agentId,
          repo: repoName,
          ref: base,
          branch,
          task: args.task,
          targetPaths: safePaths,
          checks: args.checks,
          requestedBy: c.caller.userId,
        },
        c.caller
      );
      const record = {
        taskId,
        tenantId: c.caller.tenantId,
        userId: c.caller.userId,
        correlationId: c.caller.correlationId,
        agentId: args.agentId,
        repo: repoName,
        ref: base,
        branch,
        status: typeof delegated.status === "string" ? delegated.status : "queued",
        targetPaths: safePaths,
        checks: args.checks,
        result: delegated,
        updatedAt: new Date().toISOString(),
      };
      await saveDelegatedTask(c.env, record);
      return {
        taskId: record.taskId,
        agentId: record.agentId,
        repo: record.repo,
        branch: record.branch,
        targetPaths: record.targetPaths,
        checks: record.checks,
        status: record.status,
        approvalRequiredToMerge: true,
      };
    },
  },
  {
    name: "task_status",
    capability: "dev.task.status",
    tier: "read",
    description: "Inspect status for a delegated Dev MCP task scoped to the verified caller tenant.",
    input: z
      .object({
        taskId: z.string().min(1).max(120),
      })
      .strict(),
    run: async (args, c) => {
      const stored = await loadDelegatedTask(c.env, args.taskId, c.caller.tenantId);
      if (c.env.DEV_RUNNER || c.env.DEV_RUNNER_URL?.trim()) {
        const live = await runner<Record<string, unknown>>(
          c.env,
          "task_status",
          { taskId: args.taskId },
          c.caller
        ).catch(() => null);
        if (live) {
          return { taskId: args.taskId, tenantId: c.caller.tenantId, ...live };
        }
      }
      if (!stored) {
        throw Object.assign(new Error("Delegated task not found for caller tenant"), {
          code: "task_not_found",
        });
      }
      return {
        taskId: stored.taskId,
        agentId: stored.agentId,
        repo: stored.repo,
        branch: stored.branch,
        status: stored.status,
        checks: stored.checks,
        updatedAt: stored.updatedAt,
      };
    },
  },
  {
    name: "task_result",
    capability: "dev.task.result",
    tier: "read",
    description:
      "Retrieve scrubbed diff summary, check outputs, and evidence references for a delegated Dev MCP task.",
    input: z
      .object({
        taskId: z.string().min(1).max(120),
      })
      .strict(),
    run: async (args, c) => {
      const stored = await loadDelegatedTask(c.env, args.taskId, c.caller.tenantId);
      if (c.env.DEV_RUNNER || c.env.DEV_RUNNER_URL?.trim()) {
        const live = await runner<Record<string, unknown>>(
          c.env,
          "task_result",
          { taskId: args.taskId },
          c.caller
        ).catch(() => null);
        if (live) {
          return scrub({ taskId: args.taskId, tenantId: c.caller.tenantId, ...live });
        }
      }
      if (!stored) {
        throw Object.assign(new Error("Delegated task result not found for caller tenant"), {
          code: "task_not_found",
        });
      }
      return scrub({
        taskId: stored.taskId,
        agentId: stored.agentId,
        repo: stored.repo,
        branch: stored.branch,
        status: stored.status,
        targetPaths: stored.targetPaths,
        checks: stored.checks,
        result: stored.result ?? null,
        updatedAt: stored.updatedAt,
      });
    },
  },
  {
    name: "contract_evidence",
    capability: "dev.contract.evidence",
    tier: "read",
    description:
      "Collect SHA-256 digests, line counts, and scrubbed contract evidence for allowlisted repository contracts and manifests.",
    input: z
      .object({
        repo,
        ref,
        paths: z.array(z.string()).min(1).max(20),
      })
      .strict(),
    run: async (args, c) => {
      const repoName = checkRepo(c.policy, args.repo);
      const base = checkRef(args.ref);
      const evidence = await Promise.all(
        (args.paths as string[]).map(async (rawPath) => {
          const safePath = checkPath(rawPath);
          const file = await runner<{ content: string; size?: number }>(
            c.env,
            "read",
            { repo: repoName, ref: base, path: safePath },
            c.caller
          );
          const digestBytes = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(file.content ?? "")
          );
          const sha256 = Array.from(new Uint8Array(digestBytes), (b) =>
            b.toString(16).padStart(2, "0")
          ).join("");
          return {
            path: safePath,
            ref: base,
            sha256,
            bytes: file.size ?? file.content.length,
            lines: (file.content ?? "").split("\n").length,
          };
        })
      );
      return {
        repo: repoName,
        ref: base,
        correlationId: c.caller.correlationId,
        files: evidence,
      };
    },
  },
];

// Canonical orchestration lifecycle aliases expected by host callers (agent_list -> agent_discover, task_delegate -> agent_delegate).
const DISCOVER_TOOL = TOOLS.find((t) => t.name === "agent_discover")!;
const DELEGATE_TOOL = TOOLS.find((t) => t.name === "agent_delegate")!;
TOOLS.push(
  {
    name: "agent_list",
    capability: DISCOVER_TOOL.capability,
    tier: DISCOVER_TOOL.tier,
    isAlias: true,
    description: DISCOVER_TOOL.description,
    input: DISCOVER_TOOL.input,
    run: DISCOVER_TOOL.run,
  },
  {
    name: "task_delegate",
    capability: DELEGATE_TOOL.capability,
    tier: DELEGATE_TOOL.tier,
    isAlias: true,
    description: DELEGATE_TOOL.description,
    input: DELEGATE_TOOL.input,
    run: DELEGATE_TOOL.run,
  }
);

export function toolByName(name: string): DevTool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

export function toolsForCapability(capability: string): DevTool[] {
  return TOOLS.filter((tool) => tool.capability === capability);
}

export function describeError(error: unknown): { code: string; message: string } {
  if (error instanceof FreeModelError)
    return { code: `model_${error.code}`, message: error.message };
  if (error instanceof z.ZodError)
    return {
      code: "invalid_arguments",
      message: error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    };
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as any).code === "string"
  )
    return {
      code: (error as { code: string }).code,
      message: String((error as { message?: unknown }).message ?? ""),
    };
  return { code: "tool_failed", message: "The tool failed" };
}
