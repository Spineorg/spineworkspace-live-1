import { GatewayClient, type GatewayClientOptions } from "../client";

export interface BrainstormSession {
  id: string;
  title: string;
  context: string;
  ideas: BrainstormIdea[];
  createdAt: string;
}

export interface BrainstormIdea {
  id: string;
  content: string;
  score: number;
  tags: string[];
  selected: boolean;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: string;
}

export interface IqHubResponse {
  answer: string;
  sources: Array<{ title: string; url?: string; excerpt: string }>;
  confidence: number;
}

export class AiClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async createBrainstorm(topic: string, context?: string): Promise<BrainstormSession> {
    return this.post<BrainstormSession>("/api/v1/ai/brainstorm", { topic, context });
  }

  async getBrainstormSessions(): Promise<BrainstormSession[]> {
    return this.get<BrainstormSession[]>("/api/v1/ai/brainstorm/sessions");
  }

  async queryIqHub(question: string, context?: string): Promise<IqHubResponse> {
    return this.post<IqHubResponse>("/api/v1/ai/iq-hub", { question, context });
  }

  async chat(messages: ChatMessage[]): Promise<{ message: ChatMessage }> {
    return this.post("/api/v1/ai/chat", { messages });
  }
}
