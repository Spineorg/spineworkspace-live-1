/**
 * Base Provider Client — Abstract base for all model providers
 */

import type {
  ModelProviderConfig,
  ModelEntry,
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

export abstract class BaseProviderClient {
  protected config: ModelProviderConfig;
  protected model: ModelEntry;

  constructor(config: ModelProviderConfig, model: ModelEntry) {
    this.config = config;
    this.model = model;
  }

  getModel(): ModelEntry {
    return this.model;
  }

  getConfig(): ModelProviderConfig {
    return this.config;
  }

  /** Build headers for requests */
  protected buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.config.headers,
    };

    if (this.config.apiKey) {
      headers["Authorization"] = `Bearer ${this.config.apiKey}`;
    }

    if (this.config.organization) {
      headers["OpenAI-Organization"] = this.config.organization;
    }

    return headers;
  }

  /** Build full URL for endpoint */
  protected buildUrl(path: string): string {
    const base = this.config.endpoint.replace(/\/$/, "");
    return `${base}${path.startsWith("/") ? path : `/${path}`}`;
  }

  /** Make HTTP request with timeout */
  protected async request(
    method: string,
    path: string,
    body?: unknown,
    options?: { stream?: boolean; timeoutMs?: number }
  ): Promise<Response> {
    const timeoutMs = options?.timeoutMs || this.config.timeoutMs || 120000;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(this.buildUrl(path), {
        method,
        headers: this.buildHeaders(),
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // ─── Abstract Methods (must be implemented by subclasses) ────────────────

  abstract chatCompletion(_request: ChatCompletionRequest): Promise<ChatCompletionResponse>;

  abstract chatCompletionStream(
    _request: ChatCompletionRequest
  ): Promise<ReadableStream<ChatCompletionChunk>>;

  abstract embeddings(_request: EmbeddingRequest): Promise<EmbeddingResponse>;

  // ─── Optional Methods ────────────────────────────────────────────────────

  /** Generate images (default: not supported) */
  async generateImages(_request: ImageGenerationRequest): Promise<ImageGenerationResponse> {
    throw new Error(`${this.config.type} provider does not support image generation`);
  }

  /** Transcribe audio (default: not supported) */
  async transcribeAudio(_request: AudioTranscriptionRequest): Promise<AudioResponse> {
    throw new Error(`${this.config.type} provider does not support audio transcription`);
  }

  /** Translate audio (default: not supported) */
  async translateAudio(_request: AudioTranslationRequest): Promise<AudioResponse> {
    throw new Error(`${this.config.type} provider does not support audio translation`);
  }

  /** Health check */
  async healthCheck(): Promise<{ healthy: boolean; latencyMs?: number; error?: string }> {
    try {
      const start = Date.now();
      // Try a minimal request
      await this.request("GET", "/models", undefined, { timeoutMs: 5000 });
      return { healthy: true, latencyMs: Date.now() - start };
    } catch (error) {
      return {
        healthy: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
