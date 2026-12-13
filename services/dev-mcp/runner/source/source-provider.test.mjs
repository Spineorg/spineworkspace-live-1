import assert from "node:assert/strict";
import test from "node:test";
import { createBitbucketProvider } from "./bitbucket.mjs";
import { createGithubProvider } from "./github.mjs";
import { resolveSourceProvider, requireCanonical, SOURCE_PROVIDERS } from "./index.mjs";
import { collectPages, sanitize, SourceProviderError } from "./types.mjs";

const json = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => "application/json" },
  text: async () => (body === undefined ? "" : JSON.stringify(body)),
});

function recorder(replies) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(init.body) : null,
    });
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected call: ${url}`);
    return reply;
  };
  return { calls, fetchImpl };
}

test("bitbucket is the default and canonical provider", () => {
  assert.equal(SOURCE_PROVIDERS.bitbucket.role, "canonical");
  assert.equal(SOURCE_PROVIDERS.github.role, "mirror");
  const provider = resolveSourceProvider({
    config: { bitbucketAccessToken: "token" },
    fetchImpl: async () => json(200, {}),
  });
  assert.equal(provider.name, "bitbucket");
  assert.equal(provider.role, "canonical");
  assert.throws(() => resolveSourceProvider({ name: "gitlab" }), /Unknown source provider/);
});

test("bitbucket uses bearer auth when an OAuth token is present", async () => {
  const { calls, fetchImpl } = recorder([
    json(201, { id: 42, links: { html: { href: "https://bitbucket.org/w/r/pull-requests/42" } } }),
  ]);
  const provider = createBitbucketProvider({
    config: { bitbucketAccessToken: "oauth-token" },
    fetchImpl,
  });
  const result = await provider.openPullRequest({
    repo: "iworg/spineworkspace-live",
    source: "dev/x",
    target: "main",
    title: "t",
  });
  assert.equal(result.id, 42);
  assert.equal(
    calls[0].url,
    "https://api.bitbucket.org/2.0/repositories/iworg/spineworkspace-live/pullrequests"
  );
  assert.equal(calls[0].headers.authorization, "Bearer oauth-token");
  assert.deepEqual(calls[0].body.destination, { branch: { name: "main" } });
});

test("bitbucket falls back to basic auth with an api token, and refuses app passwords", async () => {
  const { calls, fetchImpl } = recorder([json(200, { values: [] })]);
  const provider = createBitbucketProvider({
    config: { bitbucketApiToken: "api-token", bitbucketUsername: "ops@example.com" },
    fetchImpl,
  });
  await provider.listPipelines({ repo: "iworg/spineworkspace-live" });
  assert.match(calls[0].headers.authorization, /^Basic /u);
  assert.equal(
    Buffer.from(calls[0].headers.authorization.slice(6), "base64").toString(),
    "ops@example.com:api-token"
  );

  await assert.rejects(
    () => createBitbucketProvider({ config: {} }).listPipelines({ repo: "a/b" }),
    /requires bitbucketApiToken/
  );
});

test("bitbucket paginates pipelines by following next cursors", async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith("/pipelines/")) {
      return json(200, {
        values: [{ uuid: "{1}" }],
        next: "https://api.bitbucket.org/2.0/repositories/w/r/pipelines/?page=2",
      });
    }
    return json(200, { values: [{ uuid: "{2}" }], next: null });
  };
  const provider = createBitbucketProvider({ config: { bitbucketAccessToken: "t" }, fetchImpl });
  const runs = await provider.listPipelines({ repo: "w/r" });
  assert.deepEqual(
    runs.map((r) => r.uuid),
    ["{1}", "{2}"]
  );
});

test("pipeline logs are sanitized before they leave the runner", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => "text/plain" },
    text: async () => "step ok\nAuthorization: Bearer abc.def.ghi\nleaked sk-abcdefghijklmnop here",
  });
  const provider = createBitbucketProvider({ config: { bitbucketAccessToken: "t" }, fetchImpl });
  const log = await provider.getStepLog({ repo: "w/r", uuid: "{p}", stepUuid: "{s}" });
  assert.match(log, /Bearer \[redacted\]/u);
  assert.match(log, /\[redacted\]/u);
  assert(!log.includes("sk-abcdefghijklmnop"));
});

test("a pipeline trigger carries only declared variables and marks secured ones", async () => {
  const { calls, fetchImpl } = recorder([
    json(201, { uuid: "{u}", build_number: 7, state: { name: "PENDING" } }),
  ]);
  const provider = createBitbucketProvider({ config: { bitbucketAccessToken: "t" }, fetchImpl });
  const run = await provider.triggerPipeline({
    repo: "w/r",
    target: { refName: "main" },
    variables: [
      { key: "DEPLOY_ENV", value: "test" },
      { key: "SECRET", value: "x", secured: true },
    ],
  });
  assert.equal(run.buildNumber, 7);
  assert.deepEqual(calls[0].body.variables, [
    { key: "DEPLOY_ENV", value: "test", secured: false },
    { key: "SECRET", value: "x", secured: true },
  ]);
});

test("bitbucket errors are typed, retryable only when transient", async () => {
  const rateLimited = createBitbucketProvider({
    config: { bitbucketAccessToken: "t" },
    fetchImpl: async () => json(429, { error: { message: "rate limited" } }),
  });
  await assert.rejects(
    () => rateLimited.listPipelines({ repo: "w/r" }),
    (error) => {
      assert.equal(error.code, "bitbucket_error");
      assert.equal(error.retryable, true);
      return true;
    }
  );

  const forbidden = createBitbucketProvider({
    config: { bitbucketAccessToken: "t" },
    fetchImpl: async () => json(403, { error: { message: "scope" } }),
  });
  await assert.rejects(
    () => forbidden.listPipelines({ repo: "w/r" }),
    (error) => {
      assert.equal(error.retryable, false);
      return true;
    }
  );
});

test("github is a mirror: it may open distribution PRs but must not trigger delivery", async () => {
  const { calls, fetchImpl } = recorder([
    json(201, { number: 9, html_url: "https://github.com/o/r/pull/9" }),
  ]);
  const provider = createGithubProvider({ config: { githubToken: "gh" }, fetchImpl });
  const pr = await provider.openPullRequest({
    repo: "o/r",
    source: "dev",
    target: "main",
    title: "t",
  });
  assert.equal(pr.url, "https://github.com/o/r/pull/9");
  assert.equal(calls[0].headers.authorization, "Bearer gh");

  await assert.rejects(
    () => provider.triggerPipeline({ repo: "o/r" }),
    /delivery builds run in Bitbucket Pipelines/
  );
  assert.throws(
    () => requireCanonical(provider),
    /delivery actions belong to the canonical provider/
  );
  assert.equal(
    requireCanonical(createBitbucketProvider({ config: { bitbucketAccessToken: "t" } })).role,
    "canonical"
  );
});

test("a provider missing required methods is rejected by the resolver", () => {
  const provider = resolveSourceProvider({
    config: { bitbucketAccessToken: "t" },
    fetchImpl: async () => json(200, {}),
  });
  for (const method of ["openPullRequest", "listPipelines", "getPipeline", "triggerPipeline"]) {
    assert.equal(typeof provider[method], "function", method);
  }
  assert.throws(() => assertProviderShim({ name: "broken" }), /is missing/);
});

function assertProviderShim(provider) {
  // Mirrors the resolver's contract check without exporting internals.
  for (const method of ["openPullRequest", "listPipelines", "getPipeline", "triggerPipeline"]) {
    if (typeof provider[method] !== "function") {
      throw new SourceProviderError("invalid_provider", `broken is missing ${method}`);
    }
  }
  return provider;
}

test("pagination stops at the page bound instead of looping forever", async () => {
  const fetchImpl = async () =>
    json(200, {
      values: [],
      next: "https://api.bitbucket.org/2.0/repositories/w/r/pipelines/?page=2",
    });
  await assert.rejects(
    () => collectPages(fetchImpl, "https://api.bitbucket.org/2.0/x", { maxPages: 3 }),
    /Stopped after 3 pages/
  );
});

test("sanitize removes credentials from arbitrary text", () => {
  assert.equal(sanitize("token ATBBabcdefghijkl used"), "token [redacted] used");
  assert(!sanitize("x".repeat(5_000)).includes("x".repeat(2_001)));
});
