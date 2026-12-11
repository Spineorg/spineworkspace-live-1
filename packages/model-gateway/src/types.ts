/**
 * Model Gateway — Core Types
 *
 * Provider-agnostic model routing layer.
 * Routes chat/completions to llama.cpp, Hugging Face, OpenAI, or any OpenAI-compatible provider.
 */

// ─── Provider Types ────────────────────────────────────────────────────────

export type ModelProviderType = "llamacpp" | "huggingface" | "openai" | "openai-compatible";

export interface ModelProviderConfig {
  /** Unique provider identifier */
  id: string;
  /** Human-readable name */
  name: string;
  /** Provider type */
  type: ModelProviderType;
  /** Base API endpoint (e.g., "http://127.0.0.1:8080/v1", "https://api.openai.com/v1") */
  endpoint: string;
  /** API key (for HF, OpenAI, or custom providers) */
  apiKey?: string;
  /** Organization ID (for OpenAI) */
  organization?: string;
  /** Custom headers */
  headers?: Record<string, string>;
  /** Request timeout in ms */
  timeoutMs?: number;
  /** Whether this provider is enabled */
  enabled: boolean;
  /** Display order in model selector */
  displayOrder?: number;
}

// ─── Model Registry ────────────────────────────────────────────────────────

export interface ModelEntry {
  /** Unique model identifier (e.g., "llama-3.1-8b-local") */
  id: string;
  /** Display name (e.g., "Llama 3.1 8B Local") */
  name: string;
  /** Provider this model belongs to */
  providerId: string;
  /** Model ID as known by the provider (e.g., "llama-3.1-8b", "gpt-4o") */
  providerModelId: string;
  /** Model capabilities */
  capabilities: ModelCapability[];
  /** Context window size */
  contextWindow?: number;
  /** Max output tokens */
  maxOutputTokens?: number;
  /** Whether model supports streaming */
  supportsStreaming: boolean;
  /** Whether model supports tools/function calling */
  supportsTools: boolean;
  /** Whether model supports vision/images */
  supportsVision: boolean;
  /** Model metadata */
  metadata?: Record<string, unknown>;
}

export type ModelCapability = "chat" | "completions" | "embeddings" | "images" | "audio" | "vision";

export interface ModelRegistry {
  providers: Map<string, ModelProviderConfig>;
  models: Map<string, ModelEntry>;

  // Provider management
  registerProvider(_config: ModelProviderConfig): void;
  unregisterProvider(_providerId: string): boolean;
  getProvider(_providerId: string): ModelProviderConfig | undefined;
  listProviders(): ModelProviderConfig[];
  listEnabledProviders(): ModelProviderConfig[];

  // Model management
  registerModel(_model: ModelEntry): void;
  unregisterModel(_modelId: string): boolean;
  getModel(_modelId: string): ModelEntry | undefined;
  listModels(): ModelEntry[];
  listModelsByProvider(_providerId: string): ModelEntry[];
  listModelsByCapability(_capability: ModelCapability): ModelEntry[];
}

// ─── Chat Completion Types (OpenAI-compatible) ────────────────────────────

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ChatMessageContent[];
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export type ChatMessageContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  n?: number;
  stream?: boolean;
  stop?: string | string[];
  max_tokens?: number;
  max_completion_tokens?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  logit_bias?: Record<string, number>;
  user?: string;
  tools?: ChatTool[];
  tool_choice?: "none" | "auto" | { type: "function"; function: { name: string } };
  response_format?: {
    type: "text" | "json_object" | "json_schema";
    json_schema?: Record<string, unknown>;
  };
  seed?: number;
}

export interface ChatCompletionChoice {
  index: number;
  message: ChatMessage;
  finish_reason: "stop" | "length" | "tool_calls" | "content_filter" | null;
  logprobs?: unknown;
}

export interface ChatCompletionUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
}

export interface ChatCompletionResponse {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage: ChatCompletionUsage;
  system_fingerprint?: string;
}

// ─── Streaming Types ──────────────────────────────────────────────────────

export interface ChatCompletionChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: ChatCompletionChunkChoice[];
  system_fingerprint?: string;
}

export interface ChatCompletionChunkChoice {
  index: number;
  delta: Partial<ChatMessage>;
  finish_reason: "stop" | "length" | "tool_calls" | "content_filter" | null;
  logprobs?: unknown;
}

// ─── Embeddings ────────────────────────────────────────────────────────────

export interface EmbeddingRequest {
  model: string;
  input: string | string[];
  encoding_format?: "float" | "base64";
  dimensions?: number;
  user?: string;
}

export interface EmbeddingResponse {
  object: "list";
  data: Array<{
    object: "embedding";
    index: number;
    embedding: number[];
  }>;
  model: string;
  usage: {
    prompt_tokens: number;
    total_tokens: number;
  };
}

// ─── Images ────────────────────────────────────────────────────────────────

export interface ImageGenerationRequest {
  model: string;
  prompt: string;
  n?: number;
  size?: "256x256" | "512x512" | "1024x1024" | "1792x1024" | "1024x1792";
  quality?: "standard" | "hd";
  style?: "vivid" | "natural";
  response_format?: "url" | "b64_json";
  user?: string;
}

export interface ImageGenerationResponse {
  created: number;
  data: Array<{
    url?: string;
    b64_json?: string;
    revised_prompt?: string;
  }>;
}

// ─── Audio ────────────────────────────────────────────────────────────────

export interface AudioTranscriptionRequest {
  model: string;
  file: File | Blob;
  language?: string;
  prompt?: string;
  response_format?: "json" | "text" | "srt" | "verbose_json" | "vtt";
  temperature?: number;
  timestamp_granularities?: Array<"word" | "segment">;
}

export interface AudioTranslationRequest {
  model: string;
  file: File | Blob;
  prompt?: string;
  response_format?: "json" | "text" | "srt" | "verbose_json" | "vtt";
  temperature?: number;
}

export interface AudioResponse {
  text: string;
  language?: string;
  duration?: number;
  words?: Array<{ word: string; start: number; end: number }>;
}

// ─── Model Gateway API ────────────────────────────────────────────────────

export interface ModelGatewayConfig {
  /** Default provider to use when none specified */
  defaultProvider?: string;
  /** Default model to use when none specified */
  defaultModel?: string;
  /** Enable request/response logging */
  enableLogging?: boolean;
  /** Request timeout (ms) */
  requestTimeoutMs?: number;
  /** Enable caching */
  enableCaching?: boolean;
  /** Cache TTL (ms) */
  cacheTtlMs?: number;
}

export interface ModelGatewayStats {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  byProvider: Record<string, { requests: number; errors: number; avgLatencyMs: number }>;
  byModel: Record<string, { requests: number; errors: number; avgLatencyMs: number }>;
  activeRequests: number;
}

// ─── Error Types ──────────────────────────────────────────────────────────

export interface ModelGatewayError {
  code: string;
  message: string;
  provider?: string;
  model?: string;
  statusCode?: number;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export class ModelGatewayException extends Error {
  public readonly error: ModelGatewayError;

  constructor(error: ModelGatewayError) {
    super(error.message);
    this.name = "ModelGatewayException";
    this.error = error;
  }
}
