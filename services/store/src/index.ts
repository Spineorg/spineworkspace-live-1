/**
 * Store Service (D1 + R2 Implementation)
 *
 * Handles file uploads, R2 storage, processing pipeline, and version management.
 * Part of the "Ingestion" Layer of SpineWorkspace.
 *
 * v3.7 (DECISION 22): Cloudflare-only product plane. File metadata lives in D1
 * (`files` table); blobs live in R2. Legacy external REST store removed.
 */

import { Hono } from "hono";
import { z } from "zod";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import {
  STORE_ASSERTION_HEADER,
  verifyBearerToken,
  verifyStoreAssertion,
} from "./token-authority";

type Bindings = {
  DB: D1Database;
  // Cloudflare D1 is now the sole source of truth for file metadata.
  R2_BUCKET: R2Bucket;
  KNOWLEDGE: Fetcher; // Service Binding → spineworkspace-knowledge
  KNOWLEDGE_SERVICE_URL?: string; // Fallback (deprecated)
  ENVIRONMENT: string;
  SERVICE_SECRET?: string;
  OAUTH_HS256_SECRET?: string;
  OAUTH_ISSUER?: string;
  OAUTH_RESOURCE?: string;
  DESCOPE_PROJECT_ID?: string;
  DESCOPE_AUDIENCE?: string;
};

type Variables = {
  requestId: string;
  tenantId: string;
};

// ============================================================================
// File metadata row (D1 `files` table)
// ============================================================================

interface FileRow {
  id: string;
  tenant_id: string;
  name: string;
  content_type: string | null;
  size_bytes: number | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: string | null; // JSON string
  status: string;
  created_at: string;
  updated_at: string;
}

/** Parse the stored metadata JSON string back into an object for API responses. */
function hydrateFile(row: FileRow): Record<string, unknown> {
  return {
    ...row,
    metadata: row.metadata ? safeParse(row.metadata) : {},
  };
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("*", cors());
app.use("*", secureHeaders());

// Middleware for Request ID and Tenant ID.
// Header is not a grant. Bearer claims are read only after signature
// verification. Machine callers present a short-lived store assertion.
app.use("*", async (c, next) => {
  const requestId = c.req.header("x-request-id") || crypto.randomUUID();
  const correlationId = c.req.header("x-correlation-id") || requestId;
  c.set("requestId", requestId);
  c.res.headers.set("x-correlation-id", correlationId);

  const path = new URL(c.req.url).pathname;
  if (path === "/" && c.req.method === "GET") {
    await next();
    return;
  }

  const authorization = c.req.header("authorization");
  const headerTenantId = c.req.header("x-tenant-id")?.trim() || "";
  const headerPrincipalId = c.req.header("x-user-id")?.trim() || "";
  const presentedSecret = c.req.header("x-service-secret");
  const expectedSecret = c.env.SERVICE_SECRET;

  if (authorization?.startsWith("Bearer ")) {
    const verified = await verifyBearerToken(
      authorization.slice("Bearer ".length).trim(),
      c.env,
      headerTenantId
    );
    if (!verified.ok) {
      return c.json({ error: verified.error, code: verified.code }, verified.status);
    }
    if (headerPrincipalId && headerPrincipalId !== verified.principalId) {
      return c.json({ error: "Principal mismatch", code: "PRINCIPAL_MISMATCH" }, 403);
    }
    c.set("tenantId", verified.tenantId);
    await next();
    return;
  }

  const serviceOk = Boolean(expectedSecret && presentedSecret && presentedSecret === expectedSecret);
  if (!serviceOk) {
    return c.json({ error: "Unauthorized", code: "UNAUTHENTICATED" }, 401);
  }
  const assertion = c.req.header(STORE_ASSERTION_HEADER)?.trim() || "";
  if (!assertion) {
    return c.json({ error: "Unauthorized", code: "STORE_ASSERTION_REQUIRED" }, 401);
  }
  const verified = await verifyStoreAssertion(assertion, c.env, headerTenantId);
  if (!verified.ok) {
    return c.json({ error: verified.error, code: verified.code }, verified.status);
  }
  c.set("tenantId", verified.tenantId);
  await next();
});

// ============================================================================
// Schemas
// ============================================================================

const UploadMetadataSchema = z.object({
  entity_type: z.string().optional(),
  entity_id: z.string().optional(),
  doc_type: z
    .enum(["contract", "runbook", "icp", "meeting_notes", "qbr", "technical_manual", "other"])
    .default("other"),
  tags: z.array(z.string()).optional(),
});

const CreateFileSchema = z.object({
  name: z.string().min(1),
  content_type: z.string().optional(),
  size: z.number().int().positive().optional(),
  metadata: UploadMetadataSchema.optional(),
});

// ============================================================================
// Endpoints
// ============================================================================

app.get("/", (c) =>
  c.json({ service: "Store Service", status: "operational", database: "D1", storage: "R2" })
);

/**
 * Initiate file upload — records metadata in D1, returns an upload URL.
 */
app.post("/store/files", async (c) => {
  const tenantId = c.get("tenantId");
  if (!tenantId) return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);

  const body = await c.req.json();
  const parsed = CreateFileSchema.safeParse(body);
  if (!parsed.success)
    return c.json({ error: "Invalid parameters", details: parsed.error.format() }, 400);

  const { name, content_type, size, metadata } = parsed.data;
  const fileId = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await c.env.DB.prepare(
      `INSERT INTO files
         (id, tenant_id, name, content_type, size_bytes, entity_type, entity_id, metadata, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        fileId,
        tenantId,
        name,
        content_type || "application/octet-stream",
        size || 0,
        metadata?.entity_type || null,
        metadata?.entity_id || null,
        JSON.stringify(metadata || {}),
        "pending_upload",
        now,
        now
      )
      .run();

    return c.json({
      success: true,
      data: {
        file_id: fileId,
        upload_url: `/store/files/${fileId}/upload`,
      },
    });
  } catch (err: any) {
    return c.json({ error: "Database error", message: err.message }, 500);
  }
});

/**
 * Upload file content to R2 (D1 holds metadata).
 */
app.put("/store/files/:id/upload", async (c) => {
  const tenantId = c.get("tenantId");
  const fileId = c.req.param("id");
  const content = await c.req.arrayBuffer();

  if (!tenantId) return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);

  try {
    // 1. Check the file record exists (D1)
    const file = await c.env.DB.prepare(
      `SELECT name, content_type FROM files WHERE id = ? AND tenant_id = ? LIMIT 1`
    )
      .bind(fileId, tenantId)
      .first<{ name: string; content_type: string | null }>();

    if (!file) return c.json({ error: "File not found" }, 404);

    // 2. Upload to R2
    const r2Key = `${tenantId}/${fileId}/${file.name}`;
    await c.env.R2_BUCKET.put(r2Key, content, {
      httpMetadata: { contentType: file.content_type || "application/octet-stream" },
    });

    // 3. Update status to ready (D1)
    await c.env.DB.prepare(
      `UPDATE files SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`
    )
      .bind("ready", new Date().toISOString(), fileId, tenantId)
      .run();

    // 4. Trigger Knowledge Ingestion (async)
    c.executionCtx.waitUntil(triggerKnowledgeIngest(c.env, tenantId, fileId, file.name, content));

    return c.json({ success: true, file_id: fileId, status: "ready" });
  } catch (err: any) {
    return c.json({ error: "Upload failed", message: err.message }, 500);
  }
});

/**
 * Get file details (D1).
 */
app.get("/store/files/:id", async (c) => {
  const tenantId = c.get("tenantId");
  const fileId = c.req.param("id");
  if (!tenantId) return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);

  const file = await c.env.DB.prepare(`SELECT * FROM files WHERE id = ? AND tenant_id = ? LIMIT 1`)
    .bind(fileId, tenantId)
    .first<FileRow>();

  if (!file) return c.json({ error: "File not found" }, 404);
  return c.json({ success: true, data: hydrateFile(file) });
});

/**
 * List files (D1).
 */
app.get("/store/files", async (c) => {
  const tenantId = c.get("tenantId");
  if (!tenantId) return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM files WHERE tenant_id = ? ORDER BY created_at DESC`
  )
    .bind(tenantId)
    .all<FileRow>();

  return c.json({ success: true, data: (results || []).map(hydrateFile) });
});

/**
 * Gateway-facing upload route: POST /v1/store/upload
 * Handles multipart file upload in a single request (D1 metadata + R2 blob).
 */
app.post("/v1/store/upload", async (c) => {
  const tenantId = c.get("tenantId");
  if (!tenantId) return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);

  try {
    const formData = await c.req.formData();
    const file = formData.get("file") as File | null;
    const metadataStr = formData.get("metadata") as string | null;

    if (!file) return c.json({ error: "No file provided" }, 400);

    const metadata = metadataStr ? JSON.parse(metadataStr) : {};
    const fileId = crypto.randomUUID();
    const now = new Date().toISOString();

    // 1. Record metadata in D1
    await c.env.DB.prepare(
      `INSERT INTO files
         (id, tenant_id, name, content_type, size_bytes, entity_type, entity_id, metadata, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        fileId,
        tenantId,
        file.name,
        file.type || "application/octet-stream",
        file.size,
        metadata.entity_type || null,
        metadata.entity_id || null,
        JSON.stringify(metadata),
        "ready",
        now,
        now
      )
      .run();

    // 2. Upload to R2
    const r2Key = `${tenantId}/${fileId}/${file.name}`;
    const content = await file.arrayBuffer();
    await c.env.R2_BUCKET.put(r2Key, content, {
      httpMetadata: { contentType: file.type || "application/octet-stream" },
    });

    // 3. Trigger async Knowledge ingest
    c.executionCtx.waitUntil(triggerKnowledgeIngest(c.env, tenantId, fileId, file.name, content));

    return c.json({
      success: true,
      data: { file_id: fileId, name: file.name, size: file.size, status: "ready" },
    });
  } catch (err: any) {
    return c.json({ error: "Upload failed", message: err.message }, 500);
  }
});

/**
 * Trigger Knowledge service for document ingestion (via Service Binding or HTTP fallback)
 */
async function triggerKnowledgeIngest(
  env: Bindings,
  tenantId: string,
  fileId: string,
  fileName: string,
  content: ArrayBuffer
) {
  const payload = JSON.stringify({
    tenant_id: tenantId,
    file_id: fileId,
    source_name: fileName,
    content: new TextDecoder().decode(content).substring(0, 10000),
  });

  try {
    if (env.KNOWLEDGE) {
      // Zero-latency Service Binding
      await env.KNOWLEDGE.fetch(
        new Request("https://internal/knowledge/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
          body: payload,
        })
      );
    } else if (env.KNOWLEDGE_SERVICE_URL) {
      // HTTP fallback (deprecated)
      await fetch(`${env.KNOWLEDGE_SERVICE_URL}/knowledge/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
        body: payload,
      });
    }
  } catch (err) {
    console.error("Knowledge ingest trigger failed (non-blocking)", err);
  }
}

export default app;
