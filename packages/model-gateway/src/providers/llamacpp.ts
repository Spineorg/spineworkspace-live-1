/**
 * Llama.cpp Provider Client
 *
 * Implements OpenAI-compatible API for local llama.cpp server
 * Endpoint: http://127.0.0.1:8080/v1
 */

import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionChunk,
  EmbeddingRequest,
  EmbeddingResponse,
} from "../types";
import { BaseProviderClient } from "./base";

export class LlamaCppClient extends BaseProviderClient {
  async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await this.request("POST", "/chat/completions", request);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(
        `Llama.cpp chat completion failed: ${response.status} - ${JSON.stringify(error)}`
      );
    }

    return response.json() as Promise<ChatCompletionResponse>;
  }

  async chatCompletionStream(
    request: ChatCompletionRequest
  ): Promise<ReadableStream<ChatCompletionChunk>> {
    const streamRequest = { ...request, stream: true };
    const response = await this.request("POST", "/chat/completions", streamRequest);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`Llama.cpp stream failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    if (!response.body) {
      throw new Error("No response body for stream");
    }

    return response.body as unknown as ReadableStream<ChatCompletionChunk>;
  }

  async embeddings(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const response = await this.request("POST", "/embeddings", request);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`Llama.cpp embeddings failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    return response.json() as Promise<EmbeddingResponse>;
  }

  /** List available models from llama.cpp */
  async listModels(): Promise<Array<{ id: string; object: string; owned_by: string }>> {
    const response = await this.request("GET", "/models");

    if (!response.ok) {
      throw new Error(`Failed to list models: ${response.status}`);
    }

    const data = (await response.json()) as {
      data: Array<{ id: string; object: string; owned_by: string }>;
    };
    return data.data;
  }
}
