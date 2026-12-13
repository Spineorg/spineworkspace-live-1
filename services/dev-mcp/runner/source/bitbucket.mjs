// Bitbucket Cloud 2.0 adapter — canonical source and Pipelines.
//
// Authentication: OAuth 2.0 access token (Bearer) or an Atlassian API token
// (Basic, `email:token`). App Passwords are deprecated and not supported here.
// Scopes: `repository:read` to inspect; `repository:write` and `pipeline:write`
// only for the operations that create or trigger.
import { collectPages, requireToken, sanitize, SourceProviderError } from "./types.mjs";

const API = "https://api.bitbucket.org/2.0";

function authHeaders(config) {
  const bearer = config.bitbucketAccessToken;
  if (typeof bearer === "string" && bearer.trim() !== "") {
    return { authorization: `Bearer ${bearer}` };
  }
  const token = requireToken(config, "bitbucketApiToken", "Bitbucket");
  const username = config.bitbucketUsername;
  if (!username) {
    throw new SourceProviderError(
      "missing_credential",
      "Bitbucket API token authentication requires bitbucketUsername"
    );
  }
  const basic = Buffer.from(`${username}:${token}`).toString("base64");
  return { authorization: `Basic ${basic}` };
}

function path(config, repo) {
  // Accept both "workspace/slug" and an explicit override.
  const [workspace, slug] = String(repo).split("/");
  if (!workspace || !slug)
    throw new SourceProviderError(
      "invalid_repo",
      `Bitbucket repository must be workspace/slug: ${repo}`
    );
  return `${workspace}/${slug}`;
}

async function call(fetchImpl, config, url, init = {}) {
  const headers = { accept: "application/json", ...authHeaders(config), ...(init.headers ?? {}) };
  const response = await fetchImpl(url, { ...init, headers });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: sanitize(text) };
  }
  if (!response.ok) {
    const detail = body?.error?.message ?? body?.message ?? sanitize(text);
    throw new SourceProviderError("bitbucket_error", `${response.status}: ${detail}`, {
      status: response.status,
      retryable: response.status === 429 || response.status >= 500,
    });
  }
  return body;
}

export function createBitbucketProvider({ config = {}, fetchImpl = globalThis.fetch } = {}) {
  const repoPath = (repo) => path(config, repo);

  return {
    name: "bitbucket",
    role: "canonical",

    async listRepositories({ workspace } = {}) {
      const space = workspace ?? config.bitbucketWorkspace;
      if (!space)
        throw new SourceProviderError("invalid_repo", "listRepositories requires a workspace");
      return collectPages(fetchImpl, `${API}/repositories/${space}`, {
        headers: { accept: "application/json", ...authHeaders(config) },
        code: "bitbucket_error",
      });
    },

    async openPullRequest({ repo, source, target, title, description = "" }) {
      const body = await call(
        fetchImpl,
        config,
        `${API}/repositories/${repoPath(repo)}/pullrequests`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title,
            description,
            source: { branch: { name: source } },
            destination: { branch: { name: target } },
            close_source_branch: false,
          }),
        }
      );
      return { provider: "bitbucket", id: body?.id ?? null, url: body?.links?.html?.href ?? null };
    },

    async listPipelines({ repo, query = "" }) {
      return collectPages(fetchImpl, `${API}/repositories/${repoPath(repo)}/pipelines/${query}`, {
        headers: { accept: "application/json", ...authHeaders(config) },
        code: "bitbucket_error",
      });
    },

    async getPipeline({ repo, uuid, steps = false }) {
      const base = `${API}/repositories/${repoPath(repo)}/pipelines/${encodeURIComponent(uuid)}`;
      const pipeline = await call(fetchImpl, config, base);
      if (!steps) return pipeline;
      const stepList = await call(fetchImpl, config, `${base}/steps`);
      return { ...pipeline, steps: stepList?.values ?? [] };
    },

    async getPipelineSteps({ repo, uuid }) {
      const body = await call(
        fetchImpl,
        config,
        `${API}/repositories/${repoPath(repo)}/pipelines/${encodeURIComponent(uuid)}/steps`
      );
      return body?.values ?? [];
    },

    async getStepLog({ repo, uuid, stepUuid }) {
      const url = `${API}/repositories/${repoPath(repo)}/pipelines/${encodeURIComponent(uuid)}/steps/${encodeURIComponent(stepUuid)}/log`;
      const headers = { ...authHeaders(config) };
      const response = await fetchImpl(url, { headers });
      const text = await response.text();
      if (!response.ok) {
        throw new SourceProviderError("bitbucket_error", `log ${response.status}`, {
          status: response.status,
        });
      }
      // Logs are sanitized before they leave the runner.
      return sanitize(text);
    },

    async triggerPipeline({ repo, target = {}, variables = [] }) {
      const body = await call(
        fetchImpl,
        config,
        `${API}/repositories/${repoPath(repo)}/pipelines/`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            target: {
              type: "pipeline_ref_target",
              ref_type: target.refType ?? "branch",
              ref_name: target.refName ?? "main",
              selector: target.selector,
            },
            variables: variables.map((v) => ({
              key: v.key,
              value: v.value,
              secured: Boolean(v.secured),
            })),
          }),
        }
      );
      return {
        uuid: body?.uuid ?? null,
        buildNumber: body?.build_number ?? null,
        state: body?.state?.name ?? null,
      };
    },
  };
}
