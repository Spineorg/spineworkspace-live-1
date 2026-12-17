import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createRunner } from "../runner.mjs";

// The rule under test: a canonical repository write must never be redirected to
// the GitHub mirror. When Bitbucket authorization is missing, the runner refuses.
const CANONICAL = "iworg/spineworkspace-live";
const MIRROR = "iworg/public-mirror";

function makeRunner(overrides = {}) {
  const workspace = mkdtempSync(join(tmpdir(), "dev-mcp-fail-closed-"));
  const fetchImpl =
    overrides.fetchImpl ??
    (async () => {
      throw new Error("the runner must not call the network in this case");
    });
  const runner = createRunner({
    secret: "runner-secret",
    workspace,
    branchPrefix: "dev-mcp/",
    repos: { [CANONICAL]: { source: workspace }, [MIRROR]: { source: workspace } },
    fetchImpl,
    ...overrides,
  });
  return { runner, cleanup: () => rmSync(workspace, { recursive: true, force: true }) };
}

const prBody = { repo: CANONICAL, branch: "dev-mcp/x", base: "main", title: "t", body: "b" };

test("a canonical write with no Bitbucket credential fails closed, even when GITHUB_TOKEN exists", async () => {
  const { runner, cleanup } = makeRunner({ githubToken: "gh-token" });
  await assert.rejects(
    () => runner.ops.pr_create(prBody),
    (error) => {
      assert.equal(error.code, "bitbucket_credential_missing");
      assert.equal(error.status, 409);
      return true;
    }
  );
  cleanup();
});

test("a canonical write with no credential at all fails closed", async () => {
  const { runner, cleanup } = makeRunner();
  await assert.rejects(
    () => runner.ops.pr_create(prBody),
    /Canonical repository operations require Bitbucket authorization/u
  );
  cleanup();
});

test("forcing the canonical provider to GitHub is refused", async () => {
  const { runner, cleanup } = makeRunner({ sourceProvider: "github", githubToken: "gh-token" });
  await assert.rejects(
    () => runner.ops.pr_create(prBody),
    (error) => {
      assert.equal(error.code, "provider_not_canonical");
      return true;
    }
  );
  cleanup();
});

test("an explicitly listed mirror repository uses GitHub", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 201,
      headers: { get: () => "application/json" },
      text: async () =>
        JSON.stringify({ number: 12, html_url: "https://github.com/iworg/public-mirror/pull/12" }),
    };
  };
  const { runner, cleanup } = makeRunner({
    githubToken: "gh-token",
    mirrorRepos: [MIRROR],
    fetchImpl,
  });
  const result = await runner.ops.pr_create({ ...prBody, repo: MIRROR });
  assert.equal(result.created, true);
  assert.equal(result.provider, "github");
  assert.match(calls[0].url, /api\.github\.com\/repos\/iworg\/public-mirror\/pulls/u);
  cleanup();
});

test("a mirror repository without GITHUB_TOKEN fails closed", async () => {
  const { runner, cleanup } = makeRunner({ mirrorRepos: [MIRROR], bitbucketAccessToken: "bb" });
  await assert.rejects(
    () => runner.ops.pr_create({ ...prBody, repo: MIRROR }),
    (error) => {
      assert.equal(error.code, "mirror_credential_missing");
      return true;
    }
  );
  cleanup();
});

test("a canonical repository uses Bitbucket when the credential is present", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return {
      ok: true,
      status: 201,
      headers: { get: () => "application/json" },
      text: async () =>
        JSON.stringify({
          id: 7,
          links: {
            html: { href: "https://bitbucket.org/iworg/spineworkspace-live/pull-requests/7" },
          },
        }),
    };
  };
  const { runner, cleanup } = makeRunner({
    bitbucketAccessToken: "bb",
    githubToken: "gh",
    fetchImpl,
  });
  const result = await runner.ops.pr_create(prBody);
  assert.equal(result.provider, "bitbucket");
  assert.match(
    calls[0],
    /api\.bitbucket\.org\/2\.0\/repositories\/iworg\/spineworkspace-live\/pullrequests/u
  );
  cleanup();
});

test("pipeline triggering is refused for a mirror repository", async () => {
  const { runner, cleanup } = makeRunner({ githubToken: "gh", mirrorRepos: [MIRROR] });
  await assert.rejects(
    () => runner.ops.pipeline_trigger({ repo: MIRROR, ref: "main" }),
    (error) => {
      assert.ok(
        ["not_canonical", "mirror_credential_missing"].includes(error.code) ||
          /Bitbucket Pipelines/u.test(error.message)
      );
      return true;
    }
  );
  cleanup();
});
