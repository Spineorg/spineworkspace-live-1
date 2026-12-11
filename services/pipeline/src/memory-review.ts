/** Shared reviewed-memory operations. Identity must be established by the caller. */
export interface MemoryReviewEnv { CACHE_DB?: D1Database; }

const REVIEW_METHODS: Readonly<Record<string, string>> = {
  "/v1/memory/promotion/pending": "GET",
  "/v1/memory/promotion/approved": "GET",
  "/v1/memory/promotion/decision": "POST",
};

export function isMemoryReviewPath(path: string): boolean {
  return Object.prototype.hasOwnProperty.call(REVIEW_METHODS, path);
}

function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, init);
}

/** SHA-256 hex digest of org_memory.content — binds review to exact bytes (G37). */
async function hashOrgMemoryContent(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Only the three review operations are reachable from the private entrypoint. */
export async function handleMemoryReview(request: Request, env: MemoryReviewEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!isMemoryReviewPath(url.pathname) || REVIEW_METHODS[url.pathname] !== request.method)
    return json({ error: "memory_review_route_not_found" }, { status: 404 });
  if (!request.headers.get("x-tenant-id")?.trim())
    return json({ error: "tenant_context_required" }, { status: 401 });
  // ── MEMORY PROMOTION REVIEW (G-41) ──
  // First-class governed review surface for staged organizational-memory
  // candidates: the "memory publication is a separate governance decision"
  // rule gets its own endpoint instead of riding the generic write boundary.
  // Tenant boundary: x-tenant-id is enforced by the guard above and the row's
  // tenant_id must match — a cross-tenant id returns 404, not 403.
  if (url.pathname === "/v1/memory/promotion/pending" && request.method === "GET") {
    const tenantId = request.headers.get("x-tenant-id") || "";
    if (!env.CACHE_DB) {
      return json({ error: "D1 binding (CACHE_DB) unavailable" }, { status: 503 });
    }
    const rows = await env.CACHE_DB.prepare(
      `SELECT id, topic, category, content, confidence, lineage_ref, metadata, created_at, updated_at,
              requested_by, requested_at, request_source, request_reason
         FROM org_memory
        WHERE tenant_id = ? AND governance_state = 'staging'
        ORDER BY created_at DESC LIMIT 200`
    )
      .bind(tenantId)
      .all();
    const pending = rows.results || [];
    const withHashes = await Promise.all(
      pending.map(async (row: Record<string, unknown>) => ({
        ...row,
        content_hash: await hashOrgMemoryContent(String(row.content ?? "")),
      }))
    );
    return json({
      success: true,
      data: withHashes,
      count: withHashes.length,
    });
  }

  if (url.pathname === "/v1/memory/promotion/approved" && request.method === "GET") {
    const tenantId = request.headers.get("x-tenant-id") || "";
    if (!env.CACHE_DB) {
      return json({ error: "D1 binding (CACHE_DB) unavailable" }, { status: 503 });
    }
    const entityId = url.searchParams.get("entity_id");
    const limitRaw = Number(url.searchParams.get("limit") || "100");
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 100;
    const rows = entityId
      ? await env.CACHE_DB.prepare(
          `SELECT id, topic, category, content, confidence, lineage_ref, metadata,
                  approved_by, approved_at, updated_at
             FROM org_memory
            WHERE tenant_id = ? AND governance_state = 'approved'
              AND (lineage_ref = ? OR EXISTS (
                SELECT 1 FROM json_each(CASE WHEN json_valid(related_entity_ids) THEN related_entity_ids ELSE '[]' END)
                WHERE value = ?
              ))
            ORDER BY COALESCE(approved_at, updated_at) DESC
            LIMIT ?`
        )
          .bind(tenantId, entityId, entityId, limit)
          .all()
      : await env.CACHE_DB.prepare(
          `SELECT id, topic, category, content, confidence, lineage_ref, metadata,
                  approved_by, approved_at, updated_at
             FROM org_memory
            WHERE tenant_id = ? AND governance_state = 'approved'
            ORDER BY COALESCE(approved_at, updated_at) DESC
            LIMIT ?`
        )
          .bind(tenantId, limit)
          .all();
    const approved = rows.results || [];
    return json({
      success: true,
      data: approved,
      count: approved.length,
    });
  }

  if (url.pathname === "/v1/memory/promotion/decision" && request.method === "POST") {
    const tenantId = request.headers.get("x-tenant-id") || "";
    if (!env.CACHE_DB) {
      return json({ error: "D1 binding (CACHE_DB) unavailable" }, { status: 503 });
    }
    try {
      const body = (await request.json()) as {
        memory_id?: string;
        decision?: string;
        reviewer_id?: string;
        reason?: string;
        content_hash?: string;
      };
      if (!body.memory_id || !body.decision || !body.reviewer_id) {
        return json(
          { error: "memory_id, decision and reviewer_id are required" },
          { status: 400 }
        );
      }
      const decision = body.decision.toLowerCase();
      if (decision !== "approve" && decision !== "reject") {
        return json({ error: "decision must be 'approve' or 'reject'" }, { status: 400 });
      }

      const row = await env.CACHE_DB.prepare(
        `SELECT id, tenant_id, governance_state, lineage_ref, category, requested_by, content FROM org_memory WHERE id = ? LIMIT 1`
      )
        .bind(body.memory_id)
        .first<{
          id: string;
          tenant_id: string;
          governance_state: string | null;
          lineage_ref: string | null;
          category: string | null;
          requested_by: string | null;
          content: string;
        }>();
      // Cross-tenant ids are indistinguishable from missing ones.
      if (!row || row.tenant_id !== tenantId) {
        return json(
          { error: "memory candidate not found", memory_id: body.memory_id },
          { status: 404 }
        );
      }
      if (row.governance_state !== "staging") {
        return json(
          {
            error: "candidate is not awaiting review",
            memory_id: row.id,
            governance_state: row.governance_state,
          },
          { status: 409 }
        );
      }

      // G-41 separation of duties — enforced server-side, not by UI
      // convention: a reviewer may never decide a candidate they
      // themselves requested. Tenant policy may additionally require
      // provenance on every candidate
      // (governance_defaults.memory_review.require_requester_provenance).
      if (row.requested_by && row.requested_by === body.reviewer_id) {
        return json(
          {
            error: "separation_of_duties_violation",
            message:
              "Reviewer cannot decide a promotion they requested. Another authorized reviewer is required.",
            memory_id: row.id,
            requested_by: row.requested_by,
          },
          { status: 403 }
        );
      }
      const tenantPolicy = await env.CACHE_DB.prepare(
        `SELECT governance_defaults FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`
      )
        .bind(tenantId)
        .first<{ governance_defaults: string | null }>()
        .catch(() => null);
      const policy = (() => {
        try {
          return tenantPolicy?.governance_defaults
            ? (JSON.parse(tenantPolicy.governance_defaults) as Record<string, any>)
            : {};
        } catch {
          return {} as Record<string, any>;
        }
      })();
      if (policy?.memory_review?.require_requester_provenance === true && !row.requested_by) {
        return json(
          {
            error: "requester_provenance_required",
            message:
              "Tenant policy requires requester provenance on staged candidates; this candidate has none.",
            memory_id: row.id,
          },
          { status: 409 }
        );
      }
      const currentContentHash = await hashOrgMemoryContent(row.content ?? "");
      if (body.content_hash && body.content_hash !== currentContentHash) {
        return json(
          {
            error: "content_version_mismatch",
            message:
              "Reviewed content hash does not match current candidate content. Refresh and re-review.",
            memory_id: row.id,
            expected_hash: currentContentHash,
          },
          { status: 409 }
        );
      }

      const now = new Date().toISOString();
      const newState = decision === "approve" ? "approved" : "rejected";
      if (decision === "approve") {
        await env.CACHE_DB.prepare(
          `UPDATE org_memory
             SET governance_state = 'approved', approved_by = ?, approved_at = ?, updated_at = ?,
                 approved_content_hash = ?
           WHERE id = ? AND content = ?`
        )
          .bind(body.reviewer_id, now, now, currentContentHash, row.id, row.content)
          .run();
      } else {
        await env.CACHE_DB.prepare(
          `UPDATE org_memory
             SET governance_state = 'rejected', updated_at = ?
           WHERE id = ?`
        )
          .bind(now, row.id)
          .run();
      }

      await env.CACHE_DB.prepare(
        `INSERT INTO memory_promotion_audit
           (id, tenant_id, entity_id, signals, score, category, promoted, governance_state, rationale, decided_by, created_at)
         VALUES (?, ?, ?, '[]', 0, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          tenantId,
          row.lineage_ref || row.id,
          row.category,
          decision === "approve" ? 1 : 0,
          newState,
          `manual review: ${decision}${body.reason ? ` — ${body.reason}` : ""}`,
          body.reviewer_id,
          now
        )
        .run();

      return json({
        success: true,
        memory_id: row.id,
        governance_state: newState,
        reviewed_by: body.reviewer_id,
        reviewed_at: now,
        approved_content_hash: decision === "approve" ? currentContentHash : undefined,
      });
    } catch (err: any) {
      return json({ error: err.message }, { status: 500 });
    }
  }

  return json({ error: "memory_review_route_not_found" }, { status: 404 });
}
