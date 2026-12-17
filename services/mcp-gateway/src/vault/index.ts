/**
 * Vault workflow — every new secret/env/key addition routes through Infisical.
 *
 * Replaces the GitHub Actions `secrets-vault` workflow (Actions minutes are
 * exhausted on the org). Two halves:
 *
 *   POST /webhooks/github   — HMAC-verified GitHub webhook (push, pull_request).
 *                             Fetches the diff, extracts secret-shaped keys,
 *                             checks the Infisical vault, audits to KV, and
 *                             comments on the PR when keys are missing.
 *   POST /vault/register    — authenticated secret write to the vault.
 *   POST /vault/check       — audit an arbitrary diff or key list.
 *   GET  /vault/audit       — recent audit trail (KV).
 *
 * Secret values are never logged or echoed.
 */

import type { SpineGatewayEnv } from "../gateway/server";
import { resolveRequestContext } from "../gateway/request-context";

const INFISICAL_BASE = "https://app.infisical.com/api/v3/secrets/raw";
const AUDIT_INDEX_KEY = "vault:audit:index";
const AUDIT_LIMIT = 200;

const SECRET_KEY = /SECRET|_KEY|TOKEN|PASSWORD|CREDENTIAL|PRIVATE/i;
const NON_SECRET =
  /^(PATH|HOME|SHELL|TERM|PWD|LANG|EDITOR|USER|SHLVL|HOSTNAME|LOGNAME|TMPDIR|NODE_ENV|CI|GITHUB_)/;

// ─── Diff key extraction (mirrors scripts/vault-check.mjs) ───────────────────

export function candidateKeys(diffText: string): string[] {
  const keys = new Set<string>();
  for (const line of diffText.split("\n")) {
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    const body = line.slice(1);
    for (const m of body.matchAll(/^\s*([A-Z][A-Z0-9_]{3,60})\s*=/g)) keys.add(m[1]);
    for (const m of body.matchAll(/["']([A-Z][A-Z0-9_]{3,60})["']\s*:/g)) keys.add(m[1]);
    for (const m of body.matchAll(/wrangler\s+secret\s+put\s+([A-Z][A-Z0-9_]+)/g)) keys.add(m[1]);
    for (const m of body.matchAll(/binding\s*=\s*"([A-Z][A-Z0-9_]{3,60})"/g)) keys.add(m[1]);
  }
  return [...keys].filter((k) => SECRET_KEY.test(k) && !NON_SECRET.test(k));
}

// ─── Infisical API ──────────────────────────────────────────────────────────

function vaultTarget(env: SpineGatewayEnv) {
  return {
    project: env.INFISICAL_PROJECT_ID ?? "6b21acb7-79c9-48bf-82e7-bf1a4dc9c031",
    envSlug: env.INFISICAL_ENV ?? "prod",
  };
}

async function vaultKeys(env: SpineGatewayEnv): Promise<Set<string>> {
  const { project, envSlug } = vaultTarget(env);
  const url = `${INFISICAL_BASE}?environment=${envSlug}&workspaceId=${project}&secretPath=%2F&include_imports=true`;
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${env.INFISICAL_TOKEN}` },
  });
  if (!r.ok) throw new Error(`infisical list: ${r.status}`);
  const d = (await r.json()) as { secrets?: Array<{ secretKey: string }> };
  return new Set((d.secrets ?? []).map((s) => s.secretKey));
}

async function vaultSet(
  env: SpineGatewayEnv,
  name: string,
  value: string,
  secretPath: string,
  comment: string
): Promise<"created" | "updated"> {
  const { project, envSlug } = vaultTarget(env);
  const headers = {
    Authorization: `Bearer ${env.INFISICAL_TOKEN}`,
    "Content-Type": "application/json",
  };
  const head = await fetch(
    `${INFISICAL_BASE}/${name}?environment=${envSlug}&workspaceId=${project}&secretPath=${encodeURIComponent(secretPath)}`,
    { headers }
  );
  const exists = head.status === 200;
  const r = await fetch(`${INFISICAL_BASE}/${name}`, {
    method: exists ? "PATCH" : "POST",
    headers,
    body: JSON.stringify({
      workspaceId: project,
      environment: envSlug,
      secretPath,
      secretValue: value,
      secretComment: comment,
      skipMultilineEncoding: false,
    }),
  });
  if (!r.ok) throw new Error(`infisical write: ${r.status}`);
  return exists ? "updated" : "created";
}

// ─── Audit trail (MCP_CACHE KV) ─────────────────────────────────────────────

interface AuditEntry {
  ts: string;
  kind: "check" | "register" | "webhook";
  source: string;
  keys: string[];
  missing: string[];
  ref?: string;
}

async function audit(env: SpineGatewayEnv, entry: AuditEntry): Promise<void> {
  if (!env.MCP_CACHE) return;
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const key = `vault:audit:${id}`;
  await env.MCP_CACHE.put(key, JSON.stringify({ id, ...entry }));
  const idx = ((await env.MCP_CACHE.get(AUDIT_INDEX_KEY, "json")) as string[] | null) ?? [];
  idx.unshift(key);
  await env.MCP_CACHE.put(AUDIT_INDEX_KEY, JSON.stringify(idx.slice(0, AUDIT_LIMIT)));
}

// ─── GitHub helpers ─────────────────────────────────────────────────────────

async function githubFetch(
  env: SpineGatewayEnv,
  url: string,
  accept = "application/vnd.github+json"
) {
  const r = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: accept,
      "User-Agent": "spine-vault-workflow",
    },
  });
  if (!r.ok) throw new Error(`github ${r.status}: ${url}`);
  return r;
}

async function githubComment(env: SpineGatewayEnv, commentsUrl: string, body: string) {
  if (!env.GITHUB_TOKEN) return;
  await fetch(commentsUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "spine-vault-workflow",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ body }),
  });
}

async function verifyGithubSignature(request: Request, env: SpineGatewayEnv, rawBody: string) {
  if (!env.GITHUB_WEBHOOK_SECRET) return false;
  const sig = request.headers.get("X-Hub-Signature-256");
  if (!sig?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.GITHUB_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expected =
    "sha256=" + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return expected === sig;
}

// ─── Webhook processing ─────────────────────────────────────────────────────

async function processGithubEvent(
  env: SpineGatewayEnv,
  event: string,
  payload: Record<string, any>
): Promise<void> {
  let diff = "";
  let ref = "";
  let commentsUrl: string | undefined;

  if (event === "push" && payload.after) {
    ref = `push ${payload.after.slice(0, 7)}`;
    const compare = payload.compare as string | undefined;
    if (compare) {
      diff = await (await githubFetch(env, compare, "application/vnd.github.v3.diff")).text();
    }
  } else if (event === "pull_request" && payload.pull_request) {
    const pr = payload.pull_request;
    ref = `PR #${pr.number} (${pr.head?.sha?.slice(0, 7)})`;
    commentsUrl = pr.comments_url;
    if (["opened", "synchronize", "reopened"].includes(payload.action)) {
      diff = await (await githubFetch(env, pr.diff_url)).text();
    }
  } else {
    return;
  }

  if (!diff) return;
  const keys = candidateKeys(diff);
  if (!keys.length) return;

  const existing = await vaultKeys(env);
  const missing = keys.filter((k) => !existing.has(k));

  await audit(env, {
    ts: new Date().toISOString(),
    kind: "webhook",
    source: event,
    keys,
    missing,
    ref,
  });

  if (missing.length && commentsUrl) {
    await githubComment(
      env,
      commentsUrl,
      `🔐 **Vault check** — ${missing.length} new secret-shaped key(s) not registered in Infisical:\n\n` +
        missing.map((k) => `- \`${k}\``).join("\n") +
        `\n\nRegister via the Infisical MCP or \`POST /vault/register\` on the gateway.`
    );
  }
}

// ─── Router ─────────────────────────────────────────────────────────────────

export async function handleVaultRequest(
  request: Request,
  env: SpineGatewayEnv,
  ctx: ExecutionContext,
  pathname: string
): Promise<Response> {
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data, null, 2), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  // GitHub webhook — HMAC is its own auth, no JWT needed
  if (pathname === "/webhooks/github" && request.method === "POST") {
    const rawBody = await request.text();
    if (!(await verifyGithubSignature(request, env, rawBody))) {
      return json({ error: "invalid_signature" }, 401);
    }
    const event = request.headers.get("X-GitHub-Event") ?? "";
    let payload: Record<string, any>;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid_payload" }, 400);
    }
    ctx.waitUntil(
      processGithubEvent(env, event, payload).catch((e) =>
        console.error(`[vault] webhook processing failed: ${e}`)
      )
    );
    return json({ accepted: true, event }, 202);
  }

  // Everything below requires either a resolved principal or the admin bearer
  const bearer = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  const adminOk =
    bearer && (bearer === env.GATEWAY_CONNECTOR_AUTH_SECRET || bearer === env.VAULT_ADMIN_TOKEN);
  if (!adminOk) {
    try {
      const principal = await resolveRequestContext(request, env);
      // A Neon session plus tenant membership has no vault grant.
      if (principal.authProvider === "neon-auth") {
        return json({ error: "capability_grant_required" }, 403);
      }
    } catch {
      return json({ error: "authentication_required" }, 401);
    }
  }

  if (!env.INFISICAL_TOKEN) {
    return json({ error: "vault_unconfigured", hint: "set INFISICAL_TOKEN worker secret" }, 503);
  }

  // POST /vault/register {name, value, environment?, path?, comment?}
  if (pathname === "/vault/register" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, string>;
    const { name, value } = body;
    if (!name || !/^[A-Z][A-Z0-9_]{2,80}$/.test(name) || value === undefined) {
      return json({ error: "bad_request", hint: "name (UPPER_SNAKE) + value required" }, 400);
    }
    const action = await vaultSet(env, name, value, body.path ?? "/", body.comment ?? "");
    await audit(env, {
      ts: new Date().toISOString(),
      kind: "register",
      source: "api",
      keys: [name],
      missing: [],
    });
    return json({ ok: true, name, action }); // value deliberately not echoed
  }

  // POST /vault/check {diff} | {keys: []}
  if (pathname === "/vault/check" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      diff?: string;
      keys?: string[];
    };
    const keys = body.keys ?? candidateKeys(body.diff ?? "");
    const existing = await vaultKeys(env);
    const missing = keys.filter((k) => !existing.has(k));
    await audit(env, {
      ts: new Date().toISOString(),
      kind: "check",
      source: "api",
      keys,
      missing,
    });
    return json({ ok: missing.length === 0, checked: keys.length, missing });
  }

  // GET /vault/audit — recent audit entries (metadata only)
  if (pathname === "/vault/audit" && request.method === "GET") {
    if (!env.MCP_CACHE) return json({ entries: [], hint: "MCP_CACHE not bound" });
    const idx = ((await env.MCP_CACHE.get(AUDIT_INDEX_KEY, "json")) as string[] | null) ?? [];
    const entries = await Promise.all(idx.slice(0, 50).map((k) => env.MCP_CACHE!.get(k, "json")));
    return json({ entries: entries.filter(Boolean) });
  }

  return json({ error: "not_found" }, 404);
}

