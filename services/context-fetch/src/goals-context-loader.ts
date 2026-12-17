/**
 * Loads goals canvas slice from Spine Neon routes (Goals-Based Architecture v2 §8.4).
 */

import {
  emptyGoalsCanvasSlice,
  type GoalsCanvasEvaluationSlice,
  type GoalsCanvasOperatingProfileRef,
  type GoalsCanvasSlice,
} from "@spineworkspace/context-contracts";
import type { ContextPlan } from "./context-plan.js";

interface EnvWithSpine {
  SPINE?: { fetch: typeof fetch };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mapProfile(ref: unknown): GoalsCanvasOperatingProfileRef | null {
  if (!isRecord(ref)) return null;
  const primary = ref.primary_category;
  if (primary !== "product" && primary !== "services") return null;
  const activeRaw = ref.active_categories;
  const active: ("product" | "services")[] = Array.isArray(activeRaw)
    ? activeRaw.filter((c): c is "product" | "services" => c === "product" || c === "services")
    : [primary];
  return {
    profile_id: String(ref.profile_id ?? ""),
    version: Number(ref.version ?? 1),
    primary_category: primary,
    active_categories: active.length ? active : [primary],
  };
}

function mapEvaluation(row: Record<string, unknown>): GoalsCanvasEvaluationSlice {
  return {
    evaluation_id: String(row.evaluation_id ?? ""),
    goal_id: String(row.goal_id ?? ""),
    goal_title: typeof row.goal_title === "string" ? row.goal_title : undefined,
    account_id: typeof row.account_id === "string" ? row.account_id : undefined,
    result: String(row.result ?? "unknown"),
    progress: typeof row.progress === "number" ? row.progress : null,
    explanation: typeof row.explanation === "string" ? row.explanation : undefined,
    missing_requirements: Array.isArray(row.missing_requirements)
      ? row.missing_requirements.map(String)
      : undefined,
    evaluated_at: String(row.evaluated_at ?? new Date().toISOString()),
  };
}

export async function loadGoalsCanvasSlice(
  env: EnvWithSpine,
  plan: ContextPlan
): Promise<GoalsCanvasSlice> {
  if (!env.SPINE) return emptyGoalsCanvasSlice();
  const accountId =
    plan.selectedEntityType === "account" || plan.selectedEntityType === undefined
      ? plan.selectedEntityId
      : undefined;
  const qs = accountId ? `?account_id=${encodeURIComponent(accountId)}` : "";
  try {
    const response = await env.SPINE.fetch(
      `https://spine.internal/api/v1/spine/goals/context${qs}`,
      {
        headers: {
          "x-tenant-id": plan.tenantId,
          "x-principal-id": plan.principalId,
        },
      }
    );
    if (!response.ok) return emptyGoalsCanvasSlice();
    const body = (await response.json()) as Record<string, unknown>;
    if (typeof body.tenant_id === "string" && body.tenant_id !== plan.tenantId) {
      return emptyGoalsCanvasSlice();
    }
    const evaluations = Array.isArray(body.evaluations)
      ? body.evaluations
          .filter(isRecord)
          .map((row) => mapEvaluation(row))
      : [];
    const coverage =
      typeof body.coverage_note === "string"
        ? body.coverage_note
        : evaluations.length === 0
          ? "No goal evaluations yet for this scope."
          : undefined;
    return {
      contract_version: "goals-canvas.v1",
      operating_profile_ref: mapProfile(body.operating_profile_ref),
      evaluations,
      coverage_explanation: coverage,
    };
  } catch {
    return emptyGoalsCanvasSlice();
  }
}
