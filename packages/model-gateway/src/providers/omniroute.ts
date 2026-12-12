/**
 * OmniRoute Provider Client
 *
 * Routes through the OmniRoute gateway which holds provider credentials,
 * health checks, fallback, and multi-provider model routing.
 * OmniRoute exposes an OpenAI-compatible /v1/chat/completions endpoint.
 */

import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionChunk,
  EmbeddingRequest,
  EmbeddingResponse,
  ModelProviderConfig,
  ModelEntry,
} from "../types";
import { BaseProviderClient } from "./base";

export class OmniRouteClient extends BaseProviderClient {
  constructor(config: ModelProviderConfig, model: ModelEntry) {
    super(config, model);
  }

  async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await this.request("POST", "/chat/completions", request);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`OmniRoute failed: ${response.status} - ${JSON.stringify(error)}`);
    }
    return response.json() as Promise<ChatCompletionResponse>;
  }

  async chatCompletionStream(
    request: ChatCompletionRequest
  ): Promise<ReadableStream<ChatCompletionChunk>> {
    const streamRequest = { ...request, stream: true };
    const response = await this.request("POST", "/chat/completions", streamRequest);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`OmniRoute stream failed: ${response.status} - ${JSON.stringify(error)}`);
    }
    if (!response.body) throw new Error("No response body for stream");
    return response.body as unknown as ReadableStream<ChatCompletionChunk>;
  }

  async embeddings(request: EmbeddingRequest): Promise<EmbeddingResponse> {
    const response = await this.request("POST", "/embeddings", request);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`OmniRoute embeddings failed: ${response.status} - ${JSON.stringify(error)}`);
    }
    return response.json() as Promise<EmbeddingResponse>;
  }

  async listModels(): Promise<Array<{ id: string; object: string; owned_by: string }>> {
    const response = await this.request("GET", "/models");
    if (!response.ok) throw new Error(`Failed to list OmniRoute models: ${response.status}`);
    const data = (await response.json()) as {
      data: Array<{ id: string; object: string; owned_by: string }>;
    };
    return data.data;
  }
}
