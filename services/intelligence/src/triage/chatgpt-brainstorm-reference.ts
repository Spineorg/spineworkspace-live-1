import { z } from "zod";

const CredentialKey =
  /(^|_)(access_?token|refresh_?token|api_?key|client_?secret|password|authorization|cookie)s?$/i;

const AuthorizedReferenceSchema = z
  .object({
    tenant_id: z.string().uuid(),
    principal_id: z.string().min(1).max(240),
    consent: z.literal("explicit-reference-handoff"),
    host: z.literal("chatgpt"),
    reference_id: z.string().min(1).max(240),
    reference_url: z.string().url().max(1000),
    title: z.string().min(1).max(240),
    authorized_excerpt: z.string().min(1).max(4000),
    observed_at: z.string().datetime(),
    work_context_id: z.string().uuid(),
  })
  .strict();

export type AuthorizedChatGptReference = z.infer<typeof AuthorizedReferenceSchema>;

export interface BrainstormTriageResult {
  disposition: "novel_candidate" | "duplicate";
  candidate_id: string;
  content_hash: string;
  citation: { reference_id: string; reference_url: string; observed_at: string };
  promotion_status: "pending_governance";
  reasoning_route?: { route_id: string; boundary: string; policy: string };
}

export interface TriageReasoningRouter {
  route(request: {
    tenant_id: string;
    principal_id: string;
    purpose: "brainstorming-triage";
    policy: "tenant-purpose-policy.v1";
    input_hash: string;
  }): Promise<{ route_id: string; boundary: string; policy: string }>;
}

function assertNoCredentialMaterial(value: unknown): void {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    if (CredentialKey.test(key)) throw new Error(`Forbidden credential material: ${key}`);
    assertNoCredentialMaterial(nested);
  }
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value.trim().replace(/\s+/g, " ").toLowerCase());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Deterministic Flow C gate owned by Triage.
 *
 * It accepts one explicitly authorized ChatGPT reference, compares its bounded
 * excerpt with this tenant's existing candidate context, and stores only novel
 * candidate material. It never calls Loader/Normalizer and never promotes or
 * writes canonical Spine truth.
 */
export async function triageAuthorizedChatGptReference(
  db: D1Database,
  actor: { tenant_id: string; principal_id: string },
  rawReference: unknown,
  reasoningRouter?: TriageReasoningRouter
): Promise<BrainstormTriageResult> {
  assertNoCredentialMaterial(rawReference);
  const reference = AuthorizedReferenceSchema.parse(rawReference);
  if (reference.tenant_id !== actor.tenant_id) {
    throw new Error("Chat reference does not belong to the authenticated tenant");
  }
  if (reference.principal_id !== actor.principal_id) {
    throw new Error("Chat reference does not belong to the authenticated principal");
  }

  const contentHash = await sha256(reference.authorized_excerpt);
  const reasoningRoute = reasoningRouter
    ? await reasoningRouter.route({
        tenant_id: actor.tenant_id,
        principal_id: actor.principal_id,
        purpose: "brainstorming-triage",
        policy: "tenant-purpose-policy.v1",
        input_hash: contentHash,
      })
    : undefined;
  const existing = await db
    .prepare(
      `SELECT id FROM brainstorming_candidates
       WHERE tenant_id = ? AND content_hash = ? LIMIT 1`
    )
    .bind(actor.tenant_id, contentHash)
    .first<{ id: string }>();

  const citation = {
    reference_id: reference.reference_id,
    reference_url: reference.reference_url,
    observed_at: reference.observed_at,
  };
  if (existing) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO brainstorming_candidate_citations
         (candidate_id, tenant_id, reference_id, reference_url, observed_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(
        existing.id,
        actor.tenant_id,
        reference.reference_id,
        reference.reference_url,
        reference.observed_at
      )
      .run();
    return {
      disposition: "duplicate",
      candidate_id: existing.id,
      content_hash: contentHash,
      citation,
      promotion_status: "pending_governance",
      reasoning_route: reasoningRoute,
    };
  }

  const candidateId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO brainstorming_candidates
       (id, tenant_id, principal_id, title, novel_content, content_hash, source_host,
        source_reference_id, source_reference_url, observed_at, triage_status,
        promotion_status, work_context_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'chatgpt', ?, ?, ?, 'novel', 'pending_governance', ?, ?)`
    )
    .bind(
      candidateId,
      actor.tenant_id,
      actor.principal_id,
      reference.title,
      reference.authorized_excerpt,
      contentHash,
      reference.reference_id,
      reference.reference_url,
      reference.observed_at,
      reference.work_context_id,
      new Date().toISOString()
    )
    .run();
  await db
    .prepare(
      `INSERT INTO brainstorming_candidate_citations
       (candidate_id, tenant_id, reference_id, reference_url, observed_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(
      candidateId,
      actor.tenant_id,
      reference.reference_id,
      reference.reference_url,
      reference.observed_at
    )
    .run();

  return {
    disposition: "novel_candidate",
    candidate_id: candidateId,
    content_hash: contentHash,
    citation,
    promotion_status: "pending_governance",
    reasoning_route: reasoningRoute,
  };
}
