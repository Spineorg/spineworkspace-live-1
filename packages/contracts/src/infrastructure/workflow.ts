/**
 * Durable workflow execution — Spine semantics only.
 * Cloudflare Workflows implement this port; domain code must not import WorkflowStep.
 */

export interface WorkflowEngine {
  runStep<T>(name: string, fn: () => Promise<T>): Promise<T>;
}
