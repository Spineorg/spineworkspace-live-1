/** Resource admission before JSON/schema validation. No caller data is logged. */
export const JSON_ADMISSION_LIMITS = Object.freeze({
  maxBytes: 1024 * 1024,
  maxDepth: 32,
  maxNodes: 10_000,
});

export class JsonAdmissionError extends Error {
  constructor(
    readonly code: "payload_too_large" | "payload_too_complex" | "invalid_json" | "invalid_request",
    message: string,
    readonly status: 400 | 413,
  ) {
    super(message);
    this.name = "JsonAdmissionError";
  }
}

export function jsonAdmissionError(error: unknown): JsonAdmissionError {
  return error instanceof JsonAdmissionError
    ? error
    : new JsonAdmissionError("invalid_json", "Send a valid JSON request body.", 400);
}

/**
 * Count bytes as they arrive, including bodies without a trustworthy length.
 * Check nesting while decoding, before JSON.parse can allocate deep objects.
 * Then cap aggregate values before the SDK or Zod can accumulate issues.
 */
export async function readBoundedJsonObject(request: Request): Promise<Record<string, unknown>> {
  const tooLarge = () => new JsonAdmissionError(
    "payload_too_large", "Request body exceeds 1 MiB. Send a smaller request.", 413,
  );
  const tooComplex = () => new JsonAdmissionError(
    "payload_too_complex", "Request has too many values or nesting levels. Simplify the request.", 413,
  );
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > JSON_ADMISSION_LIMITS.maxBytes) {
    void request.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!request.body) throw new JsonAdmissionError("invalid_json", "Send a JSON request body.", 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let bytes = 0;
  let text = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  const append = (chunk: string) => {
    for (const char of chunk) {
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "{" || char === "[") {
        if (++depth > JSON_ADMISSION_LIMITS.maxDepth) throw tooComplex();
      } else if (char === "}" || char === "]") depth--;
    }
    text += chunk;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > JSON_ADMISSION_LIMITS.maxBytes) throw tooLarge();
      append(decoder.decode(value, { stream: true }));
    }
    append(decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw jsonAdmissionError(error);
  } finally {
    reader.releaseLock();
  }

  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new JsonAdmissionError("invalid_json", "Send a valid JSON request body.", 400); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new JsonAdmissionError("invalid_request", "Send one JSON request object per call.", 400);
  }
  const pending: unknown[] = [value];
  let nodes = 1;
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object") continue;
    for (const key of Object.keys(current)) {
      if (++nodes > JSON_ADMISSION_LIMITS.maxNodes) throw tooComplex();
      pending.push((current as Record<string, unknown>)[key]);
    }
  }
  return value as Record<string, unknown>;
}

/** Keep the existing flattened validation envelope without unbounded output. */
export function boundedValidationDetails(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) {
  const formErrors: string[] = [];
  const fieldErrors: Record<string, string[]> = Object.create(null);
  const maxIssues = 20;
  for (const issue of error.issues.slice(0, maxIssues)) {
    const message = issue.message.slice(0, 200);
    if (issue.path.length === 0) formErrors.push(message);
    else {
      const key = String(issue.path[0]).slice(0, 100);
      (fieldErrors[key] ??= []).push(message);
    }
  }
  return { formErrors, fieldErrors, issueCount: error.issues.length, truncated: error.issues.length > maxIssues };
}
