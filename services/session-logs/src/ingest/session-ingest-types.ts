export interface SessionIngestParams {
  session_id: string;
  source: string;
  batch_id?: string;
  metadata: {
    title: string;
    datetime: string;
    timestamp: number;
    date: string;
    message_count: number;
    participants: string[];
    duration_seconds: number | null;
    original_path: string;
    tags: string[];
    summary: string;
    metadata: Record<string, unknown>;
  };
  messages: Array<{
    role: string;
    content: string;
    reasoning_content?: string;
    tool_calls?: unknown[];
    message_id?: string;
    timestamp?: string;
  }>;
  raw_content?: string;
}
