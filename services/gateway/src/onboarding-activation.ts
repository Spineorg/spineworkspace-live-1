/**
 * Agent Activation & Configuration Fabric (ADR-2026-11-02-01).
 *
 *   POST /api/v1/onboarding/activation  { config } → persist a validated, versioned activation
 *   GET  /api/v1/onboarding/activation             → current activation for the workspace
 *
 * Tenant and actor come from the Gateway-verified session; the workspace is the
 * tenant's primary workspace. The request body never selects scope.
 *
 * Memory boundaries are part of the record: personal memory and Twin working
 * memory are distinct from organizational memory, and promotion into
 * organizational memory is always review-gated — no configuration value can
 * make it automatic.
 */

import { authorizeActivationAgents } from "@spineworkspace/workbench-config";

export const GOVERNANCE_POSTURES = ["standard", "strict", "adaptive"] as const;
export const PROJECTION_DEPTHS = ["summary", "standard", "deep"] as const;
export const WORKING_MEMORY_RETENTION_DAYS = [1, 7, 30] as const;
export const PROMOTION_APPROVERS = ["reviewer", "owner"] as const;

const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_AGENTS = 64;

export interface ActivationConfig {
  governancePosture: (typeof GOVERNANCE_POSTURES)[number];
  projectionDepth: (typeof PROJECTION_DEPTHS)[number];
  agents: string[];
  memory: {
    personalMemory: boolean;
    workingMemoryRetentionDays: (typeof WORKING_MEMORY_RETENTION_DAYS)[number];
    organizationalPromotion: {
      mode: "review_required";
      approver: (typeof PROMOTION_APPROVERS)[number];
    };
  };
}

export interface ActivationRecord {
  activationId: string;
  version: number;
  status: "active" | "configured";
  contentHash: string;
  config: ActivationConfig;
  createdAt: string;
}

type Validation = { ok: true; config: ActivationConfig } | { ok: false; issues: string[] };

function oneOf<T extends readonly unknown[]>(list: T, value: unknown): value is T[number] {
  return (list as readonly unknown[]).includes(value);
}

/** Normalizes into a canonical shape so identical intent hashes identically. */
export function validateActivationConfig(input: unknown): Validation {
  const issues: string[] = [];
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const memory = (raw.memory && typeof raw.memory === "object" ? raw.memory : {}) as Record<
    string,
    unknown
  >;
  const promotion = (
    memory.organizationalPromotion && typeof memory.organizationalPromotion === "object"
      ? memory.organizationalPromotion
      : {}
  ) as Record<string, unknown>;

  if (!oneOf(GOVERNANCE_POSTURES, raw.governancePosture)) issues.push("governancePosture invalid");
  if (!oneOf(PROJECTION_DEPTHS, raw.projectionDepth)) issues.push("projectionDepth invalid");

  const agents = Array.isArray(raw.agents) ? raw.agents : null;
  if (!agents || agents.length === 0) issues.push("agents must be a non-empty list");
  else if (agents.length > MAX_AGENTS) issues.push(`agents exceeds ${MAX_AGENTS}`);
  else if (!agents.every((id) => typeof id === "string" && AGENT_ID.test(id))) {
    issues.push("agents contains an invalid id");
  }

  if (typeof memory.personalMemory !== "boolean") issues.push("memory.personalMemory invalid");
  if (!oneOf(WORKING_MEMORY_RETENTION_DAYS, memory.workingMemoryRetentionDays)) {
    issues.push("memory.workingMemoryRetentionDays invalid");
  }
  if (promotion.mode !== "review_required") {
    issues.push("memory.organizationalPromotion.mode must be review_required");
  }
  if (!oneOf(PROMOTION_APPROVERS, promotion.approver)) {
    issues.push("memory.organizationalPromotion.approver invalid");
  }

  if (issues.length > 0) return { ok: false, issues };

  return {
    ok: true,
    config: {
      governancePosture: raw.governancePosture as ActivationConfig["governancePosture"],
      projectionDepth: raw.projectionDepth as ActivationConfig["projectionDepth"],
      agents: [...new Set(agents as string[])].sort(),
      memory: {
        personalMemory: memory.personalMemory as boolean,
        workingMemoryRetentionDays:
          memory.workingMemoryRetentionDays as ActivationConfig["memory"]["workingMemoryRetentionDays"],
        organizationalPromotion: {
          mode: "review_required",
          approver: promotion.approver as ActivationConfig["memory"]["organizationalPromotion"]["approver"],
        },
      },
    },
  };
}

export async function hashActivationConfig(config: ActivationConfig): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(config))
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pure write decision: reuse the latest version when intent is unchanged. */
export function planActivationWrite(
  latest: { version: number; contentHash: string } | null,
  contentHash: string
): { kind: "reuse"; version: number } | { kind: "insert"; version: number } {
  if (latest && latest.contentHash === contentHash) return { kind: "reuse", version: latest.version };
  return { kind: "insert", version: (latest?.version ?? 0) + 1 };
}

interface ActivationRow {
  workspace_id: string;
  version: number;
  config_json: string;
  content_hash: string;
  created_at: string;
  status: ActivationRecord["status"];
}

function toRecord(row: ActivationRow): ActivationRecord {
  return {
    activationId: `${row.workspace_id}:v${row.version}`,
    version: row.version,
    status: row.status,
    contentHash: row.content_hash,
    config: JSON.parse(row.config_json) as ActivationConfig,
    createdAt: row.created_at,
  };
}

async function readLatest(
  db: D1Database,
  tenantId: string,
  workspaceId: string,
  activeOnly = false,
): Promise<ActivationRow | null> {
  // Only rows created by a run require that run's verification contract.
  // Reusing an older direct activation must not revoke its existing status.
  return db
    .prepare(
      `WITH scoped_activations AS (
         SELECT a.workspace_id, a.version, a.config_json, a.content_hash, a.created_at,
           CASE WHEN EXISTS (
             SELECT 1 FROM platform_activation_runs r
             JOIN platform_activation_evidence e ON e.run_id = r.run_id AND e.tenant_id = r.tenant_id
              WHERE r.tenant_id = a.tenant_id AND r.workspace_id = a.workspace_id
                AND r.config_version = a.version
                AND e.step_id = 'configuration' AND e.kind = 'configuration'
                AND e.source = 'workspace_activations' AND json_extract(e.payload_json, '$.idempotent') = 0
           ) AND NOT EXISTS (
             SELECT 1 FROM platform_activation_runs r
             JOIN platform_activation_steps s ON s.run_id = r.run_id AND s.tenant_id = r.tenant_id
              WHERE r.tenant_id = a.tenant_id AND r.workspace_id = a.workspace_id
                AND r.config_version = a.version AND r.plan_hash = a.content_hash
                AND r.status = 'ready' AND s.step_id = 'verification' AND s.status = 'succeeded'
           ) THEN 'configured' ELSE 'active' END AS status
         FROM workspace_activations a
        WHERE a.tenant_id = ? AND a.workspace_id = ?
       ) SELECT * FROM scoped_activations
        ${activeOnly ? "WHERE status = 'active'" : ""}
        ORDER BY version DESC
        LIMIT 1`
    )
    .bind(tenantId, workspaceId)
    .first<ActivationRow>();
}

export interface OnboardingActivationDeps {
  db?: D1Database;
  resolveWorkspaceId: (tenantId: string) => Promise<string>;
  /** Work role from the verified membership record, never from the request. */
  loadWorkRole: (tenantId: string, actorId: string) => Promise<string | null>;
  now?: () => string;
}

export interface OnboardingActivationScope {
  tenantId: string | null;
  actorId: string;
  /** Verified tenant membership role (owner/admin/member…). */
  membershipRole: string | null;
}

/** Only workspace authorities may change which agents run and how memory is governed. */
export const ACTIVATION_WRITE_ROLES = ["owner", "admin"] as const;

export function canWriteActivation(membershipRole: string | null): boolean {
  return oneOf(ACTIVATION_WRITE_ROLES, membershipRole);
}

function respond(body: unknown, status: number, corsOrigin: string): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": corsOrigin },
  });
}

export async function handleOnboardingActivation(
  request: Request,
  scope: OnboardingActivationScope,
  deps: OnboardingActivationDeps,
  corsOrigin: string
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return respond({ error: "method_not_allowed" }, 405, corsOrigin);
  }
  if (!scope.tenantId) return respond({ error: "tenant_required" }, 409, corsOrigin);
  if (!deps.db) return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);

  let workspaceId: string;
  try {
    workspaceId = await deps.resolveWorkspaceId(scope.tenantId);
  } catch {
    return respond({ error: "workspace_unavailable", retryable: true }, 503, corsOrigin);
  }

  try {
    if (request.method === "GET") {
      const latest = await readLatest(deps.db, scope.tenantId, workspaceId);
      if (!latest) return respond({ error: "activation_not_found" }, 404, corsOrigin);
      // A new attempt must not replace the last verified configuration. Keep
      // its candidate visible for review without advertising it as active.
      if (latest.status === "configured") {
        const active = await readLatest(deps.db, scope.tenantId, workspaceId, true);
        if (active) return respond({ record: toRecord(active), candidate: toRecord(latest) }, 200, corsOrigin);
      }
      return respond({ record: toRecord(latest) }, 200, corsOrigin);
    }

    if (!canWriteActivation(scope.membershipRole)) {
      return respond({ error: "activation_forbidden" }, 403, corsOrigin);
    }

    const body = (await request.json().catch(() => null)) as { config?: unknown } | null;
    const validation = validateActivationConfig(body?.config);
    if (!validation.ok) {
      return respond({ error: "activation_invalid", issues: validation.issues }, 422, corsOrigin);
    }

    const workRole = await deps.loadWorkRole(scope.tenantId, scope.actorId);
    const decision = authorizeActivationAgents(workRole, validation.config.agents);
    if (!decision.ok) {
      return respond(
        { error: "agents_not_authorized_for_role", unauthorized: decision.unauthorized },
        403,
        corsOrigin
      );
    }
    validation.config.agents = decision.agents;

    const contentHash = await hashActivationConfig(validation.config);
    const latest = await readLatest(deps.db, scope.tenantId, workspaceId);
    const plan = planActivationWrite(
      latest ? { version: latest.version, contentHash: latest.content_hash } : null,
      contentHash
    );
    if (plan.kind === "reuse" && latest) {
      if (latest.status !== "active") {
        return respond({ error: "activation_verification_required", idempotent: true, record: toRecord(latest) }, 409, corsOrigin);
      }
      return respond({ idempotent: true, record: toRecord(latest) }, 200, corsOrigin);
    }

    const row: ActivationRow = {
      workspace_id: workspaceId,
      version: plan.version,
      config_json: JSON.stringify(validation.config),
      content_hash: contentHash,
      created_at: (deps.now ?? (() => new Date().toISOString()))(),
      status: "active",
    };
    await deps.db
      .prepare(
        `INSERT INTO workspace_activations
           (workspace_id, version, tenant_id, actor_id, config_json, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.workspace_id,
        row.version,
        scope.tenantId,
        scope.actorId,
        row.config_json,
        row.content_hash,
        row.created_at
      )
      .run();
    return respond({ idempotent: false, record: toRecord(row) }, 201, corsOrigin);
  } catch {
    // A concurrent write on the same version hits the primary key; the client may retry.
    return respond({ error: "activation_store_unavailable", retryable: true }, 503, corsOrigin);
  }
}
