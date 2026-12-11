/**
 * OmniRoute binding for the Tool Runtime Port (canon v2 § 21, GATE-13).
 *
 * This file is the ONLY place where the port meets OmniRoute specifics. It
 * lives inside the adapter boundary (packages/model-gateway), so swapping
 * OmniRoute for a direct runtime adapter is a change to this file alone —
 * no canonical contract moves.
 */
import { omniRouter, createToolCall, createAgentIdentity } from "@spineworkspace/omni-router";
import type {
  ToolInvocationRequest,
  ToolInvocationResult,
  ToolRuntimePort,
} from "./tool-runtime-port";

export class ToolRuntimeAdapter implements ToolRuntimePort {
  async invoke(request: ToolInvocationRequest): Promise<ToolInvocationResult> {
    const caller = createAgentIdentity(request.caller.agentId, request.caller.userId, {
      tenantId: request.caller.tenantId,
    });
    const call = createToolCall(request.tool.name, request.args, caller);
    const result = await omniRouter.execute(call);

    if (result.success) {
      return { ok: true, result: result.data };
    }
    return {
      ok: false,
      error: {
        code: result.error?.code ?? "tool_execution_failed",
        message: result.error?.message ?? "Tool execution failed",
      },
    };
  }
}
