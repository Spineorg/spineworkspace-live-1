/**
 * Append-time guards: no private chain-of-thought, bounded payloads.
 */

/** Normalised (lowercase, alphanumerics only) keys that indicate hidden reasoning. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "chainofthought",
  "cot",
  "reasoningtrace",
  "reasoningcontent",
  "reasoningtokens",
  "hiddenreasoning",
  "privatereasoning",
  "internalmonologue",
  "scratchpad",
  "thinking",
  "thoughts",
]);

export const MAX_EVENT_BYTES = 16 * 1024;
export const MAX_SUMMARY_CHARS = 2000;
export const MAX_ERROR_MESSAGE_CHARS = 1000;
const MAX_DEPTH = 8;

export class EvidenceGuardError extends Error {
  constructor(
    message: string,
    readonly code: "PRIVATE_REASONING" | "PAYLOAD_TOO_LARGE" | "FIELD_TOO_LONG" | "INVALID"
  ) {
    super(message);
    this.name = "EvidenceGuardError";
  }
}

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Throws when any object key at any depth looks like private reasoning. */
export function assertNoPrivateReasoning(value: unknown, path = "$", depth = 0): void {
  if (depth > MAX_DEPTH) {
    throw new EvidenceGuardError(`Evidence nested deeper than ${MAX_DEPTH} at ${path}`, "INVALID");
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoPrivateReasoning(item, `${path}[${i}]`, depth + 1));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(normaliseKey(key))) {
        throw new EvidenceGuardError(
          `Refusing to persist reasoning-shaped field "${key}" at ${path}`,
          "PRIVATE_REASONING"
        );
      }
      assertNoPrivateReasoning(child, `${path}.${key}`, depth + 1);
    }
  }
}

export function assertBoundedEvent(event: unknown): void {
  const bytes = new TextEncoder().encode(JSON.stringify(event)).length;
  if (bytes > MAX_EVENT_BYTES) {
    throw new EvidenceGuardError(
      `Evidence event is ${bytes} bytes; limit is ${MAX_EVENT_BYTES}. Store a reference instead of content.`,
      "PAYLOAD_TOO_LARGE"
    );
  }
}

export function assertMaxLength(field: string, value: string | undefined, max: number): void {
  if (value !== undefined && value.length > max) {
    throw new EvidenceGuardError(`${field} exceeds ${max} characters`, "FIELD_TOO_LONG");
  }
}
