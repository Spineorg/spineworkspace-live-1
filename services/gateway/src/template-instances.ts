/**
 * Template instance registry — durable, tenant-bound operational template state.
 *
 * Instances are scoped to tenant + workspace, carry a policy snapshot id, and
 * never store credentials. Action execution delegates to the Workbench
 * Capability Fabric when a governed capability mapping exists.
 */

import { resolveTemplateActionCapability } from "@spineworkspace/workbench-config";
import { z } from "zod";
import { routeWorkbenchCapabilityRequest } from "./workbench-capabilities";

export interface TemplateInstanceActor {
  tenantId: string;
  workspaceId: string;
  userId: string;
  role: string;
  policySnapshotId: string;
}

export interface TemplateInstanceEnv {
  DB?: D1Database;
}

export interface TemplateInstanceRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  templateId: string;
  templateVersion: number;
  policySnapshotId: string;
  createdBy: string;
  status: "draft" | "active" | "archived";
  data: Record<string, unknown>;
  projectionBindings: string[];
  createdAt: string;
  updatedAt: string;
}

const CreateBody = z
  .object({
    templateId: z.string().min(1),
    templateVersion: z.number().int().positive().optional(),
    initialData: z.record(z.string(), z.unknown()).optional(),
    projectionBindings: z.array(z.string()).optional(),
  })
  .strict();

const UpdateBody = z
  .object({
    data: z.record(z.string(), z.unknown()).optional(),
    projectionBindings: z.array(z.string()).optional(),
  })
  .strict();

const ExecuteBody = z
  .object({
    capabilityId: z.string().min(1),
    input: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function rowToRecord(row: Record<string, unknown>): TemplateInstanceRecord | null {
  if (
    typeof row.id !== "string" ||
    typeof row.tenant_id !== "string" ||
    typeof row.workspace_id !== "string" ||
    typeof row.template_id !== "string" ||
    typeof row.policy_snapshot_id !== "string" ||
    typeof row.created_by !== "string" ||
    typeof row.status !== "string" ||
    typeof row.data !== "string" ||
    typeof row.projection_bindings !== "string" ||
    typeof row.created_at !== "string" ||
    typeof row.updated_at !== "string"
  ) {
    return null;
  }
  try {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    const projectionBindings = JSON.parse(row.projection_bindings) as string[];
    if (!Array.isArray(projectionBindings)) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      workspaceId: row.workspace_id,
      templateId: row.template_id,
      templateVersion: Number(row.template_version ?? 1),
      policySnapshotId: row.policy_snapshot_id,
      createdBy: row.created_by,
      status: row.status as TemplateInstanceRecord["status"],
      data,
      projectionBindings,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

async function getInstance(
  db: D1Database,
  tenantId: string,
  instanceId: string
): Promise<TemplateInstanceRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, tenant_id, workspace_id, template_id, template_version, policy_snapshot_id,
              created_by, status, data, projection_bindings, created_at, updated_at
         FROM template_instances
        WHERE id = ? AND tenant_id = ?`
    )
    .bind(instanceId, tenantId)
    .first<Record<string, unknown>>();
  return row ? rowToRecord(row) : null;
}

export { resolveTemplateActionCapability } from "@spineworkspace/workbench-config";

export async function routeTemplateInstanceRequest(
  request: Request,
  env: TemplateInstanceEnv,
  actor: TemplateInstanceActor
): Promise<Response | null> {
  const url = new URL(request.url);
  const basePath = "/api/v1/workbench/template-instances";

  if (!url.pathname.startsWith(basePath)) return null;
  if (!env.DB) return json({ error: "template_registry_unavailable" }, 503);

  const executeMatch = url.pathname.match(
    /^\/api\/v1\/workbench\/template-instances\/([^/]+)\/actions\/([^/]+)\/execute$/
  );
  if (executeMatch) {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const instanceId = decodeURIComponent(executeMatch[1]);
    const actionId = decodeURIComponent(executeMatch[2]);
    const parsed = ExecuteBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
    }

    const instance = await getInstance(env.DB, actor.tenantId, instanceId);
    if (!instance) return json({ error: "instance_not_found" }, 404);
    if (instance.workspaceId !== actor.workspaceId) {
      return json({ error: "forbidden" }, 403);
    }

    const capabilityPath = `/api/v1/workbench/capabilities/${encodeURIComponent(parsed.data.capabilityId)}/invoke`;
    const capabilityRequest = new Request(new URL(capabilityPath, url.origin), {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify({
        input: {
          ...(parsed.data.input ?? {}),
          templateInstanceId: instance.id,
          templateId: instance.templateId,
          actionId,
          instanceData: instance.data,
        },
      }),
    });

    const capabilityResponse = await routeWorkbenchCapabilityRequest(capabilityRequest, env, {
      tenantId: actor.tenantId,
      userId: actor.userId,
      role: actor.role,
    });
    if (!capabilityResponse) {
      return json({ error: "capability_dispatch_unavailable" }, 503);
    }

    const capabilityBody = await capabilityResponse.json().catch(() => ({}));
    return json(
      {
        success: capabilityResponse.ok,
        actionId,
        capabilityId: parsed.data.capabilityId,
        templateInstanceId: instance.id,
        governance: capabilityBody,
      },
      capabilityResponse.status
    );
  }

  const instanceMatch = url.pathname.match(/^\/api\/v1\/workbench\/template-instances\/([^/]+)$/);
  if (instanceMatch) {
    const instanceId = decodeURIComponent(instanceMatch[1]);
    if (request.method === "GET") {
      const instance = await getInstance(env.DB, actor.tenantId, instanceId);
      if (!instance) return json({ error: "instance_not_found" }, 404);
      if (instance.workspaceId !== actor.workspaceId) return json({ error: "forbidden" }, 403);
      return json({ instance });
    }
    if (request.method === "PATCH") {
      const parsed = UpdateBody.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        return json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
      }
      const existing = await getInstance(env.DB, actor.tenantId, instanceId);
      if (!existing) return json({ error: "instance_not_found" }, 404);
      if (existing.workspaceId !== actor.workspaceId) return json({ error: "forbidden" }, 403);

      const nextData = parsed.data.data ? { ...existing.data, ...parsed.data.data } : existing.data;
      const nextBindings = parsed.data.projectionBindings ?? existing.projectionBindings;
      const updatedAt = new Date().toISOString();

      await env.DB.prepare(
        `UPDATE template_instances
            SET data = ?, projection_bindings = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?`
      )
        .bind(JSON.stringify(nextData), JSON.stringify(nextBindings), updatedAt, instanceId, actor.tenantId)
        .run();

      const instance = await getInstance(env.DB, actor.tenantId, instanceId);
      return json({ instance });
    }
    if (request.method === "POST" && url.searchParams.get("transition") === "activate") {
      const existing = await getInstance(env.DB, actor.tenantId, instanceId);
      if (!existing) return json({ error: "instance_not_found" }, 404);
      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE template_instances SET status = 'active', updated_at = ? WHERE id = ? AND tenant_id = ?`
      )
        .bind(updatedAt, instanceId, actor.tenantId)
        .run();
      const instance = await getInstance(env.DB, actor.tenantId, instanceId);
      return json({ instance });
    }
    if (request.method === "POST" && url.searchParams.get("transition") === "archive") {
      const existing = await getInstance(env.DB, actor.tenantId, instanceId);
      if (!existing) return json({ error: "instance_not_found" }, 404);
      const updatedAt = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE template_instances SET status = 'archived', updated_at = ? WHERE id = ? AND tenant_id = ?`
      )
        .bind(updatedAt, instanceId, actor.tenantId)
        .run();
      const instance = await getInstance(env.DB, actor.tenantId, instanceId);
      return json({ instance });
    }
    return json({ error: "method_not_allowed" }, 405);
  }

  if (url.pathname === basePath) {
    if (request.method === "GET") {
      const templateId = url.searchParams.get("templateId");
      const status = url.searchParams.get("status");
      const query = templateId
        ? `SELECT id, tenant_id, workspace_id, template_id, template_version, policy_snapshot_id,
                  created_by, status, data, projection_bindings, created_at, updated_at
             FROM template_instances
            WHERE tenant_id = ? AND workspace_id = ? AND template_id = ?
              ${status ? "AND status = ?" : ""}
            ORDER BY updated_at DESC`
        : `SELECT id, tenant_id, workspace_id, template_id, template_version, policy_snapshot_id,
                  created_by, status, data, projection_bindings, created_at, updated_at
             FROM template_instances
            WHERE tenant_id = ? AND workspace_id = ?
              ${status ? "AND status = ?" : ""}
            ORDER BY updated_at DESC`;
      const statement = env.DB.prepare(query);
      const bindings = status
        ? templateId
          ? [actor.tenantId, actor.workspaceId, templateId, status]
          : [actor.tenantId, actor.workspaceId, status]
        : templateId
          ? [actor.tenantId, actor.workspaceId, templateId]
          : [actor.tenantId, actor.workspaceId];
      const result = await statement.bind(...bindings).all<Record<string, unknown>>();
      const instances = (result.results ?? [])
        .map((row) => rowToRecord(row))
        .filter((row): row is TemplateInstanceRecord => row !== null);
      return json({ instances });
    }

    if (request.method === "POST") {
      const parsed = CreateBody.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        return json({ error: "invalid_request", details: parsed.error.flatten() }, 400);
      }

      const id = `ti_${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const record: TemplateInstanceRecord = {
        id,
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        templateId: parsed.data.templateId,
        templateVersion: parsed.data.templateVersion ?? 1,
        policySnapshotId: actor.policySnapshotId,
        createdBy: actor.userId,
        status: "draft",
        data: parsed.data.initialData ?? {},
        projectionBindings: parsed.data.projectionBindings ?? [],
        createdAt: now,
        updatedAt: now,
      };

      await env.DB.prepare(
        `INSERT INTO template_instances
           (id, tenant_id, workspace_id, template_id, template_version, policy_snapshot_id,
            created_by, status, data, projection_bindings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          record.id,
          record.tenantId,
          record.workspaceId,
          record.templateId,
          record.templateVersion,
          record.policySnapshotId,
          record.createdBy,
          record.status,
          JSON.stringify(record.data),
          JSON.stringify(record.projectionBindings),
          record.createdAt,
          record.updatedAt
        )
        .run();

      return json({ instance: record }, 201);
    }

    return json({ error: "method_not_allowed" }, 405);
  }

  return null;
}
