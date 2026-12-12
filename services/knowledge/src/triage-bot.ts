/**
 * Triage Bot — model-agnostic extraction + governed human review.
 * The compiled model route currently chooses OpenRouter/free. Extracted
 * suggestions are untrusted and NEVER auto-promoted or auto-approved.
 */

import { completeStructuredText } from "./intelligence-adapter";

interface TriageBotEnv {
  DB: D1Database;
  DATABASE_URL: string;
  AI?: Ai;
  GITHUB_TOKEN?: string;
  OPENAI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  XAI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OPENCODE_API_KEY?: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_TRIAGE_CHANNEL?: string;
}

interface ConversationMessage {
  id: string;
  role: string;
  content: string;
  created_at: string;
}

interface TriageExtraction {
  memory_type: "insight" | "preference" | "fact" | "decision" | "action_item" | "relationship";
  content: string;
  priority: "high" | "medium" | "low";
  category: string;
  confidence: number;
  sentiment: "positive" | "neutral" | "negative";
  reasoning: string;
}

interface TriageResult {
  extracted: number;
  triageIds: string[];
  slackNotified: boolean;
}

const EXTRACTION_PROMPT = `You are a knowledge extraction bot for a business intelligence platform.

Analyze the following conversation and extract valuable knowledge items.

Extract ONLY items useful as persistent organizational memory. Skip small talk and trivial exchanges.

Categories:
- insight: A business insight or observation
- fact: A concrete fact about a customer, product, market, or process
- decision: A decision that was made
- action_item: A task or follow-up committed to
- preference: A user or customer preference
- relationship: A relationship between entities

For each extraction provide JSON with: memory_type, content (1-3 sentences), priority (high/medium/low), category (short label), confidence (0.0-1.0), sentiment (positive/neutral/negative), reasoning (1 sentence why this matters).

Respond with a JSON array. If nothing worth extracting, return [].`;

/**
 * Extract knowledge from a conversation and write to triage_results.
 * Optionally notifies via Slack for review.
 */
export async function triageConversation(
  conversationId: string,
  tenantId: string,
  userId: string,
  env: TriageBotEnv,
  workspaceId: string,
): Promise<TriageResult> {
  if (!workspaceId) throw new Error("source_scope_unresolved");
  const { results: messages } = await env.DB.prepare(
    `SELECT m.id, m.role, m.content, m.created_at FROM ai_messages m
     JOIN ai_conversations c ON c.id=m.conversation_id AND c.tenant_id=m.tenant_id
     WHERE c.id=? AND c.tenant_id=? AND c.user_id=? AND c.workspace_id=?
       AND c.status IN ('active','archived')
       AND (c.expires_at IS NULL OR julianday(c.expires_at)>julianday('now'))
     ORDER BY m.created_at,m.id LIMIT 200`
  ).bind(conversationId,tenantId,userId,workspaceId).all<ConversationMessage>();

  if (!messages || messages.length < 2) {
    return { extracted: 0, triageIds: [], slackNotified: false };
  }

  const conversationText = messages.map((m) => `[${m.role}]: ${m.content}`).join("\n\n");

  // Extract suggestions using the configured free intelligence route
  let extractions: TriageExtraction[] = [];
  try {
    extractions = parseExtractions(await completeStructuredText(EXTRACTION_PROMPT, conversationText, env));
  } catch (err) {
    console.error("[TriageBot] AI extraction failed:", err);
    return { extracted: 0, triageIds: [], slackNotified: false };
  }

  if (extractions.length === 0) {
    return { extracted: 0, triageIds: [], slackNotified: false };
  }

  // Write to triage_results
  const triageIds: string[] = [];

  for (const extraction of extractions) {
    const triageId = crypto.randomUUID();
    try {
      const now = new Date().toISOString();
      const changed = await env.DB.prepare(`INSERT INTO triage_results
        (id,message_id,platform,content,priority,category,confidence,reasoning,sentiment,approval_status,metadata,created_at,updated_at)
        SELECT ?,?,'ai_conversation',?,?,?,?,?,?,'pending',?,?,?
        WHERE EXISTS (SELECT 1 FROM ai_conversations WHERE id=? AND tenant_id=? AND user_id=? AND workspace_id=?
          AND status IN ('active','archived') AND (expires_at IS NULL OR julianday(expires_at)>julianday('now')))
        RETURNING id`)
        .bind(triageId,conversationId,extraction.content,extraction.priority,extraction.category,
          extraction.confidence,extraction.reasoning,extraction.sentiment,
          JSON.stringify({tenant_id:tenantId,user_id:userId,workspace_id:workspaceId,conversation_id:conversationId,
            memory_type:extraction.memory_type,message_count:messages.length,extracted_at:now}),now,now,
          conversationId,tenantId,userId,workspaceId).all();
      if (!changed.results.length) continue;
      triageIds.push(triageId);
    } catch (err) {
      console.error("[TriageBot] Failed to write triage result:", err);
    }
  }

  // Extracted source content stays private. Source review does not authorize
  // syndication to a shared Slack channel or publication to organization memory.
  return { extracted: triageIds.length, triageIds, slackNotified: false };
}

function parseExtractions(raw: string): TriageExtraction[] {
  if (!raw || raw.trim().length === 0) return [];

  let cleaned = raw.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item: any) => item.content && item.memory_type)
      .map((item: any) => ({
        memory_type: item.memory_type || "insight",
        content: String(item.content).slice(0, 1000),
        priority: ["high", "medium", "low"].includes(item.priority) ? item.priority : "medium",
        category: String(item.category || "general").slice(0, 100),
        confidence:
          typeof item.confidence === "number" ? Math.min(1, Math.max(0, item.confidence)) : 0.7,
        sentiment: ["positive", "neutral", "negative"].includes(item.sentiment)
          ? item.sentiment
          : "neutral",
        reasoning: String(item.reasoning || "Extracted from conversation").slice(0, 500),
      }));
  } catch {
    return [];
  }
}
