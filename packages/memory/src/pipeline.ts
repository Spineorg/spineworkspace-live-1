import type { MemoryRecord, OodaEpisode } from "./types";
import { assertLevelInvariants, LevelViolationError } from "./levels";

/**
 * Triage sink — the governed write path (Ecosystem Write Law: all writes go
 * to the Triage Bot; the Triage Bot is the only writer to shared memory).
 * Providers write L1–L4 through it; promotion to L5+ is validated here
 * before reaching governed/native stores.
 */
export interface TriageSink {
  accept(
    record: MemoryRecord,
    episode?: OodaEpisode
  ): Promise<{ accepted: boolean; reason?: string }>;
}

/** Port to the Spine-governed memory tables (L5–L6): memory_evidence, memory_knowledge, memory_risk, memory_signal, memory_forecast, memory_kpi. */
export interface GovernedMemoryStore {
  writeGoverned(record: MemoryRecord): Promise<MemoryRecord>;
}

/** Port to Spine-Core-native tables (L7–L8): spine_context, spine_work, spine_decision, spine_action, spine_outcome. */
export interface NativeSpineStore {
  writeNative(record: MemoryRecord): Promise<MemoryRecord>;
}

export interface PromotionResult {
  record: MemoryRecord;
  promotedTo: MemoryRecord["level"];
  trace: Array<{ step: string; at: string; detail?: string }>;
}

/**
 * The promotion pipeline — a core primitive (contract 01 §6):
 * source → extraction/candidate → evidence → validation → governance →
 * governed memory → native Spine. Every transition enforces level invariants.
 */
export class PromotionPipeline {
  constructor(
    private readonly triage: TriageSink,
    private readonly governed: GovernedMemoryStore,
    private readonly native: NativeSpineStore,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  /** Promote one step toward the record's declared target level. */
  async promote(
    record: MemoryRecord,
    target: MemoryRecord["level"],
    episode?: OodaEpisode
  ): Promise<PromotionResult> {
    const trace: PromotionResult["trace"] = [];
    let current = record;

    const step = (name: string, detail?: string) =>
      trace.push({ step: name, at: this.now(), ...(detail ? { detail } : {}) });

    while (current.level !== target) {
      if (current.level === "L4") {
        // Crossing into governed memory: triage accepts, invariants apply.
        const verdict = await this.triage.accept(current, episode);
        step("triage", verdict.accepted ? "accepted" : `rejected: ${verdict.reason ?? ""}`);
        if (!verdict.accepted) {
          throw new LevelViolationError(
            "APPROVAL_REQUIRED",
            `Triage refused promotion: ${verdict.reason ?? "policy"}`
          );
        }
      }

      assertLevelInvariants(current);

      if (current.level === "L4") {
        current = { ...current, level: "L5", status: "active", updatedAt: this.now() };
        step("promoted", "L5 evidence");
      } else if (current.level === "L5") {
        current = { ...current, level: "L6", status: "promoted", updatedAt: this.now() };
        step("promoted", "L6 governed knowledge");
      } else if (current.level === "L6") {
        current = await this.governed.writeGoverned(current);
        step("written", "governed memory store");
        if (target === "L6") break;
        current = { ...current, level: "L7", status: "promoted", updatedAt: this.now() };
      } else if (current.level === "L7") {
        current = await this.native.writeNative(current);
        step("written", "spine native");
        if (target === "L7") break;
        current = { ...current, level: "L8", status: "promoted", updatedAt: this.now() };
      } else if (current.level === "L8") {
        break;
      } else {
        // L1–L3 → advance toward L4 first (fabric-side; no invariant breach).
        current = { ...current, level: "L4", updatedAt: this.now() };
        step("promoted", "L4 semantic context");
      }
    }

    return { record: current, promotedTo: current.level, trace };
  }
}
