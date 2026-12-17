/**
 * @spineworkspace/intelligence
 * Canonical Silent Twin cognitive participant contracts & vendor-agnostic driver interfaces.
 */

export interface TwinProposal {
  id: string;
  intent: string;
  targetCapability: string;
  payload: Record<string, unknown>;
  approved: boolean;
}

export interface ModelCompletionRequest {
  model?: string;
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ModelCompletionResponse {
  text: string;
  tokensUsed: number;
  model: string;
}

export interface AIModelDriver {
  generateText(request: ModelCompletionRequest): Promise<ModelCompletionResponse>;
  embedText(text: string): Promise<number[]>;
}

export interface MemoryRecord {
  id: string;
  tenantId: string;
  content: string;
  type: string;
  score?: number;
}

export interface MemoryDriver {
  search(query: string, tenantId: string, limit?: number): Promise<MemoryRecord[]>;
  save(record: Omit<MemoryRecord, "id">): Promise<MemoryRecord>;
  forget(memoryId: string): Promise<void>;
}
