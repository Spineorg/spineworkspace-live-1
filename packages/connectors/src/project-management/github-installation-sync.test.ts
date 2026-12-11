import { describe, expect, it } from "vitest";
import {
  GitHubInstallationError,
  readGitHubInstallationPage,
  type GitHubInstallationEntity,
  type GitHubInstallationRecord,
} from "./github-installation-sync";

const TOKEN = "fixture-installation-token";
const repo = (id: number, name: string) => ({
  id, name, full_name: `example-org/${name}`, owner: { login: "example-org" }, private: true,
  language: "TypeScript", stargazers_count: 1, open_issues_count: 2, html_url: `https://github.com/example-org/${name}`,
  default_branch: "main", archived: false, pushed_at: "2026-11-10T08:00:00Z", updated_at: "2026-11-09T08:00:00Z",
});
const issue = (id: number, extra: Record<string, unknown> = {}) => ({
  id, number: id, title: `Issue ${id}`, state: "open", labels: [{ name: "bug" }], assignee: null,
  html_url: `https://github.com/example-org/x/issues/${id}`, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-11T09:30:00Z", ...extra,
});
const pull = (id: number) => ({
  id, number: id, title: `PR ${id}`, state: "open", draft: false, merged_at: null, user: { login: "dev" },
  html_url: `https://github.com/example-org/x/pull/${id}`, base: { ref: "main" }, head: { ref: `feature-${id}` },
  created_at: "2026-11-02T00:00:00Z", updated_at: "2026-11-11T10:00:00Z",
});

function fakeGitHub(options: { failures?: Record<string, Response> } = {}) {
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const next = (url: string) => ({ link: `<${url}>; rel="next"` });
  const routes: Record<string, () => Response> = {
    "/installation/repositories?per_page=100&page=1": () =>
      Response.json({ total_count: 3, repositories: [repo(1, "alpha"), repo(2, "beta")] },
        { headers: next("https://api.github.com/installation/repositories?per_page=100&page=2") }),
    "/installation/repositories?per_page=100&page=2": () =>
      Response.json({ total_count: 3, repositories: [repo(3, "gamma")] }),
    "/repos/example-org/alpha/issues?state=all&per_page=100&page=1": () =>
      Response.json([issue(11), issue(12, { pull_request: { url: "x" } })], { headers: next("https://api.github.com/x?page=2") }),
    "/repos/example-org/alpha/issues?state=all&per_page=100&page=2": () => Response.json([issue(13)]),
    "/repos/example-org/beta/issues?state=all&per_page=100&page=1": () => new Response("gone", { status: 404 }),
    "/repos/example-org/gamma/issues?state=all&per_page=100&page=1": () => Response.json([]),
    "/repos/example-org/alpha/pulls?state=all&per_page=100&page=1": () => Response.json([pull(21)]),
    "/repos/example-org/beta/pulls?state=all&per_page=100&page=1": () => Response.json([pull(22), pull(23)]),
    "/repos/example-org/gamma/pulls?state=all&per_page=100&page=1": () => Response.json([]),
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${url.pathname}${url.search}`;
    calls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    const failure = options.failures?.[key];
    if (failure) return failure.clone();
    const route = routes[key];
    return route ? route() : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

async function sweep(entityType: GitHubInstallationEntity, fetchImpl: typeof fetch) {
  const records: GitHubInstallationRecord[] = [];
  const cursors: Array<string | null> = [];
  let cursor: string | null = null;
  for (let guard = 0; guard < 50; guard += 1) {
    const page = await readGitHubInstallationPage({ token: TOKEN, entityType, cursor, fetch: fetchImpl });
    records.push(...page.records);
    cursors.push(page.nextCursor);
    if (!page.nextCursor) return { records, cursors };
    expect(page.nextCursor).not.toBe(cursor);
    cursor = page.nextCursor;
  }
  throw new Error("sweep did not terminate");
}

describe("installation-scoped GitHub extraction", () => {
  it("pages repositories from the installation, never from /user", async () => {
    const f = fakeGitHub();
    const { records, cursors } = await sweep("repository", f.fetchImpl);
    expect(records.map((record) => record.sourceId)).toEqual(["1", "2", "3"]);
    expect(cursors).toEqual(["p:2", null]);
    expect(records[0]).toMatchObject({
      entityType: "repository", name: "alpha", observedAt: "2026-11-09T08:00:00.000Z",
      data: { full_name: "example-org/alpha", status: "active", default_branch: "main" },
    });
    expect(f.calls.every((call) => !call.url.includes("/user"))).toBe(true);
    const first = await readGitHubInstallationPage({ token: TOKEN, entityType: "repository", cursor: null, fetch: f.fetchImpl });
    expect(first.accountLogin).toBe("example-org");
  });

  it("walks issues per repository, excludes pull requests and skips removed repositories", async () => {
    const f = fakeGitHub();
    const { records, cursors } = await sweep("task", f.fetchImpl);
    expect(records.map((record) => record.sourceId)).toEqual(["11", "13"]);
    // alpha page 2 → beta (404, skipped) → gamma on repository page 2 → done.
    expect(cursors).toEqual(["rp:1:ri:0:p:2", "rp:1:ri:1:p:1", "rp:2:ri:0:p:1", null]);
    expect(records[0]).toMatchObject({ entityType: "task", name: "Issue 11", observedAt: "2026-11-11T09:30:00.000Z",
      data: { number: 11, status: "open", labels: ["bug"] } });
  });

  it("walks pull requests across repository pages without duplicates", async () => {
    const f = fakeGitHub();
    const { records } = await sweep("pull_request", f.fetchImpl);
    expect(records.map((record) => record.sourceId)).toEqual(["21", "22", "23"]);
    expect(new Set(records.map((record) => record.sourceId)).size).toBe(records.length);
    expect(records[1]).toMatchObject({ entityType: "pull_request", data: { status: "open", head_branch: "feature-22" } });
  });

  it("sends the token only in the Authorization header", async () => {
    const f = fakeGitHub();
    await sweep("pull_request", f.fetchImpl);
    expect(f.calls.length).toBeGreaterThan(0);
    for (const call of f.calls) {
      expect(call.authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.url).not.toContain(TOKEN);
    }
  });

  it("classifies unauthorized, rate-limited and unavailable responses", async () => {
    const reset = Math.floor(Date.now() / 1000) + 120;
    const cases: Array<[Response, string]> = [
      [new Response("bad", { status: 401 }), "provider_unauthorized"],
      [new Response("slow", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } }), "provider_rate_limited"],
      [new Response("slow", { status: 429, headers: { "retry-after": "30" } }), "provider_rate_limited"],
      [new Response("boom", { status: 502 }), "provider_unavailable"],
      [new Response("forbidden", { status: 403 }), "provider_unavailable"],
    ];
    for (const [response, code] of cases) {
      const f = fakeGitHub({ failures: { "/installation/repositories?per_page=100&page=1": response } });
      const error = await readGitHubInstallationPage({ token: TOKEN, entityType: "repository", cursor: null, fetch: f.fetchImpl })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(GitHubInstallationError);
      expect((error as GitHubInstallationError).code).toBe(code);
      if (code === "provider_rate_limited") expect((error as GitHubInstallationError).retryAfterSeconds).toBeGreaterThan(0);
    }
    const thrown = await readGitHubInstallationPage({ token: TOKEN, entityType: "repository", cursor: null,
      fetch: (async () => { throw new Error("network"); }) as typeof fetch }).catch((caught: unknown) => caught);
    expect((thrown as GitHubInstallationError).code).toBe("provider_unavailable");
  });

  it("refuses malformed cursors", async () => {
    const f = fakeGitHub();
    for (const [entityType, cursor] of [
      ["repository", "p:0"], ["repository", "rp:1:ri:0:p:1"], ["task", "p:2"], ["task", "rp:1:ri:x:p:1"], ["pull_request", "../../etc"],
    ] as Array<[GitHubInstallationEntity, string]>) {
      const error = await readGitHubInstallationPage({ token: TOKEN, entityType, cursor, fetch: f.fetchImpl }).catch((caught: unknown) => caught);
      expect((error as GitHubInstallationError).code, `${entityType} ${cursor}`).toBe("invalid_cursor");
    }
    expect(f.calls).toHaveLength(0);
  });
});
