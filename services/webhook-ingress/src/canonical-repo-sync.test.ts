import { describe, expect, it, vi } from "vitest";
import app, { app as rawApp } from "./index";
import { FakeD1 } from "./test-support/fake-d1";
import type { CanonicalSyncJob } from "./canonical-repo-sync";

const WEBHOOK_SECRET = "github-sync-test-secret";
const SERVICE_SECRET = "runner-service-secret";

async function signGitHub(body: string, secret = WEBHOOK_SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256=${hex}`;
}

function makeEnv(overrides: Record<string, unknown> = {}) {
  const db = new FakeD1();
  const queued: CanonicalSyncJob[] = [];
  const kv = new Map<string, string>();
  const env = {
    INGRESS_DB: db,
    REPO_SYNC_QUEUE: {
      send: async (job: CanonicalSyncJob) => {
        queued.push(job);
      },
    },
    PIPELINE_QUEUE: { send: async () => {} },
    CONNECTOR_STATUS: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => {
        kv.set(k, v);
      },
    },
    BFF: { fetch: async () => new Response("{}", { status: 200 }) },
    CONNECTOR: { fetch: async () => new Response("{}", { status: 200 }) },
    GITHUB_SYNC_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SERVICE_SECRET,
    ENVIRONMENT: "test",
    ...overrides,
  };
  return { env, db, queued };
}

function pushPayload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    ref: "refs/heads/main",
    after: "abc123def4567890abc123def4567890abc123de",
    // The canonical source is the GitHub release-authority repository
    // (decision github-release-authority).
    repository: { full_name: "Spineorg/spineworkspace-live-1" },
    pusher: { name: "founder" },
    head_commit: {
      id: "abc123def4567890abc123def4567890abc123de",
      message: "feat(contracts): update MCP registry schemas",
      added: ["packages/contracts/src/mcp-provisioning.ts"],
      modified: ["services/gateway/src/platform-contract.json"],
      removed: [],
    },
    commits: [
      {
        id: "abc123def4567890abc123def4567890abc123de",
        added: ["packages/contracts/src/mcp-provisioning.ts"],
        modified: ["services/gateway/src/platform-contract.json"],
        removed: [],
      },
    ],
    ...overrides,
  });
}

describe("Canonical Repository Synchronization Coordinator", () => {
  it("fails closed when GITHUB_SYNC_WEBHOOK_SECRET is missing", async () => {
    const { env } = makeEnv({ GITHUB_SYNC_WEBHOOK_SECRET: "", GITHUB_WEBHOOK_SECRET: "" });
    const body = pushPayload();
    const res = await rawApp.request(
      "/webhooks/github/canonical-sync",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-GitHub-Event": "push",
          "X-Hub-Signature-256": await signGitHub(body),
        },
        body,
      },
      env
    );
    expect(res.status).toBe(503);
  });

  it("rejects forged webhook signatures with 401", async () => {
    const { env, queued } = makeEnv();
    const body = pushPayload();
    const res = await rawApp.request(
      "/webhooks/github/canonical-sync",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-GitHub-Event": "push",
          "X-Hub-Signature-256": `sha256=${"0".repeat(64)}`,
        },
        body,
      },
      env
    );
    expect(res.status).toBe(401);
    expect(queued).toHaveLength(0);
  });

  it("enqueues affected consumers, flags compatibility review, and deduplicates replay pushes", async () => {
    const { env, db, queued } = makeEnv();
    const body = pushPayload();
    const sig = await signGitHub(body);

    const first = await app.request(
      "/webhooks/github/canonical-sync",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-GitHub-Event": "push",
          "X-GitHub-Delivery": "deliv-1",
          "X-Hub-Signature-256": sig,
        },
        body,
      },
      env
    );
    expect(first.status).toBe(202);
    const firstJson = (await first.json()) as {
      queued: boolean;
      jobId: string;
      affectedPackages: string[];
      targetConsumers: string[];
      requiresCompatibilityReview: boolean;
    };
    expect(firstJson.queued).toBe(true);
    expect(firstJson.affectedPackages).toContain("contracts");
    expect(firstJson.affectedPackages).toContain("mcp-registry-contracts");
    expect(firstJson.targetConsumers).toEqual(["account-success", "archive-to-app-bridge-85"]);
    expect(firstJson.requiresCompatibilityReview).toBe(true);
    expect(queued).toHaveLength(1);

    // Duplicate delivery for same canonical commit is ignored idempotently
    const second = await app.request(
      "/webhooks/github/canonical-sync",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-GitHub-Event": "push",
          "X-GitHub-Delivery": "deliv-2-replay",
          "X-Hub-Signature-256": sig,
        },
        body,
      },
      env
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, duplicate: true, jobId: firstJson.jobId });
    expect(queued).toHaveLength(1);

    // Process queue message and verify claim/complete lifecycle
    const ack = vi.fn();
    await app.queue(
      {
        messages: [{ body: queued[0], ack, retry: vi.fn() }],
      } as unknown as MessageBatch<CanonicalSyncJob>,
      env as never
    );
    expect(ack).toHaveBeenCalledTimes(1);
    expect(db.table("repo_sync_jobs")[0].status).toBe("awaiting_runner");

    // Unauthorized status probe fails
    expect(
      (await app.request("/internal/sync/status", undefined, env)).status
    ).toBe(401);

    // Runner claim & complete succeed with SERVICE_SECRET
    const claimRes = await app.request(
      "/internal/sync/runner/claim",
      { method: "POST", headers: { Authorization: `Bearer ${SERVICE_SECRET}` } },
      env
    );
    expect(claimRes.status).toBe(200);
    expect((await claimRes.json()) as Record<string, unknown>).toMatchObject({
      ok: true,
      job: { job_id: firstJson.jobId },
    });

    const completeRes = await app.request(
      "/internal/sync/runner/complete",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SERVICE_SECRET}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ jobId: firstJson.jobId, status: "completed" }),
      },
      env
    );
    expect(completeRes.status).toBe(200);
    expect(db.table("repo_sync_jobs")[0].status).toBe("completed");
  });

  it("ignores non-main pushes, other repositories, docs-only commits, backend-only changes, and sync-loop markers", async () => {
    const { env, queued } = makeEnv();

    // Each variant must be ignored for its own reason, not merely ignored.
    const cases: Array<{ variant: string; reason: string }> = [
      {
        variant: pushPayload({ ref: "refs/heads/feat/branch" }),
        reason: "non_canonical_branch:refs/heads/feat/branch",
      },
      {
        variant: pushPayload({ repository: { full_name: "EvilFork/spineworkspace-live" } }),
        reason: "unexpected_repository:EvilFork/spineworkspace-live",
      },
      {
        // The historical recovery source is a reference, not the canonical source.
        variant: pushPayload({ repository: { full_name: "SpineInnovTech/spineworkspace-live" } }),
        reason: "unexpected_repository:SpineInnovTech/spineworkspace-live",
      },
      {
        variant: pushPayload({
          head_commit: {
            id: "111",
            message: "chore: sync [skip-canonical-sync]",
            modified: ["packages/contracts/src/index.ts"],
          },
          commits: [{ modified: ["packages/contracts/src/index.ts"] }],
        }),
        reason: "sync_loop_marker",
      },
      {
        variant: pushPayload({
          head_commit: { id: "222", message: "docs: update guide", modified: ["docs/README.md"] },
          commits: [{ modified: ["docs/README.md"] }],
        }),
        reason: "docs_only_change",
      },
      {
        variant: pushPayload({
          head_commit: {
            id: "333",
            message: "fix(pipeline): runtime handler",
            modified: ["services/pipeline/src/index.ts"],
          },
          commits: [{ modified: ["services/pipeline/src/index.ts"] }],
        }),
        reason: "backend_or_unmapped_change",
      },
    ];

    for (const { variant, reason } of cases) {
      const res = await app.request(
        "/webhooks/github/canonical-sync",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "X-GitHub-Event": "push",
            "X-Hub-Signature-256": await signGitHub(variant),
          },
          body: variant,
        },
        env
      );
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ ok: true, ignored: true, reason });
    }
    expect(queued).toHaveLength(0);
  });
});
