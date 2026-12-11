/**
 * Spine-facing AI routing — ModelRequest → ModelGateway → ModelResponse only.
 */

import type { ModelGateway, ModelRequest, ModelResponse, ModelTier } from "@spineworkspace/contracts/infrastructure";

export type AIRequest = ModelRequest & {
  /** @deprecated use useRetrieval */
  useRAG?: boolean;
};

export type AIResponse = ModelResponse;

function toModelRequest(request: AIRequest): ModelRequest {
  const { useRAG, ...rest } = request;
  return {
    ...rest,
    useRetrieval: rest.useRetrieval ?? useRAG,
  };
}

export async function routeAI(request: AIRequest, gateway: ModelGateway): Promise<AIResponse> {
  return gateway.generate(toModelRequest(request));
}

export const AIPrompts = {
  morningBrief: (signals: number, tasks: number) => ({
    systemPrompt: "You are a system status monitor. Generate concise, actionable summaries.",
    prompt: `Generate a morning brief (3 sentences):
- System health status
- ${signals} pending signals requiring attention
- ${tasks} tasks in the queue
Focus on what needs immediate action.`,
    maxTokens: 300,
    tier: "fast" as ModelTier,
  }),

  signalAnalysis: (signal: unknown) => ({
    systemPrompt: "You are a signal analyzer. Evaluate urgency, impact, and recommended actions.",
    prompt: `Analyze this signal and provide: severity (low/medium/high/critical), impact assessment, recommended action, and confidence level.\n\nSignal: ${JSON.stringify(signal)}`,
    maxTokens: 500,
    tier: "balanced" as ModelTier,
  }),

  criticalDecision: (context: unknown) => ({
    systemPrompt:
      "You are a decision support system. Use multi-model deliberation to evaluate options.",
    prompt: `Critical decision required. Context: ${JSON.stringify(context)}\n\nProvide: recommended action, risks, alternatives, and confidence level. Use deliberation.`,
    maxTokens: 1000,
    tier: "critical" as ModelTier,
  }),
};
