/**
 * AI SDK execution substrate for SpineWorkspace — REAL IMPLEMENTATION.
 *
 * Boundaries:
 * - AI SDK = agent execution, model abstraction, tool orchestration, streaming.
 * - SpineWorkspace = Spine, governance, connectors, approvals, audit, memory.
 *
 * This adapter connects AI SDK to OmniRoute as the execution gateway.
 * OmniRoute holds provider credentials, health, fallback, and routing.
 * AI SDK provides generateText/streamText/tool calling/agent primitives.
 */

import {
  generateText,
  streamText,
  stepCountIs,
  type Tool,
  type LanguageModel,
  type StopCondition,
  type ToolSet,
  type LanguageModelUsage,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";

// ─── Types ────────────────────────────────────────────────────────────────

export interface AIProviderConfig {
  /** OmniRoute or compatible base URL */
  baseURL?: string;
  /** API key (OmniRoute token) */
  apiKey?: string;
  /** Default model ID */
  defaultModelId?: string;
}

export interface ModelMessageLike {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionOptions {
  maxTokens?: number;
  temperature?: number;
  tools?: Record<string, Tool>;
  maxSteps?: number;
  stopWhen?: StopCondition<ToolSet>;
}

export interface CompletionResult {
  text: string;
  model: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  toolCalls?: Array<{
    toolName: string;
    args: Record<string, unknown>;
    result?: unknown;
  }>;
  finishReason?: string;
  steps?: number;
}

function reportedUsage(usage: LanguageModelUsage): CompletionResult["usage"] {
  if (
    typeof usage.inputTokens !== "number" ||
    typeof usage.outputTokens !== "number" ||
    typeof usage.totalTokens !== "number"
  )
    return undefined;
  return {
    promptTokens: usage.inputTokens,
    completionTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
  };
}

export interface StreamOptions extends CompletionOptions {
  onFinish?: (text: string) => void;
}

/**
 * Minimal chat-model contract the runtime depends on: a callable that takes a
 * model id and returns an object able to generate text from a message list.
 * Stub providers and real SDK-backed models both satisfy this shape.
 */
export interface AISDKChatModel {
  generateText(input: { messages: ModelMessageLike[] }): Promise<{ text: string }>;
}

export type AISDKProvider = (modelId: string) => AISDKChatModel;

// ─── Provider Factory ─────────────────────────────────────────────────────

/**
 * Create an AI SDK provider backed by OmniRoute.
 * OmniRoute exposes an OpenAI-compatible endpoint, so we use @ai-sdk/openai.
 */
export function createOmniRouteAIProvider(config: AIProviderConfig = {}) {
  const baseURL = config.baseURL || process.env.OMNIROUTE_BASE_URL || "http://127.0.0.1:20128/v1";

  const apiKey = config.apiKey || process.env.OMNIROUTE_API_KEY || "omniroute";

  return createOpenAI({
    baseURL,
    apiKey,
    headers: {
      "User-Agent": "spineworkspace-agent-runtime/1.0",
    },
  });
}

/** Default OmniRoute provider */
const defaultProvider = createOmniRouteAIProvider();

/**
 * Get a model reference from OmniRoute.
 * Usage: const model = getModel('glm-5.3-flash')
 */
export function getModel(modelId: string, config?: AIProviderConfig): LanguageModel {
  if (config) {
    return createOmniRouteAIProvider(config).chat(modelId);
  }
  return defaultProvider.chat(modelId);
}

// ─── Adapter Class ────────────────────────────────────────────────────────

export class AISDKAdapter {
  private provider: ReturnType<typeof createOmniRouteAIProvider>;
  private defaultModelId: string;

  constructor(config: AIProviderConfig = {}) {
    this.provider = createOmniRouteAIProvider(config);
    this.defaultModelId = config.defaultModelId || "auto/best-free";
  }

  /**
   * Generate text (non-streaming).
   */
  async complete(
    messages: ModelMessageLike[],
    options: CompletionOptions = {}
  ): Promise<CompletionResult> {
    const modelId = this.defaultModelId;
    const systemMsg = messages.find((m) => m.role === "system");
    const otherMsgs = messages.filter((m) => m.role !== "system");

    const result = await generateText({
      model: this.provider.chat(modelId),
      system: systemMsg?.content,
      messages: otherMsgs.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      maxOutputTokens: options.maxTokens ?? 2000,
      temperature: options.temperature,
      tools: options.tools,
      stopWhen: options.stopWhen
        ? [stepCountIs(options.maxSteps ?? 10), options.stopWhen]
        : stepCountIs(options.maxSteps ?? 10),
    });

    return {
      text: result.text,
      model: modelId,
      usage: reportedUsage(result.totalUsage),
      toolCalls: result.steps?.flatMap((step) =>
        (step.toolCalls || []).map((tc) => {
          const toolResults = (step.toolResults || []) as Array<{
            toolCallId: string;
            output?: unknown;
          }>;
          return {
            toolName: tc.toolName,
            args: tc.input as Record<string, unknown>,
            result: toolResults.find((tr) => tr.toolCallId === tc.toolCallId)?.output,
          };
        })
      ),
      finishReason: result.finishReason,
      steps: result.steps?.length,
    };
  }

  /**
   * Stream text.
   */
  async *stream(
    messages: ModelMessageLike[],
    options: StreamOptions = {}
  ): AsyncGenerator<string, void, unknown> {
    const modelId = this.defaultModelId;
    const systemMsg = messages.find((m) => m.role === "system");
    const otherMsgs = messages.filter((m) => m.role !== "system");

    const result = streamText({
      model: this.provider.chat(modelId),
      system: systemMsg?.content,
      messages: otherMsgs.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      maxOutputTokens: options.maxTokens ?? 2000,
      tools: options.tools,
      stopWhen: options.stopWhen
        ? [stepCountIs(options.maxSteps ?? 10), options.stopWhen]
        : stepCountIs(options.maxSteps ?? 10),
      onFinish: options.onFinish ? ({ text }) => options.onFinish!(text) : undefined,
    });

    for await (const chunk of result.textStream) {
      yield chunk;
    }
  }

  /**
   * Generate with a specific model (for capability-routed requests).
   */
  async completeWithModel(
    modelId: string,
    messages: ModelMessageLike[],
    options: CompletionOptions = {}
  ): Promise<CompletionResult> {
    const systemMsg = messages.find((m) => m.role === "system");
    const otherMsgs = messages.filter((m) => m.role !== "system");

    const result = await generateText({
      model: this.provider.chat(modelId),
      system: systemMsg?.content,
      messages: otherMsgs.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      maxOutputTokens: options.maxTokens ?? 2000,
      temperature: options.temperature,
      tools: options.tools,
      stopWhen: options.stopWhen
        ? [stepCountIs(options.maxSteps ?? 10), options.stopWhen]
        : stepCountIs(options.maxSteps ?? 10),
    });

    return {
      text: result.text,
      model: modelId,
      usage: reportedUsage(result.totalUsage),
      finishReason: result.finishReason,
      steps: result.steps?.length,
    };
  }
}
