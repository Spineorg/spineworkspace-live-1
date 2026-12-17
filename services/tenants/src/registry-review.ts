import { Hono } from "hono";
import {
  registryReviewCommandSchema,
  registryReviewProofSchema,
  parseRegistryReviewRead,
  registryDigest,
  type RegistryReview,
  type RegistryScope,
} from "@spineworkspace/contracts";
import type { Env } from "./context";
import { authorizeControlRequest } from "./control-console";
import { readBoundedTenantBody } from "./tenant-route-authority";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
type Row = {
  id: string;
  actor_id: string;
  request_key: string;
  request_hash: string;
  snapshot_hash: string;
  verdict: RegistryReview["verdict"];
  reason: string;
  evidence: string;
  created_at: string;
};
const columns =
  "id,actor_id,request_key,request_hash,snapshot_hash,verdict,reason,evidence,created_at";
function record(row: Row): RegistryReview {
  return {
    id: row.id,
    requestKey: row.request_key,
    snapshotHash: row.snapshot_hash,
    verdict: row.verdict,
    reason: row.reason,
    actorId: row.actor_id,
    createdAt: row.created_at,
    evidence: registryReviewProofSchema.parse(JSON.parse(row.evidence)),
  };
}
async function find(env: Env, scope: RegistryScope, requestKey: string): Promise<Row | null> {
  return env.DB.prepare(
    `SELECT ${columns} FROM platform_registry_reviews
    WHERE actor_id=? AND operator_tenant_id=? AND workspace_id=? AND request_key=?`
  )
    .bind(scope.principalId, scope.tenantId, scope.workspaceId, requestKey)
    .first<Row>();
}
export const registryReviews = new Hono<{ Bindings: Env }>();
registryReviews.all("/*", async (c) => {
  const request = c.req.raw,
    url = new URL(request.url);
  const match = /^\/internal\/registry-reviews(?:\/([a-f0-9-]{36}))?\/?$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET" && !(request.method === "POST" && !match[1]))
    return reply({ error: "method_not_allowed" }, 405);
  try {
    const raw = await readBoundedTenantBody(request.clone());
    if (raw === null) return reply({ error: "request_too_large" }, 413);
    const auth = await authorizeControlRequest(request, c.env, raw);
    if (auth instanceof Response) return auth;
    const { scope, grant } = auth;
    if (request.method === "GET") {
      let rows: Row[];
      if (match[1]) {
        const row = await find(c.env, scope, match[1]);
        if (!row) return reply({ error: "registry_review_missing" }, 404);
        rows = [row];
      } else {
        const result = await c.env.DB.prepare(
          `SELECT ${columns} FROM platform_registry_reviews
          WHERE operator_tenant_id=? AND workspace_id=? ORDER BY created_at DESC,id DESC LIMIT 101`
        )
          .bind(scope.tenantId, scope.workspaceId)
          .all<Row>();
        if (result.success !== true || !Array.isArray(result.results))
          throw new Error("read unavailable");
        rows = result.results;
      }
      const current = await authorizeControlRequest(request, c.env, raw);
      if (current instanceof Response) return current;
      const data = parseRegistryReviewRead(
        {
          version: "registry-reviews.v1",
          scope,
          authority: {
            role: current.grant.role,
            grantedAt: current.grant.granted_at,
            grantedBy: current.grant.granted_by,
            expiresAt: current.grant.expires_at,
          },
          records: rows.slice(0, 100).map(record),
          truncated: rows.length > 100,
        },
        scope
      );
      return data ? reply(data) : reply({ error: "registry_review_invalid" }, 503);
    }
    if (grant.role !== "operator") return reply({ error: "platform_operator_write_required" }, 403);
    const value: unknown = JSON.parse(raw);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).some((k) => !["command", "evidence"].includes(k))
    )
      return reply({ error: "invalid_registry_review" }, 400);
    const input = value as { command?: unknown; evidence?: unknown };
    const parsed = registryReviewCommandSchema.safeParse(input.command),
      proof = registryReviewProofSchema.safeParse(input.evidence);
    if (!parsed.success || !proof.success || parsed.data.snapshotHash !== proof.data.snapshotHash)
      return reply({ error: "invalid_registry_review" }, 400);
    const command = parsed.data,
      evidence = proof.data;
    // Evidence arrives only inside Gateway's verified method/path/body assertion.
    // A browser hash or caller identity header alone can never create a review.
    const requestHash = await registryDigest(command);
    const previous = await find(c.env, scope, command.requestKey);
    if (previous) {
      const current = await authorizeControlRequest(request, c.env, raw);
      if (current instanceof Response) return current;
      if (current.grant.role !== "operator")
        return reply({ error: "platform_operator_write_required" }, 403);
      return previous.request_hash === requestHash
        ? reply({ accepted: true, reviewId: previous.id, requestKey: previous.request_key })
        : reply({ error: "registry_review_conflict" }, 409);
    }
    if (Math.abs(Date.now() - Date.parse(evidence.observedAt)) > 60_000)
      return reply({ error: "registry_evidence_expired" }, 409);
    const result = await c.env.DB.prepare(
      `INSERT INTO platform_registry_reviews
      (id,actor_id,operator_tenant_id,workspace_id,request_key,request_hash,snapshot_hash,verdict,reason,evidence,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(actor_id,operator_tenant_id,workspace_id,request_key) DO NOTHING`
    )
      .bind(
        `pcr_${crypto.randomUUID()}`,
        scope.principalId,
        scope.tenantId,
        scope.workspaceId,
        command.requestKey,
        requestHash,
        command.snapshotHash,
        command.verdict,
        command.reason,
        JSON.stringify(evidence),
        new Date().toISOString()
      )
      .run();
    if (result.success !== true) throw new Error("write unavailable");
    const saved = await find(c.env, scope, command.requestKey);
    if (!saved || saved.request_hash !== requestHash)
      return reply({ error: "registry_review_conflict" }, 409);
    const current = await authorizeControlRequest(request, c.env, raw);
    if (current instanceof Response) return current;
    return reply({ accepted: true, reviewId: saved.id, requestKey: saved.request_key });
  } catch (error) {
    if (error instanceof SyntaxError) return reply({ error: "invalid_registry_review" }, 400);
    if (error instanceof Error && error.message.includes("operator_revoked"))
      return reply({ error: "platform_operator_required" }, 403);
    return reply({ error: "registry_reviews_unavailable" }, 503);
  }
});
