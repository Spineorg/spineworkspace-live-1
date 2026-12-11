import type { WorkflowEngine } from "@spineworkspace/contracts/infrastructure";

/** Cloudflare WorkflowStep — import only in this package. */
export type CloudflareWorkflowStep = {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>;
};

export function createWorkflowEngineFromStep(step: CloudflareWorkflowStep): WorkflowEngine {
  return {
    runStep<T>(name: string, fn: () => Promise<T>): Promise<T> {
      return step.do(name, fn);
    },
  };
}
