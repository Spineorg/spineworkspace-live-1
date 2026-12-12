/**
 * Installation-scoped GitHub extraction for organization installations
 * (a GitHub App installed on an organization, brokered by Vercel Connect).
 *
 * An installation token cannot call `/user/*`, so repositories come from
 * `GET /installation/repositories`, and issues and pull requests are read per
 * repository. Each call reads exactly one page and returns an opaque,
 * resumable cursor; the caller decides how many pages fit in a run.
 *
 * Pure apart from the injected `fetch`: no token is stored, logged or returned.
 */
import { isPullRequestIssue, mapIssue, mapPullRequest, mapRepository, type NormalizedEntity } from "./github-spine-mapping";

export type GitHubInstallationEntity = "repository" | "task" | "pull_request";

export interface GitHubInstallationRecord {
  readonly entityType: GitHubInstallationEntity;
  readonly sourceId: string;
  readonly name: string;
  /** The source's own modification time, ISO 8601 with milliseconds. */
  readonly observedAt: string;
  readonly data: Record<string, unknown>;
}

export interface GitHubInstallationPage {
  readonly records: GitHubInstallationRecord[];
  readonly nextCursor: string | null;
  /** The installation's account (organization or user) when observed. */
  readonly accountLogin: string | null;
}

export class GitHubInstallationError extends Error {
  constructor(
    readonly code: "provider_unauthorized" | "provider_rate_limited" | "provider_unavailable" | "invalid_cursor",
    readonly retryAfterSeconds?: number
  ) {
    super(code);
  }
}

const API = "https://api.github.com";
const PER_PAGE = 100;
const EPOCH = "1970-01-01T00:00:00.000Z";
const REPO_CURSOR = /^p:([1-9][0-9]{0,5})$/;
const CHILD_CURSOR = /^rp:([1-9][0-9]{0,5}):ri:([0-9]{1,3}):p:([1-9][0-9]{0,5})$/;

type Repo = { id: number; name?: string; full_name?: string; owner?: { login?: string }; updated_at?: string; pushed_at?: string; [key: string]: unknown };

function observedAt(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && Number.isFinite(Date.parse(value))) return new Date(Date.parse(value)).toISOString();
  }
  return EPOCH;
}

function hasNext(response: Response, count: number): boolean {
  const link = response.headers.get("link");
  if (link) return /<[^>]+>;\s*rel="next"/.test(link);
  return count >= PER_PAGE;
}

async function github(fetchImpl: typeof fetch, token: string, path: string, apiBase: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiBase}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "spineworkspace-connect",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new GitHubInstallationError("provider_unavailable");
  }
  if (response.status === 401) throw new GitHubInstallationError("provider_unauthorized");
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new GitHubInstallationError("provider_rate_limited",
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter
        : Number.isFinite(reset) && reset > 0 ? Math.max(1, reset - Math.floor(Date.now() / 1000)) : 60);
  }
  return response;
}

async function repositoryPage(fetchImpl: typeof fetch, token: string, page: number, apiBase: string) {
  const response = await github(fetchImpl, token, `/installation/repositories?per_page=${PER_PAGE}&page=${page}`, apiBase);
  if (!response.ok) throw new GitHubInstallationError("provider_unavailable");
  const body = (await response.json()) as { repositories?: unknown };
  if (!Array.isArray(body.repositories)) throw new GitHubInstallationError("provider_unavailable");
  const repositories = body.repositories.filter((repo): repo is Repo =>
    Boolean(repo) && typeof repo === "object" && Number.isSafeInteger((repo as Repo).id));
  return { repositories, next: hasNext(response, body.repositories.length) };
}

function toRecord(entity: NormalizedEntity, entityType: GitHubInstallationEntity, at: string): GitHubInstallationRecord {
  return { entityType, sourceId: entity.source_id, name: String(entity.name).slice(0, 500), observedAt: at, data: entity.data };
}

export async function readGitHubInstallationPage(input: {
  token: string;
  entityType: GitHubInstallationEntity;
  cursor: string | null;
  fetch?: typeof fetch;
  apiBase?: string;
}): Promise<GitHubInstallationPage> {
  const fetchImpl = input.fetch ?? fetch;
  const apiBase = input.apiBase ?? API;
  if (input.entityType === "repository") {
    const match = input.cursor === null ? ["", "1"] : REPO_CURSOR.exec(input.cursor);
    if (!match) throw new GitHubInstallationError("invalid_cursor");
    const page = Number(match[1]);
    const { repositories, next } = await repositoryPage(fetchImpl, input.token, page, apiBase);
    return {
      records: repositories.map((repo) => toRecord(mapRepository(repo), "repository", observedAt(repo.updated_at, repo.pushed_at))),
      nextCursor: next && repositories.length > 0 ? `p:${page + 1}` : null,
      accountLogin: repositories[0]?.owner?.login ?? null,
    };
  }

  const match = input.cursor === null ? ["", "1", "0", "1"] : CHILD_CURSOR.exec(input.cursor);
  if (!match) throw new GitHubInstallationError("invalid_cursor");
  const [repoPage, repoIndex, itemPage] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const { repositories, next: moreRepositories } = await repositoryPage(fetchImpl, input.token, repoPage, apiBase);
  const advanceRepository = () => repoIndex + 1 < repositories.length
    ? `rp:${repoPage}:ri:${repoIndex + 1}:p:1`
    : moreRepositories && repositories.length > 0 ? `rp:${repoPage + 1}:ri:0:p:1` : null;
  const repo = repositories[repoIndex];
  if (!repo) {
    // The installation's repository set changed under the cursor. Continue
    // from the next repository page rather than inventing a position.
    return { records: [], nextCursor: moreRepositories && repositories.length > 0 ? `rp:${repoPage + 1}:ri:0:p:1` : null,
      accountLogin: repositories[0]?.owner?.login ?? null };
  }
  const fullName = repo.full_name ?? (repo.owner?.login && repo.name ? `${repo.owner.login}/${repo.name}` : "");
  const [owner, name] = fullName.split("/");
  if (!owner || !name) throw new GitHubInstallationError("provider_unavailable");
  const resource = input.entityType === "task" ? "issues" : "pulls";
  const response = await github(fetchImpl, input.token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${resource}?state=all&per_page=${PER_PAGE}&page=${itemPage}`, apiBase);
  // A repository removed from the installation mid-run is skipped, not fatal.
  if (response.status === 404 || response.status === 410) {
    return { records: [], nextCursor: advanceRepository(), accountLogin: repo.owner?.login ?? null };
  }
  if (!response.ok) throw new GitHubInstallationError("provider_unavailable");
  const items = (await response.json()) as unknown;
  if (!Array.isArray(items)) throw new GitHubInstallationError("provider_unavailable");
  const valid = items.filter((item): item is Record<string, unknown> & { id: number } =>
    Boolean(item) && typeof item === "object" && Number.isSafeInteger((item as { id?: unknown }).id));
  const records = input.entityType === "task"
    ? valid.filter((issue) => !isPullRequestIssue(issue as { pull_request?: unknown }))
      .map((issue) => toRecord(mapIssue(issue as Parameters<typeof mapIssue>[0]), "task", observedAt(issue.updated_at, issue.created_at)))
    : valid.map((pr) => toRecord(mapPullRequest(pr as Parameters<typeof mapPullRequest>[0]), "pull_request", observedAt(pr.updated_at, pr.created_at)));
  return {
    records,
    nextCursor: hasNext(response, items.length) && items.length > 0 ? `rp:${repoPage}:ri:${repoIndex}:p:${itemPage + 1}` : advanceRepository(),
    accountLogin: repo.owner?.login ?? null,
  };
}
