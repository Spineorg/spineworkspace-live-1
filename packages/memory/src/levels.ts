import type { MemoryRecord, MemoryLevel } from "./types";
import { PROVIDER_LEVELS, NATIVE_LEVELS } from "./types";

export class LevelViolationError extends Error {
  constructor(
    public readonly code:
      | "EVIDENCE_REQUIRED"
      | "APPROVAL_REQUIRED"
      | "NATIVE_ONLY"
      | "PROVIDER_LEVEL_EXCEEDED",
    message: string
  ) {
    super(`[${code}] ${message}`);
    this.name = "LevelViolationError";
  }
}

export function isProviderLevel(level: MemoryLevel): boolean {
  return PROVIDER_LEVELS.includes(level);
}
export function isGovernedLevel(level: MemoryLevel): boolean {
  return level === "L5" || level === "L6";
}
export function isNativeLevel(level: MemoryLevel): boolean {
  return NATIVE_LEVELS.includes(level);
}

/**
 * Level invariants enforced at every write boundary:
 *  - Provider adapters may serve L1–L4 only.
 *  - Promotion to L5 requires ≥1 evidence ref.
 *  - Promotion to L6 requires governance approval.
 *  - L7/L8 are native-only.
 */
export function assertLevelInvariants(
  record: Pick<MemoryRecord, "level" | "evidenceRefs" | "governance">
): void {
  if (record.level === "L5" && record.evidenceRefs.length === 0) {
    throw new LevelViolationError(
      "EVIDENCE_REQUIRED",
      "L5 Evidence requires at least one evidence ref."
    );
  }
  if (record.level === "L6" && !record.governance?.approvedBy) {
    throw new LevelViolationError(
      "APPROVAL_REQUIRED",
      "L6 Governed Knowledge requires an approving actor (governance.approvedBy)."
    );
  }
}

export function assertProviderLevel(level: MemoryLevel): void {
  if (!isProviderLevel(level)) {
    throw new LevelViolationError(
      "PROVIDER_LEVEL_EXCEEDED",
      `Provider adapters serve L1–L4 only; refused level ${level}. L5+ is governed/native.`
    );
  }
}

export function assertNativeLevel(level: MemoryLevel): void {
  if (!isNativeLevel(level)) {
    throw new LevelViolationError(
      "NATIVE_ONLY",
      `L7/L8 are Spine-Core-native; refused level ${level} on a non-native adapter.`
    );
  }
}

/** Ordered promotion target for a record's next level (or null when terminal). */
export function nextLevel(level: MemoryLevel): MemoryLevel | null {
  const order: MemoryLevel[] = ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8"];
  const i = order.indexOf(level);
  return i >= 0 && i < order.length - 1 ? order[i + 1] : null;
}
