/**
 * AI SDK runtime substrate for SpineWorkspace.
 *
 * Responsible for:
 * 1. Loading provider/model config from env
 * 2. Building the AI SDK provider/adapter
 * 3. Registering tools from the capability registry
 * 4. Injecting the Continuity Bridge into every invocation
 * 5. Executing requests, supporting cancellation and streaming
 * 6. Returning structured responses
 * 7. Emitting correlation IDs and telemetry
 *
 * Operational truth remains in SpineWorkspace services; this file only owns
 * agent execution.
 */

import type { Env } from "./types";
import type { AISDKProvider, ModelMessageLike } from "./ai-sdk-adapter";
import { withAgentTurn, withChat } from "./tracing";

export interface CapabilityQueryLike {
  capability: string;
  version?: string;
}

export interface CapabilityResolutionLike {
  declaration: {
    name: string;
    version?: string;
    plane?: string;
    crossTenant?: boolean;
    machineClient?: boolean;
  };
  service: { id?: string; description?: string };
  targetBinding: string;
}

export type RegistryLike = {
  resolve(query: CapabilityQueryLike): CapabilityResolutionLike | null;
};

export interface RuntimeInvocationContext {
  tenantId: string;
  userId?: string;
  correlationId?: string;
  isMachineClient?: boolean;
  targetTenantId?: string;
}

export interface RuntimeInvocationRequest {
  agentId: string;
  messages: ModelMessageLike[];
  capabilities?: string[];
  modelId?: string;
  context?: RuntimeInvocationContext;
}

export interface RuntimeInvocationResult {
  status: "success" | "error";
  text?: string;
  error?: string;
  modelId?: string;
  durationMs: number;
  contextHits: number;
  capabilityResolutions: CapabilityResolutionLike[];
  correlationId?: string;
}

export class AISDKRuntime {
  private readonly provider: AISDKProvider;
  private readonly registry: RegistryLike;
  private correlationCounter: number;

  constructor(
    private readonly env: Env,
    private readonly options: {
      registry: RegistryLike;
      provider: AISDKProvider;
      defaultModelId?: string;
    }
  ) {
    this.registry = options.registry;
    this.provider = options.provider;
    this.correlationCounter = 0;
  }

  async invoke(request: RuntimeInvocationRequest): Promise<RuntimeInvocationResult> {
    const start = performance.now();
    const correlationId = this.newCorrelationId(request.context?.correlationId);
    const modelId = request.modelId || this.env.DEFAULT_CHAT_MODEL || "gpt-4o";

    // Agent-setup tracing contract: one invoke_agent span per turn, with the
    // chat span below nesting inside it via the Workers async context.
    return withAgentTurn(
      {
        name: request.agentId,
        conversationId: correlationId,
        tenantId: request.context?.tenantId,
        userId: request.context?.userId,
      },
      { messages: request.messages },
      async () => {
        const capabilityResolutions: CapabilityResolutionLike[] = [];
        for (const capabilityName of request.capabilities ?? []) {
          const resolution = this.registry.resolve({ capability: capabilityName });
          if (resolution) {
            capabilityResolutions.push(resolution);
          }
        }

        const systemPrompt = this.buildContinuitySystemPrompt(request);

        try {
          const result = await withChat(
            {
              model: modelId,
              messages: request.messages,
              systemInstructions: systemPrompt,
            },
            () =>
              this.provider(modelId).generateText({
                messages: [{ role: "system", content: systemPrompt }, ...request.messages],
              }),
            (r) => [{ role: "assistant", content: r.text }]
          );

          return {
            status: "success" as const,
            text: result.text,
            modelId,
            durationMs: Math.round(performance.now() - start),
            contextHits: capabilityResolutions.length,
            capabilityResolutions,
            correlationId,
          };
        } catch (error: any) {
          return {
            status: "error" as const,
            error: error?.message || "Agent invocation failed",
            modelId,
            durationMs: Math.round(performance.now() - start),
            contextHits: capabilityResolutions.length,
            capabilityResolutions,
            correlationId,
          };
        }
      },
      (r) => [
        {
          role: "assistant",
          content: r.status === "success" ? (r.text ?? "") : `error: ${r.error ?? "unknown"}`,
        },
      ]
    );
  }

  private newCorrelationId(parent?: string): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.correlationCounter += 1;
    return parent
      ? `${parent}:${stamp}:${this.correlationCounter}`
      : `${stamp}:${this.correlationCounter}`;
  }

  private buildContinuitySystemPrompt(request: RuntimeInvocationRequest): string {
    const parts = [
      "You are an SpineWorkspace agent operating under approved governance.",
      `Agent: ${request.agentId}`,
      request.context?.tenantId ? `Tenant: ${request.context.tenantId}` : null,
      request.context?.userId ? `User: ${request.context.userId}` : null,
      "Ground responses in injected continuity context only; do not invent canonical state.",
      "All capabilities are governed by plane, tenant, org, and client policy.",
    ];

    return parts.filter(Boolean).join("\n");
  }
}
