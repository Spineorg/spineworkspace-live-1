import { Hono } from "hono";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";
import {
  configurationApplySchema, configurationPayloadSchema, configurationVersionSchema,
  type ConfigurationScope, type ConfigurationVersion,
} from "@spineworkspace/contracts";
import type { Env } from "./context";
import { readBoundedTenantBody, resolveBoundTenantAuthority } from "./tenant-route-authority";

const TABLE = "workspace_configuration_versions";
type Workspace = { name: string; settings: string | null; configuration_revision: number };
type VersionRow = {
  id: string; tenant_id: string; workspace_id: string; version: number; status: string;
  payload_json: string; payload_hash: string; validation_json: string | null; observation_json: string | null;
  created_by: string; created_at: string; validated_at: string | null; activated_at: string | null;
  superseded_at: string | null; rollback_of: string | null;
};
type Actor = ConfigurationScope & { role: string; trace: string };
const memberSql = `EXISTS (SELECT 1 FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
  WHERE m.tenant_id=? AND COALESCE(m.principal_id,m.id)=?
  AND lower(m.status)='active' AND lower(m.role) IN ('owner','admin') AND lower(t.status)='active')`;
function canonical(value: unknown): string {
  if (!value || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}
async function hash(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
function settings(row: Workspace): Record<string, unknown> {
  const value: unknown = row.settings === null ? {} : JSON.parse(row.settings);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid workspace settings");
  return value as Record<string, unknown>;
}
function receipt(row: Workspace): { versionId: string; version: number; payloadHash: string } | null {
  const value = settings(row).platformConfiguration;
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || !("versionId" in value) || typeof value.versionId !== "string" ||
    !("version" in value) || !Number.isSafeInteger(value.version) || Number(value.version) < 1 ||
    !("payloadHash" in value) || typeof value.payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(value.payloadHash)) throw new Error("Invalid workspace receipt");
  return { versionId: value.versionId, version: Number(value.version), payloadHash: value.payloadHash };
}
const runtimeRevision = (row: Workspace, actor: Actor) => hash({ tenantId: actor.tenantId, workspaceId: actor.workspaceId,
  name: row.name, settings: row.settings, configurationRevision: row.configuration_revision });
function version(row: VersionRow): ConfigurationVersion {
  return configurationVersionSchema.parse({ id: row.id, tenantId: row.tenant_id, workspaceId: row.workspace_id,
    version: row.version, status: row.status, payload: JSON.parse(row.payload_json), payloadHash: row.payload_hash,
    validation: row.validation_json ? JSON.parse(row.validation_json) : null,
    observation: row.observation_json ? JSON.parse(row.observation_json) : null,
    createdBy: row.created_by, createdAt: row.created_at, validatedAt: row.validated_at, activatedAt: row.activated_at,
    supersededAt: row.superseded_at, rollbackOf: row.rollback_of });
}
async function load(db: D1Database, actor: Actor, id?: string): Promise<VersionRow | null> {
  return db.prepare(`SELECT * FROM ${TABLE} WHERE tenant_id=? AND workspace_id=? AND ${id ? "id=?" : "status IN ('active','observed')"}`)
    .bind(actor.tenantId, actor.workspaceId, ...(id ? [id] : [])).first<VersionRow>();
}
async function draft(db: D1Database, actor: Actor, row: Workspace, payload: unknown, rollbackOf: string | null = null) {
  const parsed = configurationPayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  const id = `cfg_${crypto.randomUUID()}`, now = new Date().toISOString(), digest = await hash(parsed.data);
  const result = await db.prepare(`INSERT INTO ${TABLE}
    (id,tenant_id,workspace_id,version,status,payload_json,payload_hash,created_by,created_at,rollback_of,last_action,last_actor,last_role,last_trace,last_at)
    SELECT ?,?,?,MAX(COALESCE(MAX(version),0),?)+1,'draft',?,?,?,?,?,?,?,?,?,?
    FROM ${TABLE} WHERE tenant_id=? AND workspace_id=?
    HAVING ${memberSql} AND EXISTS(SELECT 1 FROM workspaces WHERE tenant_id=? AND id=?)`)
    .bind(id, actor.tenantId, actor.workspaceId, receipt(row)?.version ?? 0, JSON.stringify(parsed.data), digest,
      actor.principalId, now, rollbackOf, rollbackOf ? "configuration.rollback.draft" : "configuration.draft.create",
      actor.principalId, actor.role, actor.trace, now, actor.tenantId, actor.workspaceId,
      actor.tenantId, actor.principalId, actor.tenantId, actor.workspaceId).run();
  if (!result.success || result.meta.changes !== 1) throw new Error("Configuration draft was not recorded");
  const saved = await load(db, actor, id);
  if (!saved) throw new Error("Configuration draft readback failed");
  return version(saved);
}
export const workspaceConfigurationLifecycle = new Hono<{ Bindings: Env }>();
workspaceConfigurationLifecycle.all("*", async c => {
  c.header("Cache-Control", "private, no-store");
  const tenantId = c.req.param("tenantId")!, workspaceId = c.req.param("workspaceId")!;
  const path = new URL(c.req.url).pathname.split("/configuration/lifecycle")[1];
  const match = /^\/versions\/(cfg_[a-f0-9-]{36})(?:\/(validate|impact|apply|rollback|audit))?$/.exec(path);
  const id = match?.[1], operation = match ? match[2] ?? "version" : path.slice(1);
  const method = ["versions", "active", "version", "impact", "audit"].includes(operation) ? "GET" : "POST";
  if ((!match && !["versions", "active", "drafts", "observe", "audit"].includes(operation)) || new URL(c.req.url).search)
    return c.json({ error: "Configuration route not found" }, 404);
  if (c.req.method !== method) return c.json({ error: "Method not allowed" }, 405);
  try {
    const raw = method === "POST" ? await readBoundedTenantBody(c.req.raw) : "";
    if (raw === null) return c.json({ error: "Configuration request exceeds 16 KiB" }, 413);
    const authority = await resolveBoundTenantAuthority(c.req.raw, c.env, tenantId, raw);
    if (!authority.ok) return c.json({ error: authority.message }, authority.status);
    // The new lifecycle accepts only a request-bound product Gateway assertion.
    // A tenant credential alone cannot select a different workspace in a URL.
    const assertion = c.req.header("x-iw-gateway-assertion"), secret = c.env.CONTEXT_GATEWAY_ASSERTION_SECRET;
    const claim = assertion && secret ? await verifyContextGatewayAssertion(secret, assertion) : null;
    if (!claim || claim.workspaceId !== workspaceId) return c.json({ error: "Configuration workspace authority required" }, 403);
    const actor: Actor = { tenantId, workspaceId, principalId: authority.principalId, role: authority.role.toLowerCase(), trace: claim.nonce };
    const tenant = await c.env.DB.prepare("SELECT status FROM tenants WHERE id=?").bind(tenantId).first<{status:string}>();
    if (tenant?.status.toLowerCase() !== "active") return c.json({ error: "Active tenant authority is required" }, 403);
    if (method === "POST" && !["owner", "admin"].includes(actor.role)) return c.json({ error: "Owner or admin membership is required" }, 403);
    const db = c.env.DB, row = await db.prepare(`SELECT w.name,w.settings,COALESCE(r.revision,0) AS configuration_revision
      FROM workspaces w JOIN tenants t ON t.id=w.tenant_id LEFT JOIN workspace_configuration_runtime_revisions r ON r.tenant_id=w.tenant_id AND r.workspace_id=w.id
      WHERE w.tenant_id=? AND w.id=? AND lower(t.status)='active'`).bind(tenantId, workspaceId).first<Workspace>();
    if (!row) return c.json({ error: "Workspace not found" }, 404);
    const respond = (data: unknown, status: 200 | 201 = 200) => c.json({ format: "configuration-lifecycle.v1",
      scope: { tenantId, workspaceId, principalId: actor.principalId }, asOf: new Date().toISOString(), data }, status);
    let body: unknown = {};
    if (raw) { try { body = JSON.parse(raw); } catch { return c.json({ error: "Invalid JSON" }, 400); } }
    if (!["drafts", "apply"].includes(operation) && raw && canonical(body) !== "{}") return c.json({ error: "This operation accepts no payload" }, 400);
    if (operation === "drafts") {
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || !("payload" in body)) return c.json({ error: "A workspace.name payload is required" }, 400);
      const saved = await draft(db, actor, row, body.payload);
      return saved ? respond({ version: saved }, 201) : c.json({ error: "Only workspace.name (1–200 characters) is supported" }, 400);
    }
    if (operation === "versions") {
      const result = await db.prepare(`SELECT * FROM ${TABLE} WHERE tenant_id=? AND workspace_id=? ORDER BY version DESC LIMIT 201`).bind(tenantId, workspaceId).all<VersionRow>();
      if (!result.success || !Array.isArray(result.results)) throw new Error("Configuration list unavailable");
      return respond({ versions: result.results.slice(0, 200).map(version), activeVersionId: (await load(db, actor))?.id ?? null, truncated: result.results.length > 200 });
    }
    if (operation === "audit") {
      if (id && !await load(db, actor, id)) return c.json({ error: "Configuration version not found" }, 404);
      const result = await db.prepare(`SELECT * FROM workspace_configuration_audit WHERE tenant_id=? AND workspace_id=? ${id ? "AND target_id=?" : ""} ORDER BY occurred_at DESC,id DESC LIMIT 201`)
        .bind(tenantId, workspaceId, ...(id ? [id] : [])).all<{ id: string; tenant_id: string; workspace_id: string; actor_id: string; actor_role: string; action: string; target_id: string; outcome: string; detail_json: string; trace_id: string; occurred_at: string }>();
      if (!result.success || !Array.isArray(result.results)) throw new Error("Configuration audit unavailable");
      return respond({ events: result.results.slice(0, 200).map(event => ({ id: event.id, tenantId: event.tenant_id, workspaceId: event.workspace_id,
        actorId: event.actor_id, actorRole: event.actor_role, action: event.action, targetType: "config_version", targetId: event.target_id,
        outcome: event.outcome, detail: JSON.parse(event.detail_json), traceId: event.trace_id, occurredAt: event.occurred_at })), truncated: result.results.length > 200 });
    }
    const target = await load(db, actor, id), active = await load(db, actor);
    if (operation === "active") return respond({ version: target ? version(target) : null });
    if (!target) return c.json({ error: "Configuration version not found" }, 404);
    const saved = version(target);
    if (operation === "version") return respond({ version: saved });
    if (await hash(saved.payload) !== saved.payloadHash) return c.json({ error: "Saved payload hash does not match; create a fresh draft" }, 409);
    if (operation === "impact") return respond({ preview: { versionId: target.id, payloadHash: target.payload_hash,
      activeVersionId: active?.id ?? null, runtimeRevision: await runtimeRevision(row, actor),
      changes: row.name === saved.payload.workspace.name ? [] : [{ path: "workspace.name", before: row.name, after: saved.payload.workspace.name }],
      affectedCapabilities: [], affectedConnections: [], requiresActivation: row.name !== saved.payload.workspace.name,
      blockers: target.status === "validated" && saved.validation?.valid ? [] : ["Validate a draft before applying it."] } });
    if (operation === "rollback") {
      if (!target.activated_at) return c.json({ error: "Only a previously applied version can become a rollback draft" }, 409);
      return respond({ version: await draft(db, actor, row, saved.payload, target.id) }, 201);
    }
    const now = new Date().toISOString();
    if (operation === "validate") {
      if (target.status === "validated" && saved.validation?.valid) return respond({ version: saved, validation: saved.validation });
      if (target.status !== "draft") return c.json({ error: "Only a draft can be validated" }, 409);
      const validation = { valid: true, issues: [], validatedAt: now, validatedBy: actor.principalId };
      const result = await db.prepare(`UPDATE ${TABLE} SET status='validated', validation_json=?, validated_at=?,
        last_action='configuration.validate',last_actor=?,last_role=?,last_trace=?,last_at=?
        WHERE id=? AND tenant_id=? AND workspace_id=? AND status='draft' AND payload_hash=? AND payload_json=? AND ${memberSql}`)
        .bind(JSON.stringify(validation), now, actor.principalId, actor.role, actor.trace, now, target.id, tenantId, workspaceId,
          target.payload_hash, target.payload_json, tenantId, actor.principalId).run();
      if (!result.success) throw new Error("Validation unavailable");
      if (result.meta.changes !== 1) return c.json({ error: "Configuration or membership changed" }, 409);
      const readback = await load(db, actor, target.id);
      if (!readback) throw new Error("Validation readback unavailable");
      return respond({ version: version(readback), validation });
    }
    if (operation === "apply") {
      const input = configurationApplySchema.safeParse(body);
      if (!input.success) return c.json({ error: "The exact hash and reviewed workspace baseline are required" }, 400);
      const current = receipt(row), digest = await hash({ workspace: { name: row.name } });
      if (input.data.payloadHash !== saved.payloadHash) return c.json({ error: "Reviewed payload hash changed" }, 409);
      const detail = "Workspace name applied. Use independent observation to verify it; runtime activation is unchanged.";
      if (active?.id === target.id && current?.versionId === target.id && current.version === target.version &&
        current.payloadHash === target.payload_hash && digest === target.payload_hash) return respond({ version: saved, applied: true, detail });
      if (target.status !== "validated" || !saved.validation?.valid || input.data.expectedActiveVersionId !== (active?.id ?? null) ||
        input.data.expectedRuntimeRevision !== await runtimeRevision(row, actor) || (current && target.version <= current.version))
        return c.json({ error: "Configuration or workspace changed; refresh the preview" }, 409);
      const nextSettings = JSON.stringify({ ...settings(row), platformConfiguration: { versionId: target.id, version: target.version,
        payloadHash: target.payload_hash, appliedBy: actor.principalId, appliedAt: now } });
      const result = await db.prepare(`INSERT INTO workspace_configuration_applies
        (version_id,tenant_id,workspace_id,actor_id,actor_role,trace_id,applied_at,expected_active_id,expected_name,expected_settings,next_settings,expected_revision)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ${TABLE} WHERE id=? AND tenant_id=? AND workspace_id=?
          AND status='validated' AND payload_hash=? AND payload_json=? AND validation_json=?)`)
        .bind(target.id, tenantId, workspaceId, actor.principalId, actor.role, actor.trace, now, input.data.expectedActiveVersionId,
          row.name, row.settings, nextSettings, row.configuration_revision, target.id, tenantId, workspaceId, target.payload_hash, target.payload_json, target.validation_json).run();
      if (!result.success) throw new Error("Apply unavailable");
      if (result.meta.changes !== 1) return c.json({ error: "Configuration changed; apply was not performed" }, 409);
      const applied = await load(db, actor, target.id);
      if (!applied) throw new Error("Apply receipt unavailable");
      return respond({ version: version(applied), applied: true, detail });
    }
    // Separate command: read the actual workspace name plus its durable receipt,
    // then persist observation only if neither runtime nor active version moved.
    const current = receipt(row), digest = await hash({ workspace: { name: row.name } });
    const matches = current?.versionId === target.id && current.version === target.version &&
      current.payloadHash === target.payload_hash && digest === target.payload_hash;
    const observation = { state: matches ? "verified" : "partial", source: "tenants.workspace",
      observedAt: now, detail: matches ? "The workspace owner independently read the applied workspace name and exact version. Runtime readiness is not assessed."
        : "Current workspace metadata or receipt differs from the applied version." };
    const result = await db.prepare(`UPDATE ${TABLE} SET status=?,observation_json=?,last_action='configuration.observe',last_actor=?,last_role=?,last_trace=?,last_at=?
      WHERE id=? AND tenant_id=? AND workspace_id=? AND status IN ('active','observed') AND ${memberSql}
        AND EXISTS(SELECT 1 FROM workspaces w LEFT JOIN workspace_configuration_runtime_revisions r ON r.tenant_id=w.tenant_id AND r.workspace_id=w.id
          WHERE w.tenant_id=? AND w.id=? AND w.name=? AND w.settings IS ? AND COALESCE(r.revision,0)=?)`)
      .bind(matches ? "observed" : "active", JSON.stringify(observation), actor.principalId, actor.role, actor.trace, now,
        target.id, tenantId, workspaceId, tenantId, actor.principalId, tenantId, workspaceId, row.name, row.settings, row.configuration_revision).run();
    if (!result.success) throw new Error("Observation unavailable");
    if (result.meta.changes !== 1) return c.json({ error: "Configuration or workspace changed during observation" }, 409);
    const observed = await load(db, actor, target.id);
    if (!observed) throw new Error("Observation readback unavailable");
    return respond({ version: version(observed), observation });
  } catch (error) {
    if (error instanceof Error && /configuration_apply_conflict|UNIQUE constraint failed: workspace_configuration_applies/.test(error.message))
      return c.json({ error: "Configuration changed; refresh before retrying" }, 409);
    return c.json({ error: "Workspace configuration owner is unavailable" }, 503);
  }
});
