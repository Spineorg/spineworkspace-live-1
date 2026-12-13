/**
 * Canonical One-Way Git Synchronization Coordinator (Cloudflare Worker + Queue + D1).
 *
 * Source of truth: SpineInnovTech/spineworkspace-live (main branch only).
 * Downstream consumers:
 *   - NirmalPrinceJ/archive-to-app-bridge-85 (Lovable Platform UI)
 *   - NirmalPrinceJ/account-success (Account Success & TAM)
 *
 * Security & correctness invariants:
 * - Constant-time HMAC-SHA256 verification of X-Hub-Signature-256 (fails closed when unconfigured).
 * - Only accepts push events targeting refs/heads/main on SpineInnovTech/spineworkspace-live.
 * - Ignores sync-bot commits (`[skip-canonical-sync]`) and docs-only/backend-runtime-only pushes.
 * - Deduplicates deliveries & commit pushes in D1 before enqueueing REPO_SYNC_QUEUE.
 * - Never exports secrets, backend runtime code, credentials, or SQL migrations.
 */

import type { Context } from "hono";
import type { D1Like } from "spineworkspace-webhooks";
import { sha256Hex } from "spineworkspace-webhooks";
import syncManifest from "../../../contracts/sync/canonical-sync-manifest.v1.json";

export interface RepoSyncQueue {
  send(message: CanonicalSyncJob): Promise<void>;
}

export interface CanonicalSyncEnv {
  INGRESS_DB?: D1Like;
  REPO_SYNC_QUEUE?: RepoSyncQueue;
  GITHUB_SYNC_WEBHOOK_SECRET?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_INSTALLATION_ID_BRIDGE?: string;
  GITHUB_APP_INSTALLATION_ID_ACCOUNT_SUCCESS?: string;
  SYNC_RUNNER_URL?: string;
  SYNC_RUNNER_HMAC_SECRET?: string;
  SERVICE_SECRET?: string;
}

export interface CanonicalSyncJob {
  jobId: string;
  idempotencyKey: string;
  deliveryId: string;
  sourceRepository: string;
  sourceBranch: string;
  sourceCommit: string;
  changedPaths: string[];
  affectedPackages: string[];
  targetConsumers: string[];
  requiresCompatibilityReview: boolean;
  receivedAt: string;
}

export interface PushClassification {
  ignored: boolean;
  reason?: string;
  sourceRepository: string;
  sourceBranch: string;
  sourceCommit: string;
  changedPaths: string[];
  affectedPackages: string[];
  targetConsumers: string[];
  requiresCompatibilityReview: boolean;
}

function timingSafeCompareText(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export async function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined | null,
  secret: string | undefined
): Promise<{ valid: true } | { valid: false; reason: "secret_unconfigured" | "missing_signature" | "invalid_signature" }> {
  if (!secret?.trim()) return { valid: false, reason: "secret_unconfigured" };
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return { valid: false, reason: "missing_signature" };
  }
  const providedHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return { valid: false, reason: "invalid_signature" };
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return timingSafeCompareText(providedHex, expectedHex)
    ? { valid: true }
    : { valid: false, reason: "invalid_signature" };
}

function collectPushChangedPaths(payload: Record<string, unknown>): string[] {
  const paths = new Set<string>();
  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  for (const commit of commits) {
    if (!commit || typeof commit !== "object") continue;
    const c = commit as Record<string, unknown>;
    for (const field of ["added", "modified", "removed"] as const) {
      if (Array.isArray(c[field])) {
        for (const entry of c[field] as unknown[]) {
          if (typeof entry === "string" && entry.trim()) paths.add(entry.trim());
        }
      }
    }
  }
  const headCommit = payload.head_commit as Record<string, unknown> | undefined;
  if (headCommit) {
    for (const field of ["added", "modified", "removed"] as const) {
      if (Array.isArray(headCommit[field])) {
        for (const entry of headCommit[field] as unknown[]) {
          if (typeof entry === "string" && entry.trim()) paths.add(entry.trim());
        }
      }
    }
  }
  return Array.from(paths).sort();
}

export function classifyCanonicalPush(payload: Record<string, unknown>): PushClassification {
  const repoObj = (payload.repository ?? {}) as Record<string, unknown>;
  const sourceRepository = String(repoObj.full_name ?? "");
  const ref = String(payload.ref ?? "");
  const sourceBranch = ref.replace(/^refs\/heads\//, "");
  const sourceCommit = String(
    payload.after ?? (payload.head_commit as Record<string, unknown> | undefined)?.id ?? ""
  ).trim();

  if (sourceRepository !== syncManifest.source.repository) {
    return {
      ignored: true,
      reason: `unexpected_repository:${sourceRepository || "empty"}`,
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths: [],
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  if (ref !== `refs/heads/${syncManifest.source.branch}`) {
    return {
      ignored: true,
      reason: `non_canonical_branch:${ref || "empty"}`,
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths: [],
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  if (!sourceCommit || /^0+$/.test(sourceCommit)) {
    return {
      ignored: true,
      reason: "missing_or_deleted_commit",
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths: [],
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  const headCommit = (payload.head_commit ?? {}) as Record<string, unknown>;
  const commitMessage = String(headCommit.message ?? "");
  const pusherName = String((payload.pusher as Record<string, unknown> | undefined)?.name ?? "");
  if (
    commitMessage.includes(syncManifest.source.syncBotCommitMarker) ||
    pusherName === "spineworkspace-sync-bot"
  ) {
    return {
      ignored: true,
      reason: "sync_loop_marker",
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths: [],
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  const changedPaths = collectPushChangedPaths(payload);
  if (changedPaths.length === 0) {
    return {
      ignored: true,
      reason: "no_changed_paths",
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths,
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  const docsOnly = changedPaths.every((p) =>
    syncManifest.docsOnlyPrefixes.some((prefix) => p === prefix || p.startsWith(prefix))
  );
  if (docsOnly) {
    return {
      ignored: true,
      reason: "docs_only_change",
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths,
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  const affectedPackages = new Set<string>();
  const targetConsumers = new Set<string>();

  for (const pkg of syncManifest.packages) {
    const matched = changedPaths.some((changed) =>
      pkg.watchPaths.some((prefix) => changed === prefix || changed.startsWith(prefix))
    );
    if (matched) {
      affectedPackages.add(pkg.id);
      for (const consumer of pkg.consumers) {
        targetConsumers.add(consumer);
      }
    }
  }

  if (affectedPackages.size === 0 || targetConsumers.size === 0) {
    return {
      ignored: true,
      reason: "backend_or_unmapped_change",
      sourceRepository,
      sourceBranch,
      sourceCommit,
      changedPaths,
      affectedPackages: [],
      targetConsumers: [],
      requiresCompatibilityReview: false,
    };
  }

  const requiresCompatibilityReview = changedPaths.some((changed) =>
    syncManifest.breakingChangeReviewPaths.some(
      (prefix) => changed === prefix || changed.startsWith(prefix)
    )
  );

  return {
    ignored: false,
    sourceRepository,
    sourceBranch,
    sourceCommit,
    changedPaths,
    affectedPackages: Array.from(affectedPackages).sort(),
    targetConsumers: Array.from(targetConsumers).sort(),
    requiresCompatibilityReview,
  };
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Mint an RS256 GitHub App JWT (PKCS#8 PEM private key). */
export async function mintGitHubAppJwt(appId: string, pkcs8Pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now - 30,
      exp: now + 540,
      iss: appId,
    })
  );
  const unsigned = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(pkcs8Pem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned)
  );
  return `${unsigned}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function mintInstallationToken(
  env: CanonicalSyncEnv,
  installationId: string,
  repositories: string[]
): Promise<{ token: string; expiresAt: string } | null> {
  if (!env.GITHUB_APP_ID?.trim() || !env.GITHUB_APP_PRIVATE_KEY?.trim() || !installationId.trim()) {
    return null;
  }
  const jwt = await mintGitHubAppJwt(env.GITHUB_APP_ID.trim(), env.GITHUB_APP_PRIVATE_KEY);
  const res = await fetch(
    `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "spineworkspace-canonical-sync",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        repositories,
        permissions: {
          contents: "write",
          pull_requests: "write",
        },
      }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { token?: string; expires_at?: string };
  if (!data.token) return null;
  return { token: data.token, expiresAt: data.expires_at ?? new Date(Date.now() + 3600_000).toISOString() };
}

export async function handleCanonicalSyncWebhook<
  E extends { Bindings: CanonicalSyncEnv }
>(c: Context<E>): Promise<Response> {
  const secret = c.env.GITHUB_SYNC_WEBHOOK_SECRET || c.env.GITHUB_WEBHOOK_SECRET;
  const db = c.env.INGRESS_DB;
  if (!db) {
    return c.json({ ok: false, error: "sync_state_store_unavailable" }, 503);
  }
  if (!c.env.REPO_SYNC_QUEUE) {
    return c.json({ ok: false, error: "sync_queue_unavailable" }, 503);
  }

  const rawBody = await c.req.text();
  const sigCheck = await verifyGitHubWebhookSignature(
    rawBody,
    c.req.header("X-Hub-Signature-256"),
    secret
  );
  if (!sigCheck.valid) {
    const status = sigCheck.reason === "secret_unconfigured" ? 503 : 401;
    return c.json({ ok: false, error: sigCheck.reason }, status);
  }

  const eventName = (c.req.header("X-GitHub-Event") ?? "").trim().toLowerCase();
  const deliveryId = (c.req.header("X-GitHub-Delivery") ?? "").trim() || `no-delivery-${Date.now()}`;

  if (eventName === "ping") {
    return c.json({ ok: true, pong: true, deliveryId }, 200);
  }
  if (eventName !== "push") {
    return c.json({ ok: true, ignored: true, reason: `unsupported_event:${eventName}` }, 202);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, error: "malformed_json" }, 400);
  }

  const classification = classifyCanonicalPush(parsed);
  if (classification.ignored) {
    return c.json(
      {
        ok: true,
        ignored: true,
        reason: classification.reason,
        sourceCommit: classification.sourceCommit || null,
      },
      202
    );
  }

  const idempotencyKey = `canonical-sync:${classification.sourceRepository}:${classification.sourceBranch}:${classification.sourceCommit}`;
  const jobId = `sync_${await sha256Hex(idempotencyKey)}`;
  const now = new Date().toISOString();

  const existing = await db
    .prepare(`SELECT * FROM repo_sync_jobs WHERE idempotency_key = ? LIMIT 1`)
    .bind(idempotencyKey)
    .first<{ job_id: string; status: string }>();

  if (existing) {
    return c.json(
      {
        ok: true,
        duplicate: true,
        jobId: existing.job_id,
        status: existing.status,
        idempotencyKey,
      },
      200
    );
  }

  const job: CanonicalSyncJob = {
    jobId,
    idempotencyKey,
    deliveryId,
    sourceRepository: classification.sourceRepository,
    sourceBranch: classification.sourceBranch,
    sourceCommit: classification.sourceCommit,
    changedPaths: classification.changedPaths,
    affectedPackages: classification.affectedPackages,
    targetConsumers: classification.targetConsumers,
    requiresCompatibilityReview: classification.requiresCompatibilityReview,
    receivedAt: now,
  };

  await db
    .prepare(
      `INSERT INTO repo_sync_jobs (job_id, idempotency_key, delivery_id, source_repository, source_branch, source_commit, changed_paths_json, affected_packages_json, target_consumers_json, requires_compatibility_review, status, attempts, last_error, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      job.jobId,
      job.idempotencyKey,
      job.deliveryId,
      job.sourceRepository,
      job.sourceBranch,
      job.sourceCommit,
      JSON.stringify(job.changedPaths),
      JSON.stringify(job.affectedPackages),
      JSON.stringify(job.targetConsumers),
      job.requiresCompatibilityReview ? 1 : 0,
      "queued",
      0,
      null,
      now,
      now,
      null
    )
    .run();

  await c.env.REPO_SYNC_QUEUE.send(job);

  return c.json(
    {
      ok: true,
      queued: true,
      jobId: job.jobId,
      idempotencyKey: job.idempotencyKey,
      affectedPackages: job.affectedPackages,
      targetConsumers: job.targetConsumers,
      requiresCompatibilityReview: job.requiresCompatibilityReview,
    },
    202
  );
}

export async function processCanonicalSyncQueueMessage(
  job: CanonicalSyncJob,
  env: CanonicalSyncEnv
): Promise<void> {
  const db = env.INGRESS_DB;
  if (!db) throw new Error("sync_state_store_unavailable");
  const existing = await db
    .prepare(`SELECT * FROM repo_sync_jobs WHERE job_id = ? LIMIT 1`)
    .bind(job.jobId)
    .first<{ attempts?: number }>();
  const nextAttempts = Number(existing?.attempts ?? 0) + 1;
  const now = new Date().toISOString();

  await db
    .prepare(
      `UPDATE repo_sync_jobs SET status = ?, attempts = ?, updated_at = ? WHERE job_id = ?`
    )
    .bind("dispatching", nextAttempts, now, job.jobId)
    .run();

  if (!env.SYNC_RUNNER_URL?.trim()) {
    await db
      .prepare(`UPDATE repo_sync_jobs SET status = ?, updated_at = ? WHERE job_id = ?`)
      .bind("awaiting_runner", new Date().toISOString(), job.jobId)
      .run();
    return;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Canonical-Sync-Job": job.jobId,
  };
  const body = JSON.stringify(job);
  if (env.SYNC_RUNNER_HMAC_SECRET?.trim()) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.SYNC_RUNNER_HMAC_SECRET.trim()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const sigHex = Array.from(new Uint8Array(mac))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    headers["X-Sync-Runner-Signature"] = `sha256=${sigHex}`;
  }

  const res = await fetch(env.SYNC_RUNNER_URL, {
    method: "POST",
    headers,
    body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    await db
      .prepare(
        `UPDATE repo_sync_jobs SET status = ?, last_error = ?, updated_at = ? WHERE job_id = ?`
      )
      .bind("failed", `runner_http_${res.status}:${errText.slice(0, 200)}`, new Date().toISOString(), job.jobId)
      .run();
    throw new Error(`Sync runner dispatch failed with ${res.status}`);
  }
}

export function authorizeRunnerBearer(
  authHeader: string | undefined | null,
  secret: string | undefined
): boolean {
  if (!secret?.trim() || !authHeader) return false;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!m?.[1]) return false;
  return timingSafeCompareText(m[1].trim(), secret.trim());
}

export async function handleCanonicalSyncStatus<
  E extends { Bindings: CanonicalSyncEnv }
>(c: Context<E>): Promise<Response> {
  if (!authorizeRunnerBearer(c.req.header("Authorization"), c.env.SERVICE_SECRET)) {
    return c.json({ ok: false, error: "unauthorized" }, 401);
  }
  const db = c.env.INGRESS_DB;
  if (!db) return c.json({ ok: false, error: "sync_state_store_unavailable" }, 503);
  const rows = await db
    .prepare(`SELECT * FROM repo_sync_jobs ORDER BY created_at DESC LIMIT ?`)
    .bind(25)
    .all();
  return c.json({ ok: true, jobs: rows.results ?? [] }, 200);
}

export async function handleSyncRunnerClaim<
  E extends { Bindings: CanonicalSyncEnv }
>(c: Context<E>): Promise<Response> {
  if (!authorizeRunnerBearer(c.req.header("Authorization"), c.env.SERVICE_SECRET)) {
    return c.json({ ok: false, error: "unauthorized" }, 401);
  }
  const db = c.env.INGRESS_DB;
  if (!db) return c.json({ ok: false, error: "sync_state_store_unavailable" }, 503);
  const awaiting = await db
    .prepare(
      `SELECT * FROM repo_sync_jobs WHERE status = ? ORDER BY created_at ASC LIMIT ?`
    )
    .bind("awaiting_runner", 1)
    .first<Record<string, unknown>>();
  const queued = awaiting
    ? awaiting
    : await db
        .prepare(
          `SELECT * FROM repo_sync_jobs WHERE status = ? ORDER BY created_at ASC LIMIT ?`
        )
        .bind("queued", 1)
        .first<Record<string, unknown>>();
  if (!queued) return c.json({ ok: true, job: null }, 200);

  await db
    .prepare(`UPDATE repo_sync_jobs SET status = ?, updated_at = ? WHERE job_id = ?`)
    .bind("dispatching", new Date().toISOString(), String(queued.job_id))
    .run();

  return c.json({ ok: true, job: queued }, 200);
}

export async function handleSyncRunnerComplete<
  E extends { Bindings: CanonicalSyncEnv }
>(c: Context<E>): Promise<Response> {
  if (!authorizeRunnerBearer(c.req.header("Authorization"), c.env.SERVICE_SECRET)) {
    return c.json({ ok: false, error: "unauthorized" }, 401);
  }
  const db = c.env.INGRESS_DB;
  if (!db) return c.json({ ok: false, error: "sync_state_store_unavailable" }, 503);

  const body = (await c.req.json().catch(() => ({}))) as {
    jobId?: string;
    status?: "completed" | "failed";
    error?: string;
  };
  if (!body.jobId || !body.status) {
    return c.json({ ok: false, error: "missing_jobId_or_status" }, 400);
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE repo_sync_jobs SET status = ?, last_error = ?, updated_at = ?, completed_at = ? WHERE job_id = ?`
    )
    .bind(
      body.status,
      body.error ?? null,
      now,
      body.status === "completed" ? now : null,
      body.jobId
    )
    .run();
  return c.json({ ok: true, jobId: body.jobId, status: body.status }, 200);
}
