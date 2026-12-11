/**
 * The 16-stage human–AI work loop, recorded on the 9-stage ContinuityRun.
 *
 * Stages 1–4 are ingress and do not open a run. Stages 5–15 are one run.
 * Stage 16 is the next run's intent. A provider 2xx lands in `execution`;
 * the run is complete only after outcome, verification, reconciliation,
 * and canonical refresh.
 *
 * The Open WebUI-style AI home is the existing Twin operating entry at
 * `/intelligence/twin`. `/workspace/home` stays the human Daily Brief.
 */

import type { ContinuityRunStage } from "./work.js";

export const TWIN_AI_HOME_ROUTE = "/intelligence/twin";
export const WORKBENCH_HOME_ROUTE = "/workspace/home";

export const CONTINUITY_RUN_STAGE_ORDER = [
  "intent",
  "context_assembly",
  "capability_selection",
  "governance",
  "execution",
  "outcome",
  "verification",
  "reconciliation",
  "canonical_refresh",
] as const satisfies readonly ContinuityRunStage[];

export interface HumanAiLoopStage {
  stage: number;
  id: string;
  plane: "integration" | "context" | "work" | "governed_execution" | "learning";
  continuityStage: ContinuityRunStage | null;
  surface?: string;
}

export const HUMAN_AI_LOOP: readonly HumanAiLoopStage[] = [
  { stage: 1, id: "connect", plane: "integration", continuityStage: null },
  { stage: 2, id: "ingest_discover", plane: "integration", continuityStage: null },
  { stage: 3, id: "preprocess_synthesize", plane: "integration", continuityStage: null },
  { stage: 4, id: "spine_fabric", plane: "context", continuityStage: null },
  {
    stage: 5,
    id: "projection_context_assembly",
    plane: "context",
    continuityStage: "context_assembly",
  },
  {
    stage: 6,
    id: "workspaces",
    plane: "work",
    continuityStage: "context_assembly",
    surface: `${WORKBENCH_HOME_ROUTE} + ${TWIN_AI_HOME_ROUTE}`,
  },
  { stage: 7, id: "work_allocation", plane: "work", continuityStage: "intent" },
  { stage: 8, id: "governance", plane: "governed_execution", continuityStage: "governance" },
  {
    stage: 9,
    id: "communication_bridge",
    plane: "governed_execution",
    continuityStage: "capability_selection",
  },
  { stage: 10, id: "execution_fabric", plane: "governed_execution", continuityStage: "execution" },
  { stage: 11, id: "action_on_source", plane: "governed_execution", continuityStage: "execution" },
  { stage: 12, id: "result_readback", plane: "learning", continuityStage: "outcome" },
  { stage: 13, id: "reconciliation", plane: "learning", continuityStage: "reconciliation" },
  { stage: 14, id: "loop_state_update", plane: "learning", continuityStage: "canonical_refresh" },
  { stage: 15, id: "memory_knowledge", plane: "learning", continuityStage: "verification" },
  {
    stage: 16,
    id: "next_work",
    plane: "work",
    continuityStage: "intent",
    surface: TWIN_AI_HOME_ROUTE,
  },
];

export function loopStage(id: string): HumanAiLoopStage {
  const found = HUMAN_AI_LOOP.find((stage) => stage.id === id);
  if (!found) throw new Error(`Unknown human-AI loop stage: ${id}`);
  return found;
}

/** Ledger stages written by one run (stages 5–15). Stage 16 opens the next intent. */
export function continuityStagesForCurrentRun(): ContinuityRunStage[] {
  const stages = HUMAN_AI_LOOP.filter((stage) => stage.stage >= 5 && stage.stage <= 15)
    .map((stage) => stage.continuityStage)
    .filter((stage): stage is ContinuityRunStage => stage !== null);
  return [...new Set(stages)];
}
