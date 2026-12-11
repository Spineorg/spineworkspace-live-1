/**
 * Output validation for model responses.
 *
 * Distinguishes three outcomes that callers must never conflate:
 *  - `valid`     : schema-valid, non-empty result
 *  - `empty`     : schema-valid result the task declares empty (a real answer)
 *  - `malformed` : no content, not JSON, truncated, or schema mismatch
 *
 * Only the schema-parsed value is returned. Unknown fields the model adds
 * (tool directives, permission claims, plan changes) are not surfaced unless
 * the caller's schema declares them.
 */
import type {
  ModelExecutionError,
  ModelOutput,
  ModelOutputSpec,
} from "./model-execution-contract";

export type ModelOutputValidation<T> =
  | { state: "valid"; output: ModelOutput<T> }
  | { state: "empty"; output: ModelOutput<T> }
  | { state: "malformed"; error: ModelExecutionError };

const FENCE = /^```(?:json|JSON)?\s*\n([\s\S]*?)\n?```$/;

function malformed(
  code: Extract<
    ModelExecutionError["code"],
    "output_empty_content" | "output_not_json" | "output_truncated" | "output_schema_mismatch"
  >,
  message: string,
  issues?: ModelExecutionError["issues"],
): ModelOutputValidation<never> {
  return { state: "malformed", error: { code, message, issues, retryable: true } };
}

/** Accepts bare JSON or a single fenced JSON block. It does not scavenge JSON out of prose. */
export function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = FENCE.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function validateModelOutput<T>(
  raw: string,
  spec: ModelOutputSpec<T>,
  finishReason?: string,
): ModelOutputValidation<T> {
  const truncated = finishReason === "length";
  const trimmed = raw.trim();

  if (spec.kind === "text") {
    if (truncated) return malformed("output_truncated", "Model output was cut off by the output limit.");
    if (!trimmed) {
      return spec.allowEmpty
        ? { state: "empty", output: { kind: "empty" } }
        : malformed("output_empty_content", "Model returned no content.");
    }
    return { state: "valid", output: { kind: "text", text: raw } };
  }

  if (!trimmed) return malformed("output_empty_content", "Model returned no content.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonText(raw));
  } catch {
    return truncated
      ? malformed("output_truncated", "Model output was cut off before valid JSON completed.")
      : malformed("output_not_json", "Model output was not valid JSON.");
  }

  const result = spec.schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
    return malformed("output_schema_mismatch", "Model output did not match the required schema.", issues);
  }

  if (spec.isEmpty?.(result.data)) return { state: "empty", output: { kind: "empty" } };
  return { state: "valid", output: { kind: "value", value: result.data } };
}
