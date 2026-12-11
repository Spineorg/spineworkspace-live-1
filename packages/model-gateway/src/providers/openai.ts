/**
 * OpenAI Provider Client
 *
 * Implements OpenAI API for GPT models
 * Endpoint: https://api.openai.com/v1
 */

import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatCompletionChunk,
  EmbeddingRequest,
  EmbeddingResponse,
  ImageGenerationRequest,
  ImageGenerationResponse,
  AudioTranscriptionRequest,
  AudioTranslationRequest,
  AudioResponse,
} from "../types";
import { BaseProviderClient } from "./base";

export class OpenAIClient extends BaseProviderClient {
  async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const response = await this.request("POST", "/chat/completions", request);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(
        `OpenAI chat completion failed: ${response.status} - ${JSON.stringify(error)}`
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
      throw new Error(`OpenAI stream failed: ${response.status} - ${JSON.stringify(error)}`);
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
      throw new Error(`OpenAI embeddings failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    return response.json() as Promise<EmbeddingResponse>;
  }

  async generateImages(request: ImageGenerationRequest): Promise<ImageGenerationResponse> {
    const response = await this.request("POST", "/images/generations", request);

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(
        `OpenAI image generation failed: ${response.status} - ${JSON.stringify(error)}`
      );
    }

    return response.json() as Promise<ImageGenerationResponse>;
  }

  async transcribeAudio(request: AudioTranscriptionRequest): Promise<AudioResponse> {
    const formData = new FormData();
    formData.append("file", request.file);
    formData.append("model", request.model);
    if (request.language) formData.append("language", request.language);
    if (request.prompt) formData.append("prompt", request.prompt);
    if (request.response_format) formData.append("response_format", request.response_format);
    if (request.temperature !== undefined)
      formData.append("temperature", String(request.temperature));
    if (request.timestamp_granularities) {
      formData.append("timestamp_granularities[]", request.timestamp_granularities[0]);
    }

    const response = await fetch(this.buildUrl("/audio/transcriptions"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        ...(this.config.organization && { "OpenAI-Organization": this.config.organization }),
        ...this.config.headers,
      },
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`OpenAI transcription failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    return response.json() as Promise<AudioResponse>;
  }

  async translateAudio(request: AudioTranslationRequest): Promise<AudioResponse> {
    const formData = new FormData();
    formData.append("file", request.file);
    formData.append("model", request.model);
    if (request.prompt) formData.append("prompt", request.prompt);
    if (request.response_format) formData.append("response_format", request.response_format);
    if (request.temperature !== undefined)
      formData.append("temperature", String(request.temperature));

    const response = await fetch(this.buildUrl("/audio/translations"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        ...(this.config.organization && { "OpenAI-Organization": this.config.organization }),
        ...this.config.headers,
      },
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}) as Record<string, unknown>);
      throw new Error(`OpenAI translation failed: ${response.status} - ${JSON.stringify(error)}`);
    }

    return response.json() as Promise<AudioResponse>;
  }

  /** List available models from OpenAI */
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
