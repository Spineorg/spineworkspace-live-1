// GitHub adapter — mirror and public distribution role only.
//
// It may open pull requests against distribution repositories and read build
// status. It is not the authority for this repository's source and it must not
// trigger delivery pipelines: that belongs to Bitbucket Pipelines.
import { collectPages, requireToken, sanitize, SourceProviderError } from "./types.mjs";

const API = "https://api.github.com";

export function createGithubProvider({ config = {}, fetchImpl = globalThis.fetch } = {}) {
  const headersFor = (extra = {}) => {
    const token = requireToken(config, "githubToken", "GitHub");
    return {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...extra,
    };
  };

  async function call(url, init = {}) {
    const response = await fetchImpl(url, { ...init, headers: headersFor(init.headers ?? {}) });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { raw: sanitize(text) };
    }
    if (!response.ok) {
      throw new SourceProviderError(
        "github_error",
        `${response.status}: ${body?.message ?? sanitize(text)}`,
        {
          status: response.status,
          retryable: response.status === 429 || response.status >= 500,
        }
      );
    }
    return body;
  }

  return {
    name: "github",
    role: "mirror",

    async openPullRequest({ repo, source, target, title, description = "" }) {
      const body = await call(`${API}/repos/${repo}/pulls`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, body: description, head: source, base: target }),
      });
      return { provider: "github", id: body?.number ?? null, url: body?.html_url ?? null };
    },

    async listPipelines({ repo }) {
      const runs = await collectPages(fetchImpl, `${API}/repos/${repo}/actions/runs?per_page=50`, {
        headers: headersFor(),
        code: "github_error",
      });
      return runs.map((run) => ({
        uuid: String(run.id),
        state: run.conclusion ?? run.status,
        ref: run.head_branch,
      }));
    },

    async getPipeline({ repo, uuid }) {
      return call(`${API}/repos/${repo}/actions/runs/${uuid}`);
    },

    async triggerPipeline() {
      // Fail closed: a mirror does not own delivery.
      throw new SourceProviderError(
        "not_supported",
        "GitHub is the mirror and public distribution channel; delivery builds run in Bitbucket Pipelines"
      );
    },
  };
}
