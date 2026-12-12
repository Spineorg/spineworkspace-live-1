/**
 * Hermes — Orchestrator
 *
 * Bridges high-level workflow orchestration to execution backends:
 * - Durable Objects: stateful long-running workflows
 * - Direct service mesh calls for simple compositions
 *
 * Responsibilities:
 * 1. Resolve workflow definitions
 * 2. Map action types to backend executors
 * 3. Compose multi-step executions
 */

import type {
  OrchestrationRequest,
  OrchestrationResult,
  OrchestrationNode,
  OrchestrationEdge,
  ExecutionStatus,
  ExecutionError,
} from "./types";

export interface OrchestratorEnv {
  EXECUTION_META?: KVNamespace;
  SPINE?: Fetcher;
  WORKFLOW?: Fetcher;
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function orchestrate(
  request: OrchestrationRequest,
  env: OrchestratorEnv
): Promise<OrchestrationResult> {
  const startedAt = new Date().toISOString();
  const executionId = crypto.randomUUID();

  return runLocalOrchestration(executionId, request, env, startedAt);
}

export async function deployWorkflow(
  workflow: { id: string; name?: string; nodes?: OrchestrationNode[]; edges?: OrchestrationEdge[] },
  env: OrchestratorEnv
): Promise<{ workflowId: string; deployed: boolean; pending?: boolean }> {
  await storePendingWorkflow(workflow, env);
  return { workflowId: workflow.id, deployed: false, pending: true };
}

export async function setWorkflowActive(
  workflowId: string,
  active: boolean,
  env: OrchestratorEnv
): Promise<boolean> {
  await storeWorkflowActivation(workflowId, active, env);
  return true;
}

// ─── Local (DO-based) Orchestration ─────────────────────────────────────────

async function runLocalOrchestration(
  executionId: string,
  request: OrchestrationRequest,
  env: OrchestratorEnv,
  startedAt: string
): Promise<OrchestrationResult> {
  const nodeResults: Awaited<ReturnType<typeof executeNode>>[] = [];

  const graph = buildGraph(request.nodes, request.edges);
  const visited = new Set<string>();
  const queue = graph.roots;

  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    if (visited.has(nodeId)) continue;
    visited.add(nodeId);

    const node = request.nodes.find((n) => n.id === nodeId);
    if (!node) continue;

    const result = await executeNode(node, env);
    nodeResults.push(result);

    if (result.status === "failed") {
      return {
        executionId,
        status: "failed",
        startedAt,
        finishedAt: new Date().toISOString(),
        nodeResults,
        error: result.error,
      };
    }

    for (const childId of graph.children[nodeId] || []) {
      if (!visited.has(childId)) queue.push(childId);
    }
  }

  return {
    executionId,
    // Dispatch evidence, not a verified outcome: the run finished dispatching its
    // nodes. `completed` is set only by Verification/Reconciliation (GATE-11).
    status: "submitted",
    startedAt,
    finishedAt: new Date().toISOString(),
    nodeResults,
    output: nodeResults[nodeResults.length - 1]?.output,
  };
}

async function executeNode(
  node: OrchestrationNode,
  env: OrchestratorEnv
): Promise<{
  nodeId: string;
  nodeName: string;
  status: ExecutionStatus;
  startedAt: string;
  finishedAt?: string;
  output?: unknown;
  error?: ExecutionError;
}> {
  const startedAt = new Date().toISOString();

  try {
    let output: unknown;

    switch (node.type) {
      case "spine.read":
        output = await callSpine("GET", "/api/entities", node.parameters, env);
        break;
      // `spine.write` and `http.request` are deliberately absent.
      //
      // A canonical Spine write from an orchestration node bypasses Pipeline
      // promotion; an arbitrary HTTP node bypasses capability resolution and
      // Governance entirely. Both go through POST /execute with an authorized
      // execution command instead — arbitrary HTTP only via the registered
      // `internal.http.request` tool capability, under the same contract.
      case "spine.write":
      case "http.request":
        throw ungovernedNodeError(node.type);
      case "transform":
        output = applyTransform(node.parameters);
        break;
      case "condition":
        output = evaluateCondition(node.parameters);
        break;
      default:
        output = { passthrough: node.parameters };
    }

    return {
      nodeId: node.id,
      nodeName: node.name,
      // Node executed locally — dispatch evidence only, never outcome completion.
      status: "submitted",
      startedAt,
      finishedAt: new Date().toISOString(),
      output,
    };
  } catch (err: any) {
    return {
      nodeId: node.id,
      nodeName: node.name,
      status: "failed",
      startedAt,
      finishedAt: new Date().toISOString(),
      error: {
        code: "NODE_EXECUTION_FAILED",
        message: err.message || "Node execution failed",
        retryable: false,
      },
    };
  }
}

// ─── Graph Builder ──────────────────────────────────────────────────────────

function buildGraph(nodes: OrchestrationNode[], edges: OrchestrationEdge[]) {
  const children: Record<string, string[]> = {};
  const inDegree: Record<string, number> = {};

  for (const node of nodes) {
    children[node.id] = [];
    inDegree[node.id] = 0;
  }

  for (const edge of edges) {
    if (children[edge.from]) {
      children[edge.from].push(edge.to);
    }
    if (inDegree[edge.to] !== undefined) {
      inDegree[edge.to]++;
    }
  }

  const roots = nodes.filter((n) => (inDegree[n.id] || 0) === 0).map((n) => n.id);

  return { children, roots };
}

// ─── Node Implementations ───────────────────────────────────────────────────

async function callSpine(
  method: string,
  path: string,
  params: Record<string, unknown>,
  env: OrchestratorEnv
): Promise<unknown> {
  if (!env.SPINE) throw new Error("SPINE service not available");

  const res = await env.SPINE.fetch(
    new Request(`https://spine${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method !== "GET" ? JSON.stringify(params) : undefined,
    })
  );

  if (!res.ok) throw new Error(`Spine error: ${res.status}`);
  return res.json();
}

function ungovernedNodeError(nodeType: string): Error {
  return new Error(
    `Orchestration node type "${nodeType}" is not permitted: mutations must be executed ` +
      "through an authorized execution command (capability → connection → governance → approval)."
  );
}

function applyTransform(params: Record<string, unknown> | undefined): unknown {
  if (!params) return undefined;
  const input = params.input as Record<string, unknown> | undefined;
  const mapping = params.mapping as Record<string, string> | undefined;
  if (!input || !mapping) return input;

  const output: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(mapping)) {
    output[key] = getPath(input, path);
  }
  return output;
}

function evaluateCondition(params: Record<string, unknown> | undefined): unknown {
  if (!params) return undefined;
  const input = params.input as Record<string, unknown> | undefined;
  const operator = String(params.operator || "eq");
  const field = String(params.field || "");
  const value = params.value;
  const actual = getPath(input, field);

  switch (operator) {
    case "eq":
      return actual === value;
    case "neq":
      return actual !== value;
    case "gt":
      return (actual as number) > (value as number);
    case "lt":
      return (actual as number) < (value as number);
    case "exists":
      return actual !== undefined;
    default:
      return false;
  }
}

function getPath(obj: Record<string, unknown> | undefined, path: string): unknown {
  if (!obj) return undefined;
  return path.split(".").reduce((acc: unknown, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function storePendingWorkflow(workflow: { id: string }, env: OrchestratorEnv): Promise<void> {
  if (!env.EXECUTION_META) return;
  await env.EXECUTION_META.put(
    `pending-workflow:${workflow.id}`,
    JSON.stringify({ workflow, queuedAt: new Date().toISOString() }),
    { expirationTtl: 604800 }
  );
}

async function storeWorkflowActivation(
  workflowId: string,
  active: boolean,
  env: OrchestratorEnv
): Promise<void> {
  if (!env.EXECUTION_META) return;
  await env.EXECUTION_META.put(
    `workflow-active:${workflowId}`,
    JSON.stringify({ active, updatedAt: new Date().toISOString() }),
    { expirationTtl: 604800 }
  );
}
