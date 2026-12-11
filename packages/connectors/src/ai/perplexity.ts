import axios, { AxiosInstance } from "axios";
import {
  BaseConnector,
  ConnectorConfig,
  ConnectorError,
  ConnectorMetadata,
} from "@spineworkspace/connector-contracts";

// ============================================================================
// Perplexity Connector — Perplexity API (OpenAI-compatible)
// ============================================================================

export interface PerplexityConfig extends ConnectorConfig {
  apiKey: string;
  baseUrl?: string;
}

export interface PerplexityMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface PerplexityChatCompletionParams {
  model: string;
  messages: PerplexityMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stream?: boolean;
  search_domain_filter?: string[];
  return_citations?: boolean;
  search_recency_filter?: "month" | "week" | "day" | "hour";
}

export interface PerplexityChatCompletion {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: PerplexityMessage;
    finish_reason: "stop" | "length";
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  citations?: string[];
}

export class PerplexityConnector extends BaseConnector {
  private client: AxiosInstance;
  protected override config: PerplexityConfig;

  constructor(config: PerplexityConfig) {
    super(config);
    this.config = config;

    this.client = axios.create({
      baseURL: config.baseUrl || "https://api.perplexity.ai",
      timeout: 120000,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
    });

    this.client.interceptors.response.use(
      (response) => response,
      (error) => {
        const status = error.response?.status;
        const msg = error.response?.data?.error?.message || error.message;
        if (status === 401) throw new ConnectorError("Invalid Perplexity API key", error);
        if (status === 429)
          throw new ConnectorError(`Perplexity rate limit exceeded: ${msg}`, error);
        if (status === 400) throw new ConnectorError(`Perplexity bad request: ${msg}`, error);
        if (status === 404)
          throw new ConnectorError(`Perplexity resource not found: ${msg}`, error);
        if (status === 500 || status === 503)
          throw new ConnectorError(`Perplexity server error: ${msg}`, error);
        throw new ConnectorError(`Perplexity API error: ${msg}`, error);
      }
    );
  }

  getMetadata(): ConnectorMetadata {
    return {
      id: "perplexity",
      name: "Perplexity",
      version: "1.0.0",
      apiVersion: "v1",
      capabilities: { sync: false, webhooks: false },
    };
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.createChatCompletion({
        model: "pplx-7b-online",
        messages: [{ role: "user", content: "test" }],
        max_tokens: 10,
      });
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Chat Completions (with search capability)
  // ---------------------------------------------------------------------------
  async createChatCompletion(
    params: PerplexityChatCompletionParams
  ): Promise<PerplexityChatCompletion> {
    try {
      const response = await this.client.post("/chat/completions", {
        ...params,
        stream: false,
      });
      return response.data;
    } catch (error) {
      throw new ConnectorError("Failed to create chat completion with Perplexity", error);
    }
  }

  async *streamChatCompletion(params: PerplexityChatCompletionParams): AsyncGenerator<
    {
      id: string;
      choices: Array<{
        delta: Partial<PerplexityMessage>;
        finish_reason: string | null;
        index: number;
      }>;
    },
    void,
    undefined
  > {
    try {
      const response = await this.client.post(
        "/chat/completions",
        { ...params, stream: true },
        { responseType: "stream" }
      );
      const stream = response.data;
      let buffer = "";

      for await (const chunk of stream) {
        buffer += chunk.toString();
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;
          const data = trimmed.slice(6);
          if (data === "[DONE]") return;
          try {
            yield JSON.parse(data);
          } catch {
            // Skip malformed SSE lines
          }
        }
      }
    } catch (error) {
      throw new ConnectorError("Failed to stream chat completion with Perplexity", error);
    }
  }

  // ---------------------------------------------------------------------------
  // Online Search integration
  // ---------------------------------------------------------------------------
  async searchAndChat(
    query: string,
    searchDomainFilter?: string[],
    recencyFilter?: "month" | "week" | "day" | "hour"
  ): Promise<PerplexityChatCompletion> {
    try {
      return await this.createChatCompletion({
        model: "pplx-7b-online",
        messages: [{ role: "user", content: query }],
        max_tokens: 2000,
        search_domain_filter: searchDomainFilter,
        search_recency_filter: recencyFilter,
        return_citations: true,
      });
    } catch (error) {
      throw new ConnectorError("Failed to perform search and chat with Perplexity", error);
    }
  }

  // ---------------------------------------------------------------------------
  // Available models
  // ---------------------------------------------------------------------------
  getAvailableModels(): string[] {
    return [
      "pplx-7b-online",
      "pplx-70b-online",
      "pplx-7b-chat",
      "pplx-70b-chat",
      "llama-2-70b-chat",
      "sonar-small-chat",
      "sonar-small-online",
      "sonar-medium-chat",
      "sonar-medium-online",
    ];
  }

  estimateTokens(text: string): number {
    // Rough estimate: ~4 chars per token
    return Math.ceil(text.length / 4);
  }
}

export function createPerplexityConnector(config: PerplexityConfig): PerplexityConnector {
  return new PerplexityConnector(config);
}
