/**
 * Operational state model.
 *
 * Every data surface in the platform console distinguishes five non-success
 * states. Collapsing them (rendering "0" or "—" for all of them) is the failure
 * mode that produces fabricated dashboards. Each state has its own rendering in
 * `StateSurface`, and every `ok`/`stale` value carries the source that produced
 * it so the UI can stamp it.
 */

export type OperationalStateKind = "ok" | "zero" | "stale" | "unbound" | "denied" | "error";

export interface SourceRef {
  /** Human-readable source, e.g. "spine.continuity_checkpoints" or "intelligence /v1/contract". */
  name: string;
  /** The published contract or query that produced the value. */
  contract?: string;
  /** Optional link to the contract definition. */
  href?: string;
  /** ISO timestamp of when the value was last verified against the source. */
  verifiedAt?: string;
}

export type OperationalState<T> =
  | { kind: "ok"; data: T; source: SourceRef }
  | { kind: "zero"; source: SourceRef }
  | { kind: "stale"; data: T; source: SourceRef; ageMs: number }
  | { kind: "unbound"; surface: string; bindHint?: string }
  | { kind: "denied"; source: SourceRef; requiredPermission?: string }
  | { kind: "error"; source: SourceRef; dependency: string; message: string };

export function ok<T>(data: T, source: SourceRef): OperationalState<T> {
  return { kind: "ok", data, source };
}

export function zero<T>(source: SourceRef): OperationalState<T> {
  return { kind: "zero", source };
}

export function unbound<T>(surface: string, bindHint?: string): OperationalState<T> {
  return { kind: "unbound", surface, bindHint };
}

export function denied<T>(source: SourceRef, requiredPermission?: string): OperationalState<T> {
  return { kind: "denied", source, requiredPermission };
}

export function errorState<T>(
  source: SourceRef,
  dependency: string,
  message: string
): OperationalState<T> {
  return { kind: "error", source, dependency, message };
}

/**
 * Promote an `ok` state to `stale` when its verification timestamp is older
 * than the threshold. Leaves every other state untouched.
 */
export function withStaleness<T>(
  state: OperationalState<T>,
  thresholdMs: number,
  now: number = Date.now()
): OperationalState<T> {
  if (state.kind !== "ok" || !state.source.verifiedAt) return state;
  const verified = Date.parse(state.source.verifiedAt);
  if (Number.isNaN(verified)) return state;
  const ageMs = now - verified;
  if (ageMs <= thresholdMs) return state;
  return { kind: "stale", data: state.data, source: state.source, ageMs };
}

/**
 * Collapse an array-of-records result into `ok` or `zero`.
 */
export function fromRecords<T>(records: T[], source: SourceRef): OperationalState<T[]> {
  return records.length === 0 ? zero(source) : ok(records, source);
}

export function hasData<T>(
  state: OperationalState<T>
): state is Extract<OperationalState<T>, { kind: "ok" | "stale" }> {
  return state.kind === "ok" || state.kind === "stale";
}
