import type { WorkflowEngine } from "@spineworkspace/contracts/infrastructure";

/** Substrate-neutral synchronous steps (e.g. POST /delegate) — no Cloudflare WorkflowStep. */
export function createImmediateWorkflowEngine(): WorkflowEngine {
  return {
    runStep: async (_name, fn) => fn(),
  };
}
