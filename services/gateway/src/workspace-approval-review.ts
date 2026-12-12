import { contentHash, PERSONAL_HUBSPOT_UPDATE_TOOL } from "@spineworkspace/capability";
import { z } from "zod";

/** Scope must come from the Gateway's current product session and membership. */
export interface ApprovalReviewScope {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
  productSessionVerified: boolean;
}

export interface ApprovalReviewDeps {
  govern?: { fetch(request: Request): Promise<Response> };
  serviceSecret: string;
}

const text = z.string().min(1).max(1_000);
const planSchema = z.object({
  id: z.string().regex(/^xpl_[\w-]{1,150}$/),
  tenantId: text,
  workspaceId: text,
  actorId: text,
  workId: text.optional(),
  domainAuthority: z.object({ version: z.literal(1), source: z.literal("spine.work_records"), workId: text,
    domainId: text, revision: z.number().int().positive(), writeIntentId: text,
    target: z.object({ capabilityId: z.literal("crm.account.update"), canonicalId: text, entityVersion: z.number().int().positive(),
      domainId: text, provider: z.enum(["salesforce", "hubspot"]), providerRecordId: text,
      personalIntake:z.object({activationId:z.string().uuid(),grantId:z.string().uuid(),intentId:z.string().uuid(),
        intentVersion:z.number().int().positive(),portalId:z.string().regex(/^[1-9][0-9]{0,19}$/),cacheEntityId:text,
        eventId:z.string().regex(/^[a-f0-9]{64}$/),eventHash:z.string().regex(/^[a-f0-9]{64}$/),entityVersion:z.number().int().positive()}).strict().optional(),
      intakeEventId: z.string().regex(/^[a-f0-9]{64}$/), intakeEventHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  }).strict().optional(),
  planHash: z.string().regex(/^[a-f0-9]{64}$/),
  capabilityId: text,
  toolCapabilityId: text,
  riskClass: z.enum(["read", "low", "medium", "high", "critical"]),
  reversibility: z.enum(["reversible", "compensatable", "irreversible"]),
  createdAt: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  expectedEffects: z
    .array(
      z.object({
        operation: z.enum(["create", "update", "delete", "send", "transition", "read"]),
        targetType: text,
        targetId: text.optional(),
        description: z.string().min(1).max(2_000),
      })
    )
    .max(100),
});

function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

/** Read-only summary. It neither issues approval tokens nor dispatches execution. */
export async function handleWorkspaceApprovalReview(
  request: Request,
  scope: ApprovalReviewScope,
  deps: ApprovalReviewDeps
): Promise<Response> {
  if (!scope.productSessionVerified || !scope.actorId || !scope.tenantId || !scope.workspaceId) {
    return reply({ error: "product_session_required" }, 401);
  }
  if (!["owner", "admin"].includes(scope.membershipRole.toLowerCase())) {
    return reply({ error: "workspace_approval_read_forbidden" }, 403);
  }
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  const url = new URL(request.url);
  const planId = /^\/api\/v1\/govern\/approvals\/(xpl_[\w-]{1,150})$/.exec(url.pathname)?.[1];
  if (!planId || url.search) return reply({ error: "invalid_approval_review_request" }, 400);
  const expectedWorkspace = request.headers.get("x-expected-workspace-id");
  if (expectedWorkspace && expectedWorkspace !== scope.workspaceId) {
    return reply({ error: "workspace_scope_changed" }, 409);
  }
  if (!deps.govern || !deps.serviceSecret)
    return reply({ error: "approval_review_unavailable" }, 503);

  const loaded = await loadWorkspaceApprovalPlan(planId, scope, deps);
  if (loaded instanceof Response) return loaded;
  return reply(approvalReviewProjection(loaded.plan, scope));
}

export function approvalReviewProjection(plan: z.infer<typeof planSchema>, scope: ApprovalReviewScope) {
    return {
      mode: "review_only",
      scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
      review: {
        planId: plan.id,
        planHash: plan.planHash,
        capabilityId: plan.capabilityId,
        toolCapabilityId: plan.toolCapabilityId,
        risk: plan.riskClass,
        reversibility: plan.reversibility,
        createdAt: plan.createdAt,
        effects: plan.expectedEffects,
      },
    };
}

export async function loadWorkspaceApprovalPlan(planId: string, scope: ApprovalReviewScope, deps: ApprovalReviewDeps) {
  if (!deps.govern || !deps.serviceSecret) return reply({ error: "approval_review_unavailable" }, 503);
  try {
    const upstream = await deps.govern.fetch(
      new Request(`https://govern/v1/capability/plans/${planId}`, {
        headers: {
          "x-service-secret": deps.serviceSecret,
          "x-actor-id": scope.actorId,
          "x-actor-type": "human",
          "x-actor-roles": scope.membershipRole,
          "x-tenant-id": scope.tenantId,
          "x-workspace-id": scope.workspaceId,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      })
    );
    if (upstream.status === 404) return reply({ error: "approval_plan_not_found" }, 404);
    if (upstream.status === 403) return reply({ error: "workspace_approval_read_forbidden" }, 403);
    if (!upstream.ok) return reply({ error: "approval_review_unavailable" }, 503);
    const body: unknown = await upstream.json();
    if (
      !body ||
      typeof body !== "object" ||
      !("found" in body) ||
      body.found !== true ||
      !("plan" in body)
    ) {
      return reply({ error: "approval_review_unavailable" }, 503);
    }
    const parsed = planSchema.safeParse(body.plan);
    if (!parsed.success) return reply({ error: "approval_review_unavailable" }, 503);
    const plan = parsed.data;
    if (
      plan.id !== planId ||
      plan.tenantId !== scope.tenantId ||
      plan.workspaceId !== scope.workspaceId ||
      (plan.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL && plan.actorId !== scope.actorId)
    ) {
      return reply({ error: "approval_plan_not_found" }, 404);
    }
    // Verify the immutable owner's complete payload before projecting safe fields.
    const { id: _id, planHash, ...planContents } = body.plan as Record<string, unknown>;
    if ((await contentHash(planContents)) !== planHash)
      return reply({ error: "approval_review_unavailable" }, 503);
    return { plan, raw: body.plan as Record<string, unknown> };
  } catch {
    return reply({ error: "approval_review_unavailable" }, 503);
  }
}
