/**
 * Cloudflare Workers custom spans for agent tracing.
 *
 * This service is a "custom harness" under the Cloudflare agent-setup tracing
 * contract (no Flue / no wired AI SDK): each agent turn opens one
 * `invoke_agent` span that nests `chat` spans around model invocations.
 * `execute_tool` / `tool_approval` helpers are provided for tool surfaces.
 *
 * Payload attributes follow the repo's chosen recording mode ("messages +
 * tool payloads"): gen_ai.input.messages, gen_ai.output.messages,
 * gen_ai.system_instructions, gen_ai.tool.call.arguments,
 * gen_ai.tool.call.result. Credential-shaped keys are redacted before a
 * payload is recorded.
 */

import { tracing } from "cloudflare:workers";

/** Structural subset of the Workers Span type, so callers don't depend on a specific workers-types release. */
export interface TracedSpan {
  readonly isTraced: boolean;
  setAttribute(key: string, value: string | number | boolean | undefined): void;
}

export interface AgentTurnIdentity {
  /** gen_ai.agent.name */
  name: string;
  /** gen_ai.agent.id (defaults to name) */
  id?: string;
  /** gen_ai.conversation.id */
  conversationId?: string;
  tenantId?: string;
  userId?: string;
}

const MAX_PAYLOAD_ATTR_CHARS = 8192;
const CREDENTIAL_KEY =
  /(api[_-]?key|authorization|auth[_-]?token|\btoken\b|secret|password|credential|bearer)/i;

/** Recursively blank out credential-shaped values so they never reach telemetry. */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = CREDENTIAL_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Serialize a payload attribute onto the span; never throws, skips work when unsampled. */
function setPayloadAttr(span: TracedSpan, key: string, value: unknown): void {
  if (!span.isTraced || value === undefined || value === null) return;
  try {
    let serialized = JSON.stringify(redact(value));
    if (serialized === undefined) return;
    if (serialized.length > MAX_PAYLOAD_ATTR_CHARS) {
      serialized = `${serialized.slice(0, MAX_PAYLOAD_ATTR_CHARS)}…[truncated]`;
    }
    span.setAttribute(key, serialized);
  } catch {
    /* payload serialization must never break the turn */
  }
}

/**
 * Wrap one agent turn in an `invoke_agent` span. Nested chat/tool spans attach
 * automatically via the Workers async context.
 */
export async function withAgentTurn<T>(
  identity: AgentTurnIdentity,
  input: { messages?: unknown; systemInstructions?: unknown },
  fn: () => Promise<T>,
  extractOutput?: (result: T) => unknown
): Promise<T> {
  return tracing.enterSpan("invoke_agent", async (span) => {
    span.setAttribute("gen_ai.operation.name", "invoke_agent");
    span.setAttribute("gen_ai.agent.name", identity.name);
    span.setAttribute("gen_ai.agent.id", identity.id ?? identity.name);
    span.setAttribute("gen_ai.conversation.id", identity.conversationId ?? "unknown");
    if (identity.tenantId) span.setAttribute("iw.tenant.id", identity.tenantId);
    if (identity.userId) span.setAttribute("iw.user.id", identity.userId);

    setPayloadAttr(span, "gen_ai.system_instructions", input.systemInstructions);
    setPayloadAttr(span, "gen_ai.input.messages", input.messages);

    const result = await fn();
    if (extractOutput) setPayloadAttr(span, "gen_ai.output.messages", extractOutput(result));
    return result;
  });
}

/** Wrap a single model invocation in a `chat` span. */
export async function withChat<T>(
  meta: { model: string; provider?: string; messages?: unknown; systemInstructions?: unknown },
  fn: () => Promise<T>,
  extractOutput?: (result: T) => unknown
): Promise<T> {
  return tracing.enterSpan("chat", async (span) => {
    span.setAttribute("gen_ai.operation.name", "chat");
    span.setAttribute("gen_ai.request.model", meta.model);
    if (meta.provider) span.setAttribute("gen_ai.provider.name", meta.provider);

    setPayloadAttr(span, "gen_ai.system_instructions", meta.systemInstructions);
    setPayloadAttr(span, "gen_ai.input.messages", meta.messages);

    const result = await fn();
    if (extractOutput) setPayloadAttr(span, "gen_ai.output.messages", extractOutput(result));
    return result;
  });
}

/** Wrap one governed tool execution in an `execute_tool` span. */
export async function withToolCall<T>(
  meta: { name: string; args?: unknown },
  fn: () => Promise<T>,
  extractResult?: (result: T) => unknown
): Promise<T> {
  return tracing.enterSpan("execute_tool", async (span) => {
    span.setAttribute("gen_ai.operation.name", "execute_tool");
    span.setAttribute("gen_ai.tool.name", meta.name);
    setPayloadAttr(span, "gen_ai.tool.call.arguments", meta.args);

    const result = await fn();
    if (extractResult) setPayloadAttr(span, "gen_ai.tool.call.result", extractResult(result));
    return result;
  });
}

/** Wrap a human approval decision on a proposed action in a `tool_approval` span. */
export async function withToolApproval<T>(
  meta: { name: string; approved: boolean; approver?: string },
  fn: () => Promise<T>
): Promise<T> {
  return tracing.enterSpan("tool_approval", async (span) => {
    span.setAttribute("gen_ai.operation.name", "tool_approval");
    span.setAttribute("gen_ai.tool.name", meta.name);
    span.setAttribute("iw.approval.decision", meta.approved ? "approved" : "rejected");
    if (meta.approver) span.setAttribute("iw.approval.approver", meta.approver);
    return fn();
  });
}
