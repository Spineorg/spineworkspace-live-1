/**
 * Hugging Face Provider Client
 *
 * Implements Hugging Face Inference Providers.
 *
 * Hugging Face's current chat API is OpenAI-compatible:
 * https://router.huggingface.co/v1/chat/completions
 *
 * The former `api-inference.huggingface.co/models/...` path is retained only
 * for legacy task endpoints and returns 404 for these chat requests.
 */

import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionChunk,
  EmbeddingRequest,
  EmbeddingResponse,
} from "../types";
import { BaseProviderClient } from "./base";

export class HuggingFaceClient extends BaseProviderClient {
  async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await fetch(`${this.getRouterEndpoint()}/chat/completions`, {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify({
        ...request,
        model: this.model.providerModelId,
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`HF chat completion failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    return response.json() as Promise<ChatCompletionResponse>;
  }

  async chatCompletionStream(
    request: ChatCompletionRequest
  ): Promise<ReadableStream<ChatCompletionChunk>> {
    const response = await fetch(`${this.getRouterEndpoint()}/chat/completions`, {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify({
        ...request,
        model: this.model.providerModelId,
        stream: true,
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`HF stream failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    if (!response.body) {
      throw new Error("No response body for stream");
    }

    // The router emits standard OpenAI SSE, so preserve it for callers.
    return response.body as unknown as ReadableStream<ChatCompletionChunk>;
  }

  async embeddings(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const modelId = this.model.providerModelId;
    const input = Array.isArray(request.input) ? request.input : [request.input];

    const response = await fetch(`${this.config.endpoint}/pipeline/feature-extraction/${modelId}`, {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify({ inputs: input }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`HF embeddings failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    const embeddings = (await response.json()) as number[][];

    return {
      object: "list",
      data: embeddings.map((embedding, index) => ({
        object: "embedding",
        index,
        embedding,
      })),
      model: request.model,
      usage: {
        prompt_tokens: input.reduce((sum, text) => sum + text.length / 4, 0), // rough estimate
        total_tokens: input.reduce((sum, text) => sum + text.length / 4, 0),
      },
    };
  }

  private getRouterEndpoint(): string {
    const configured = (this.config.endpoint || "").replace(/\/+$/, "");
    if (!configured || configured.includes("api-inference.huggingface.co")) {
      return "https://router.huggingface.co/v1";
    }
    return configured.endsWith("/v1") ? configured : `${configured}/v1`;
  }
}
