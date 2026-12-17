import { Agent, callable } from "agents";
import { requireAgentTenantId } from "../bound-identity";
import type { Env } from "../types";
import { redactTriageText } from "./triage-agent";

export interface ObservationalOutcomeEvidence {
  work_id?: string;
  kpi_id?: string;
  before_value?: number;
  after_value?: number;
  observed_delta?: number;
  evidence_class: "observational_verified" | "user_feedback_only";
}

export interface LearnedProfilePatch {
  version: number;
  previous_version: number | null;
  tenant_id: string;
  user_id?: string;
  target: "profile" | "prompt" | "routing";
  governance_state: "staging" | "approved" | "rolled_back";
  evidence_class: "observational_verified" | "user_feedback_only";
  preferred_format?: "concise_bullet_brief" | "narrative_memo" | "table_matrix" | "balanced";
  preferred_tone?: "executive_direct" | "analytical_detailed" | "collaborative";
  routing_tier_preference?: "fast" | "balanced" | "deep_reasoning";
  rationale: string;
  evidence_run_ids: string[];
  created_at: string;
}

export interface TuningRun {
  id: string;
  tenant_id: string;
  user_id?: string;
  target: "profile" | "prompt" | "routing";
  feedback?: string;
  outcome?: "better" | "same" | "worse";
  observational_evidence?: ObservationalOutcomeEvidence;
  applied_at: string;
}

interface AutotunerState {
  tenant_id: string;
  runs: TuningRun[];
  patterns: string[];
  active_version: number;
  versions: LearnedProfilePatch[];
  updated_at: string;
}

export function synthesizeLearnedProfilePatch(params: {
  tenantId: string;
  userId?: string;
  target: "profile" | "prompt" | "routing";
  runs: TuningRun[];
  currentVersion: number;
}): LearnedProfilePatch {
  const targetRuns = params.runs.filter((r) => r.target === params.target);
  const betterRuns = targetRuns.filter((r) => r.outcome === "better");
  const worseRuns = targetRuns.filter((r) => r.outcome === "worse");
  const hasVerifiedObservation = targetRuns.some(
    (r) => r.observational_evidence?.evidence_class === "observational_verified"
  );

  const combinedFeedback = targetRuns
    .map((r) => r.feedback ?? "")
    .join(" ")
    .toLowerCase();

  const preferred_format: LearnedProfilePatch["preferred_format"] = /\b(bullet|concise|brief|tldr|short)\b/.test(
    combinedFeedback
  )
    ? "concise_bullet_brief"
    : /\b(table|matrix|grid|comparison)\b/.test(combinedFeedback)
      ? "table_matrix"
      : /\b(narrative|memo|detailed|deep)\b/.test(combinedFeedback)
        ? "narrative_memo"
        : "balanced";

  const preferred_tone: LearnedProfilePatch["preferred_tone"] = /\b(executive|direct|bottom-line)\b/.test(
    combinedFeedback
  )
    ? "executive_direct"
    : /\b(analytical|data|metric|evidence)\b/.test(combinedFeedback)
      ? "analytical_detailed"
      : "collaborative";

  const routing_tier_preference: LearnedProfilePatch["routing_tier_preference"] =
    worseRuns.length > betterRuns.length ? "deep_reasoning" : "balanced";

  const nextVersion = params.currentVersion + 1;
  const rationale =
    params.target === "routing"
      ? worseRuns.length > betterRuns.length
        ? `Observational outcome rate (${betterRuns.length} better vs ${worseRuns.length} worse) indicates higher cognitive reasoning depth is needed for similar work.`
        : `Observational outcome rate (${betterRuns.length} better vs ${worseRuns.length} worse) confirms balanced routing tier meets quality thresholds.`
      : `Synthesized version v${nextVersion} (${preferred_format}, ${preferred_tone}) from ${targetRuns.length} observational runs (${betterRuns.length} positive, ${worseRuns.length} negative).`;

  return {
    version: nextVersion,
    previous_version: params.currentVersion > 0 ? params.currentVersion : null,
    tenant_id: params.tenantId,
    user_id: params.userId,
    target: params.target,
    governance_state: "staging",
    evidence_class: hasVerifiedObservation ? "observational_verified" : "user_feedback_only",
    preferred_format,
    preferred_tone,
    routing_tier_preference,
    rationale,
    evidence_run_ids: targetRuns.slice(0, 10).map((r) => r.id),
    created_at: new Date().toISOString(),
  };
}

/**
 * Adaptive Autotuner Agent
 * Collects Twin feedback and observational before/after outcome evidence, then
 * synthesizes staged, versioned, reversible LearnedProfilePatch proposals.
 * Never mutates canonical truth directly; all profile patches land in 'staging'
 * and support deterministic rollback via rollbackToVersion().
 */
export class AdaptiveAutotunerAgent extends Agent<Env, AutotunerState> {
  initialState: AutotunerState = {
    tenant_id: "",
    runs: [],
    patterns: [],
    active_version: 0,
    versions: [],
    updated_at: new Date().toISOString(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql`
      CREATE TABLE IF NOT EXISTS tuning_runs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        user_id TEXT,
        target TEXT,
        feedback TEXT,
        outcome TEXT,
        applied_at TEXT
      )
    `;
  }

  @callable()
  async init(tenantId: string) {
    this.setState({
      ...this.state,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    });
  }

  @callable()
  async recordFeedback(params: {
    user_id?: string;
    target: "profile" | "prompt" | "routing";
    feedback: string;
    outcome?: "better" | "same" | "worse";
    work_id?: string;
    kpi_id?: string;
    before_value?: number;
    after_value?: number;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "adaptive-autotuner");
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { sanitized: cleanFeedback } = redactTriageText(params.feedback);

    const hasBeforeAfter =
      typeof params.before_value === "number" && typeof params.after_value === "number";
    const observational_evidence: ObservationalOutcomeEvidence = {
      work_id: params.work_id,
      kpi_id: params.kpi_id,
      before_value: params.before_value,
      after_value: params.after_value,
      observed_delta: hasBeforeAfter
        ? Number(((params.after_value as number) - (params.before_value as number)).toFixed(4))
        : undefined,
      evidence_class:
        hasBeforeAfter || params.work_id ? "observational_verified" : "user_feedback_only",
    };

    this.sql`
      INSERT INTO tuning_runs (id, tenant_id, user_id, target, feedback, outcome, applied_at)
      VALUES (
        ${id},
        ${tenantId},
        ${params.user_id || null},
        ${params.target},
        ${cleanFeedback},
        ${params.outcome || null},
        ${now}
      )
    `;

    const run: TuningRun = {
      id,
      tenant_id: tenantId,
      user_id: params.user_id,
      target: params.target,
      feedback: cleanFeedback,
      outcome: params.outcome,
      observational_evidence,
      applied_at: now,
    };

    const nextRuns = [run, ...this.state.runs].slice(0, 50);
    const patterns = this.updatePatterns(this.state.patterns, cleanFeedback, params.outcome);
    const currentVersion = this.state.active_version ?? 0;
    const patch = synthesizeLearnedProfilePatch({
      tenantId,
      userId: params.user_id,
      target: params.target,
      runs: nextRuns,
      currentVersion,
    });

    const nextVersions = [patch, ...(this.state.versions ?? [])].slice(0, 25);

    this.setState({
      ...this.state,
      runs: nextRuns,
      patterns,
      active_version: patch.version,
      versions: nextVersions,
      updated_at: now,
    });

    const recommendation = await this.recommend(params.target);
    return {
      recorded: true,
      id,
      observational_evidence,
      staged_patch: patch,
      recommendation,
    };
  }

  @callable()
  async recommend(target: "profile" | "prompt" | "routing") {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "adaptive-autotuner");
    const runs = this.state.runs.filter((r) => r.target === target);
    const better = runs.filter((r) => r.outcome === "better").length;
    const worse = runs.filter((r) => r.outcome === "worse").length;
    const latestPatch =
      (this.state.versions ?? []).find((v) => v.target === target) ??
      synthesizeLearnedProfilePatch({
        tenantId,
        target,
        runs: this.state.runs,
        currentVersion: this.state.active_version ?? 0,
      });

    if (target === "routing") {
      return {
        tenantId,
        target,
        suggestion:
          worse > better
            ? "Increase the cognitive capability requirements for similar work; the runtime router chooses the concrete model automatically."
            : "Current cognitive routing policy is performing adequately.",
        staged_patch: latestPatch,
        governance_state: "staging" as const,
        evidence_class: latestPatch.evidence_class,
      };
    }

    return {
      tenantId,
      target,
      recent_runs: runs.length,
      better,
      worse,
      patterns: this.state.patterns.slice(0, 5),
      suggestion: "See detailed recommendation in Twin learned profile after approval.",
      staged_patch: latestPatch,
      governance_state: "staging" as const,
      evidence_class: latestPatch.evidence_class,
    };
  }

  @callable()
  async rollbackToVersion(targetVersion: number) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "adaptive-autotuner");
    const versions = this.state.versions ?? [];
    const found = versions.find((v) => v.version === targetVersion);
    if (!found) {
      return {
        rolled_back: false,
        tenantId,
        error: `Version ${targetVersion} not found in history`,
      };
    }

    const now = new Date().toISOString();
    const updatedVersions = versions.map((v) =>
      v.version > targetVersion ? { ...v, governance_state: "rolled_back" as const } : v
    );

    this.setState({
      ...this.state,
      active_version: targetVersion,
      versions: updatedVersions,
      updated_at: now,
    });

    return {
      rolled_back: true,
      tenantId,
      active_version: targetVersion,
      restored_patch: found,
    };
  }

  @callable()
  async getState() {
    return this.state;
  }

  private updatePatterns(
    existing: string[],
    feedback: string,
    outcome?: "better" | "same" | "worse"
  ): string[] {
    const hint = outcome === "better" ? "keep" : outcome === "worse" ? "avoid" : "note";
    const phrase = feedback.length > 80 ? feedback.slice(0, 80) + "..." : feedback;
    return [`[${hint}] ${phrase}`, ...existing].slice(0, 10);
  }
}
