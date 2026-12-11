import { z } from "zod";

const text = z
  .string()
  .min(1)
  .max(240)
  .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const key = z.string().uuid();
const scope = z.object({ tenantId: text, workspaceId: text, principalId: text }).strict();
const instant = z.string().datetime({ offset: true });
const authority = z
  .object({
    role: z.enum(["operator", "observer"]),
    grantedAt: instant,
    grantedBy: text,
    expiresAt: instant.nullable(),
  })
  .strict();
const entry = z
  .object({
    id: text,
    kind: text,
    version: text.nullable(),
    state: text,
    capabilityId: text.nullable(),
    bindingId: text.nullable(),
    transport: text.nullable(),
  })
  .strict();
const check = z
  .object({ code: text, target: text, result: z.enum(["consistent", "attention"]), message: text })
  .strict();
const compiled = z
  .object({
    owner: z.literal("configuration-compiler"),
    authority: z.enum(["compiled", "legacy"]),
    environment: text,
    envConfigSha: hash,
    effectiveConfigSha: hash,
    compilerVersion: text,
    layers: z.array(text).max(100),
    definitions: z.array(entry).max(1000),
  })
  .strict();
const runtime = z
  .object({
    owner: z.literal("integration-management"),
    sourceHash: hash,
    semantics: z.array(entry).max(1000),
    tools: z.array(entry).max(1000),
    routes: z.array(entry).max(1000),
    bindings: z.array(entry).max(1000),
    assets: z.array(entry).max(1000),
  })
  .strict();
export const registrySnapshotSchema = z
  .object({
    version: z.literal("registry-snapshot.v1"),
    scope,
    compiled,
    runtime,
    checks: z.array(check).max(4000),
  })
  .strict();
export type RegistrySnapshot = z.infer<typeof registrySnapshotSchema>;
export type RegistryEntry = z.infer<typeof entry>;
export type RegistryScope = z.infer<typeof scope>;
export const registryReviewCommandSchema = z
  .object({
    requestKey: key,
    snapshotHash: hash,
    verdict: z.enum(["reviewed", "needs_attention"]),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((v) => Array.from(v).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)),
  })
  .strict();
export type RegistryReviewCommand = z.infer<typeof registryReviewCommandSchema>;
export const registryReviewProofSchema = z
  .object({
    snapshotHash: hash,
    compiledHash: hash,
    runtimeHash: hash,
    validationHash: hash,
    observedAt: instant,
    environment: text,
    attentionCount: z.number().int().nonnegative().max(4000),
  })
  .strict();
export type RegistryReviewProof = z.infer<typeof registryReviewProofSchema>;
const review = z
  .object({
    id: z.string().regex(/^pcr_[a-f0-9-]{36}$/),
    requestKey: key,
    snapshotHash: hash,
    verdict: z.enum(["reviewed", "needs_attention"]),
    reason: z.string().min(1).max(1000),
    actorId: text,
    createdAt: instant,
    evidence: registryReviewProofSchema,
  })
  .strict()
  .refine((v) => v.snapshotHash === v.evidence.snapshotHash);
export type RegistryReview = z.infer<typeof review>;
export const registryReviewReadSchema = z
  .object({
    version: z.literal("registry-reviews.v1"),
    scope,
    authority,
    records: z.array(review).max(100),
    truncated: z.boolean(),
  })
  .strict();
export type RegistryReviewRead = z.infer<typeof registryReviewReadSchema>;
export const registryConsoleSchema = z
  .object({
    version: z.literal("registry-console.v1"),
    scope,
    authority,
    snapshot: registrySnapshotSchema,
    snapshotHash: hash,
    observedAt: instant,
    reviews: z.array(review).max(100),
    truncated: z.boolean(),
  })
  .strict();
export type RegistryConsoleEvidence = z.infer<typeof registryConsoleSchema>;
export function sameRegistryScope(a: RegistryScope, b: RegistryScope): boolean {
  return (
    a.tenantId === b.tenantId && a.workspaceId === b.workspaceId && a.principalId === b.principalId
  );
}
export function parseRegistryConsole(
  value: unknown,
  expected: RegistryScope
): RegistryConsoleEvidence | null {
  const result = registryConsoleSchema.safeParse(value);
  return result.success &&
    sameRegistryScope(result.data.scope, expected) &&
    sameRegistryScope(result.data.snapshot.scope, expected)
    ? result.data
    : null;
}
export function parseRegistryReviewRead(
  value: unknown,
  expected: RegistryScope
): RegistryReviewRead | null {
  const result = registryReviewReadSchema.safeParse(value);
  return result.success && sameRegistryScope(result.data.scope, expected) ? result.data : null;
}
/** Canonical ordering makes exact review identity independent of JSON property order. */
export async function registryDigest(value: unknown): Promise<string> {
  const canonical = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canonical(x)])
          )
        : v;
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonical(value)))
  );
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

export class RegistryCommandReadError extends SyntaxError {
  constructor(readonly status: 400 | 413) {
    super("invalid_registry_review");
  }
}

/** Bound streamed review commands before decoding, including stalled streams. */
export async function readRegistryCommand(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new RegistryCommandReadError(400);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new RegistryCommandReadError(400)), 2000);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await Promise.race([reader.read(), deadline]);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 16_384) throw new RegistryCommandReadError(413);
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      throw new RegistryCommandReadError(400);
    }
  } finally {
    if (timeout) clearTimeout(timeout);
    // A peer may never settle cancellation; it must not extend the deadline.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
