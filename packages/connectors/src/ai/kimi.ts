import axios, { AxiosInstance } from "axios";
import {
  BaseConnector,
  ConnectorConfig,
  ConnectorError,
  ConnectorMetadata,
} from "@spineworkspace/connector-contracts";

// ============================================================================
// Kimi Connector — Kimi API (Moonshot AI)
// ============================================================================

export interface KimiConfig extends ConnectorConfig {
  apiKey: string;
  baseUrl?: string;
}

export interface KimiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface KimiChatCompletionParams {
  model: string;
  messages: KimiMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stream?: boolean;
}

export interface KimiChatCompletion {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: KimiMessage;
    finish_reason: "stop" | "length";
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export class KimiConnector extends BaseConnector {
  private client: AxiosInstance;
  protected override config: KimiConfig;

  constructor(config: KimiConfig) {
    super(config);
    this.config = config;

    this.client = axios.create({
      baseURL: config.baseUrl || "https://api.moonshot.cn/v1",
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
        if (status === 401) throw new ConnectorError("Invalid Kimi API key", error);
        if (status === 429) throw new ConnectorError(`Kimi rate limit exceeded: ${msg}`, error);
        if (status === 400) throw new ConnectorError(`Kimi bad request: ${msg}`, error);
        if (status === 404) throw new ConnectorError(`Kimi resource not found: ${msg}`, error);
        if (status === 500 || status === 503)
          throw new ConnectorError(`Kimi server error: ${msg}`, error);
        throw new ConnectorError(`Kimi API error: ${msg}`, error);
      }
    );
  }

  getMetadata(): ConnectorMetadata {
    return {
      id: "kimi",
      name: "Kimi",
      version: "1.0.0",
      apiVersion: "v1",
      capabilities: { sync: false, webhooks: false },
    };
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.createChatCompletion({
        model: "moonshot-v1-8k",
        messages: [{ role: "user", content: "test" }],
        max_tokens: 10,
      });
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Chat Completions (with support for long context windows)
  // ---------------------------------------------------------------------------
  async createChatCompletion(params: KimiChatCompletionParams): Promise<KimiChatCompletion> {
    try {
      const response = await this.client.post("/chat/completions", {
        ...params,
        stream: false,
      });
      return response.data;
    } catch (error) {
      throw new ConnectorError("Failed to create chat completion with Kimi", error);
    }
  }

  async *streamChatCompletion(params: KimiChatCompletionParams): AsyncGenerator<
    {
      id: string;
      choices: Array<{
        delta: Partial<KimiMessage>;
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
      throw new ConnectorError("Failed to stream chat completion with Kimi", error);
    }
  }

  // ---------------------------------------------------------------------------
  // Long context support methods
  // ---------------------------------------------------------------------------
  async createChatCompletionWithContext(
    messages: KimiMessage[],
    contextDocuments: string[],
    maxTokens: number = 8000
  ): Promise<KimiChatCompletion> {
    try {
      // Prepend context documents as system message
      const contextMessage: KimiMessage = {
        role: "system",
        content: `Context documents:\n${contextDocuments.join("\n---\n")}`,
      };

      return await this.createChatCompletion({
        model: "moonshot-v1-32k",
        messages: [contextMessage, ...messages],
        max_tokens: maxTokens,
        temperature: 0.7,
      });
    } catch (error) {
      throw new ConnectorError("Failed to create chat completion with context", error);
    }
  }

  // ---------------------------------------------------------------------------
  // Available models
  // ---------------------------------------------------------------------------
  getAvailableModels(): string[] {
    return ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k", "moonshot-v1-vision"];
  }

  // ---------------------------------------------------------------------------
  // Token counting and estimates
  // ---------------------------------------------------------------------------
  estimateTokens(text: string): number {
    // For Chinese text, typically 1 character ≈ 1 token
    // For English, ~4 characters ≈ 1 token
    // Mixed: estimate more conservatively
    const englishCount = (text.match(/[a-zA-Z]+/g) || []).join("").length;
    const chineseCount = (text.match(/[\u4e00-\u9fff]+/g) || []).join("").length;
    return Math.ceil(englishCount / 4 + chineseCount);
  }

  estimateContextSize(model: string): number {
    const contextSizes: Record<string, number> = {
      "moonshot-v1-8k": 8000,
      "moonshot-v1-32k": 32000,
      "moonshot-v1-128k": 128000,
      "moonshot-v1-vision": 32000,
    };
    return contextSizes[model] || 8000;
  }
}

export function createKimiConnector(config: KimiConfig): KimiConnector {
  return new KimiConnector(config);
}
