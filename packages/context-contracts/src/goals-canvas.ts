/**
 * Goals-aware Canvas extension (Goals-Based Architecture v2 §8.4).
 */

import type { JsonValue } from "./active-context.js";

export const GOALS_CANVAS_CONTRACT_VERSION = "goals-canvas.v1" as const;

export interface GoalsCanvasOperatingProfileRef {
  profile_id: string;
  version: number;
  primary_category: "product" | "services";
  active_categories: ("product" | "services")[];
}

export interface GoalsCanvasEvaluationSlice {
  evaluation_id: string;
  goal_id: string;
  goal_title?: string;
  account_id?: string;
  result: string;
  progress?: number | null;
  explanation?: string;
  missing_requirements?: string[];
  evaluated_at: string;
}

export interface GoalsCanvasSlice {
  contract_version: typeof GOALS_CANVAS_CONTRACT_VERSION;
  operating_profile_ref: GoalsCanvasOperatingProfileRef | null;
  evaluations: GoalsCanvasEvaluationSlice[];
  coverage_explanation?: string;
  metadata?: Record<string, JsonValue>;
}

export function emptyGoalsCanvasSlice(): GoalsCanvasSlice {
  return {
    contract_version: GOALS_CANVAS_CONTRACT_VERSION,
    operating_profile_ref: null,
    evaluations: [],
    coverage_explanation: "No goals context assembled for this scope.",
  };
}
